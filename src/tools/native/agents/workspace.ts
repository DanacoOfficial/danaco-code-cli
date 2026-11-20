// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { AgentRecord, AgentStore } from "./store.ts";

/** Najwyższa liczba katalogów w `write_scope`. */
const MAX_SCOPE_DIRS = 10;

/** Czy dwie ścieżki nakładają się: równe albo jedna jest przodkiem drugiej. */
function overlap(left: string, right: string): boolean {
  const a = left.replace(/\/+$/, "");
  const b = right.replace(/\/+$/, "");
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** `write_scope` jako ścieżki bezwzględne bez powtórzeń; ścieżka zbyt ogólna jest błędem. */
function normalizeScope(scope: readonly string[], cwd: string): string[] {
  const out: string[] = [];
  for (const item of scope) {
    const real = realPath(isAbsolute(item.trim()) ? item.trim() : resolve(cwd, item.trim()));
    if ((real.match(/\//g) ?? []).length < 2)
      throw new ToolError("invalid_argument", "write_scope: ścieżka " + real + " jest zbyt ogólna.", "Podaj katalog projektu albo jego część.");
    if (!out.includes(real)) out.push(real);
  }
  return out;
}

/** Kolizja zakresu zapisu z pracującym agentem sesji. */
interface ScopeCollision {
  number: number;
  mine: string;
  theirs: string;
}

function scopeCollision(scope: readonly string[], agents: readonly AgentRecord[], except = 0): ScopeCollision | null {
  for (const agent of agents) {
    if (agent.state !== "working" || agent.number === except) continue;
    for (const theirs of agent.writeScope) for (const mine of scope) if (overlap(mine, theirs)) return { number: agent.number, mine, theirs };
  }
  return null;
}

/** Pary pracujących agentów o nakładających się zakresach zapisu. */
function scopeOverlaps(agents: readonly AgentRecord[]): string[] {
  const working = agents.filter((agent) => agent.state === "working");
  const found: string[] = [];
  for (const [index, first] of working.entries()) {
    for (const second of working.slice(index + 1)) {
      const hit = scopeCollision(first.writeScope, [second]);
      if (hit !== null) found.push("#" + String(first.number) + " i #" + String(second.number) + " (" + hit.mine + ")");
    }
  }
  return found;
}

/** Wynik polecenia git: powodzenie i oczyszczone wyjście. */
interface GitOutcome {
  ok: boolean;
  text: string;
}

async function git(context: ToolContext, cwd: string, args: string[]): Promise<GitOutcome> {
  try {
    const outcome = await context.spawn({ argv: ["git", ...args], cwd, env: { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" }, timeoutMs: 30_000, captureChars: 20_000 });
    return { ok: outcome.exitCode === 0, text: (outcome.exitCode === 0 ? outcome.stdout : outcome.stderr).trimEnd() };
  } catch (failure) {
    return { ok: false, text: failure instanceof Error ? failure.message : String(failure) };
  }
}

/** Miejsce pracy agenta: katalog, gałąź własnego worktree i rewizja wyjściowa. */
interface Workspace {
  directory: string;
  branch: string;
  baseCommit: string;
  note: string;
}

/**
 * Ustala miejsce pracy agenta. Z `worktree` tworzy własne drzewo git na osobnej gałęzi w katalogu
 * agenta w sesji; katalog poza repozytorium daje błąd przy jawnym żądaniu, a notę przy wartości z roli.
 */
async function prepareWorkspace(context: ToolContext, store: AgentStore, number: number, directory: string, worktree: boolean, explicit: boolean): Promise<Workspace> {
  const top = await git(context, directory, ["rev-parse", "--show-toplevel"]);
  const head = top.ok ? await git(context, directory, ["rev-parse", "HEAD"]) : top;
  const plain: Workspace = { directory, branch: "", baseCommit: head.ok ? head.text : "", note: "" };
  if (!worktree) return plain;
  if (!head.ok) {
    if (explicit) throw new ToolError("invalid_argument", "worktree: katalog " + directory + " nie leży w repozytorium git z rewizją.", "Pomiń worktree albo wskaż katalog repozytorium.");
    return { ...plain, note: "worktree pominięty: katalog poza repozytorium git" };
  }
  const branch = "agent/" + context.session.id.replace(/[^A-Za-z0-9._-]/g, "-") + "-" + String(number);
  const path = join(store.directory(number), "worktree");
  const added = await git(context, top.text, ["worktree", "add", "-b", branch, path, "HEAD"]);
  if (!added.ok) throw new ToolError("worktree_failed", "Nie udało się utworzyć worktree agenta: " + added.text.split("\n")[0] + ".");
  return { directory: join(path, relative(realPath(top.text), realPath(directory))), branch, baseCommit: head.text, note: "" };
}

/** Stan zmian w katalogu agenta: pliki poza rewizją i zestawienie względem rewizji wyjściowej. */
interface WorkspaceChanges {
  available: boolean;
  uncommitted: string[];
  stat: string;
}

async function workspaceChanges(context: ToolContext, record: AgentRecord): Promise<WorkspaceChanges> {
  const status = await git(context, record.directory, ["status", "--porcelain"]);
  if (!status.ok) return { available: false, uncommitted: [], stat: "" };
  const uncommitted = status.text.split("\n").filter((line) => line.trim() !== "").map((line) => line.slice(3));
  const stat = record.baseCommit === "" ? { ok: false, text: "" } : await git(context, record.directory, ["diff", "--stat", record.baseCommit]);
  return { available: true, uncommitted, stat: stat.ok ? stat.text : "" };
}

/** Jednowierszowy opis zmian niezapisanych w rewizji; pusty tekst, gdy ich nie ma albo brak repozytorium. */
function uncommittedLine(changes: WorkspaceChanges, limit = 5): string {
  if (!changes.available || changes.uncommitted.length === 0) return "";
  const shown = changes.uncommitted.slice(0, limit).join(", ");
  const rest = changes.uncommitted.length - limit;
  return "poza rewizją: " + String(changes.uncommitted.length) + " plików (" + shown + (rest > 0 ? ", +" + String(rest) : "") + ")";
}

export { MAX_SCOPE_DIRS, normalizeScope, overlap, prepareWorkspace, scopeCollision, scopeOverlaps, uncommittedLine, workspaceChanges };
export type { ScopeCollision, Workspace, WorkspaceChanges };
