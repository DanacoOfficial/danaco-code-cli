// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workspace/worktree.ts
// Responsibility:   Narzędzia EnterWorktree i ExitWorktree: izolowane drzewo robocze git dla sesji, przełączenie katalogu roboczego narzędzi oraz zachowanie albo usunięcie drzewa z kontrolą niezapisanych zmian i niescalonych rewizji.
// Dependencies:     moduły tool, ports, tools/conversation/common; biblioteka standardowa (node:child_process, node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition } from "../tool.ts";
import { conversationResult, enumField, textField } from "../conversation/common.ts";
import type { WorkspacePorts } from "./ports.ts";

const ENTER_WORKTREE = "EnterWorktree";
const EXIT_WORKTREE = "ExitWorktree";
const WORKTREES_DIRECTORY = join(".danaco", "worktrees");
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const STATE_FILE = "worktree.json";

/** Aktywne drzewo robocze sesji. */
interface WorktreeState {
  name: string;
  path: string;
  branch: string;
  repository: string;
  baseCommit: string;
  originalCwd: string;
  createdAt: number;
}

interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Uruchamia git bez powłoki; kod różny od zera nie jest wyjątkiem. */
function git(cwd: string, args: readonly string[], signal: AbortSignal): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile("git", ["-C", cwd, ...args], { signal, maxBuffer: 16 * 1024 * 1024, env: { ...processEnvironment(), GIT_TERMINAL_PROMPT: "0" } }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

async function gitOk(cwd: string, args: readonly string[], signal: AbortSignal): Promise<string> {
  const result = await git(cwd, args, signal);
  if (result.code !== 0) throw new ToolError("git_failed", "git " + args.join(" ") + " failed: " + (result.stderr.trim() || result.stdout.trim() || "exit " + String(result.code)) + ".");
  return result.stdout.trim();
}

function statePath(context: ToolContext): string {
  return join(context.session.dir, "workspace", STATE_FILE);
}

function readWorktree(context: ToolContext): WorktreeState | null {
  const path = statePath(context);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as WorktreeState;
  } catch {
    return null;
  }
}

function writeWorktree(context: ToolContext, state: WorktreeState | null): void {
  const path = statePath(context);
  if (state === null) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(join(context.session.dir, "workspace"), { recursive: true });
  writeFileSync(path + ".tmp", JSON.stringify(state, null, 2) + "\n");
  renameSync(path + ".tmp", path);
}

async function permit(context: ToolContext, tool: string, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool, sideEffects: "write", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? tool + " was denied.");
}

function createEnterWorktreeTool(ports: WorkspacePorts): ToolDefinition {
  return {
    name: ENTER_WORKTREE,
    title: "Wejście do drzewa roboczego",
    description:
      "Tworzy izolowane drzewo robocze git (nowa gałąź od wskazanej rewizji) w .danaco/worktrees/<name> repozytorium i przełącza na nie katalog roboczy sesji.\n\n" +
      "# Instrukcje\n" +
      "- name to nazwa drzewa [A-Za-z0-9._-] do 64 znaków; domyślnie session-<sesja>; gałąź nazywa się worktree/<name>.\n" +
      "- base to rewizja początkowa; domyślnie HEAD repozytorium.\n" +
      "- Narzędzia plikowe i powłoka przyjmują ścieżki bezwzględne: po wejściu należy podawać ścieżki pod polem path wyniku.\n" +
      "- Jedna sesja ma najwyżej jedno aktywne drzewo; wyjście wykonuje ExitWorktree.\n\n" +
      "NIE należy używać bez prośby użytkownika o pracę w izolacji albo równoległą; zwykła praca odbywa się w bieżącym katalogu.\n\n" +
      "Przykład: name „fix-login”.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Nazwa drzewa roboczego. Domyślnie session-<identyfikator sesji>." },
        base: { type: "string", description: "Rewizja początkowa. Domyślnie HEAD." },
      },
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const active = readWorktree(context);
      if (active !== null) throw new ToolError("already_in_worktree", "The session already works in worktree " + active.name + " (" + active.path + ").", "Call ExitWorktree first.");
      const name = textField(input, "name", { max: 64 }) || "session-" + context.session.id.replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
      if (!NAME.test(name)) throw new ToolError("invalid_argument", "name must match [A-Za-z0-9][A-Za-z0-9._-]{0,63}.");
      const base = textField(input, "base", { max: 200 }) || "HEAD";
      if (base.startsWith("-")) throw new ToolError("invalid_argument", "base must be a revision, not an option.");
      const inside = await git(context.cwd, ["rev-parse", "--show-toplevel"], context.signal);
      if (inside.code !== 0) throw new ToolError("not_a_repository", "The working directory " + context.cwd + " is not inside a git repository.");
      const repository = inside.stdout.trim();
      const baseCommit = await gitOk(repository, ["rev-parse", "--verify", base + "^{commit}"], context.signal);
      const branch = "worktree/" + name;
      const path = join(repository, WORKTREES_DIRECTORY, name);
      if (existsSync(path)) throw new ToolError("exists", "The worktree directory already exists: " + path + ".");
      const known = await git(repository, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch], context.signal);
      if (known.code === 0) throw new ToolError("exists", "The branch " + branch + " already exists.", "Choose another name.");
      await permit(context, ENTER_WORKTREE, input, path);
      mkdirSync(join(repository, WORKTREES_DIRECTORY), { recursive: true });
      await gitOk(repository, ["worktree", "add", "-b", branch, path, baseCommit], context.signal);
      const state: WorktreeState = { name, path, branch, repository, baseCommit, originalCwd: context.cwd, createdAt: context.clock.now() };
      writeWorktree(context, state);
      ports.setCwd?.(path);
      const text = "Drzewo robocze " + name + " gotowe: " + path + " (gałąź " + branch + " od " + baseCommit.slice(0, 12) + "). Ścieżki plików podawaj pod tym katalogiem.";
      return conversationResult(ENTER_WORKTREE, [{ key: "katalog", value: path }, { key: "gałąź", value: branch }, { key: "baza", value: baseCommit.slice(0, 12) }], text, state);
    },
  };
}

function createExitWorktreeTool(ports: WorkspacePorts): ToolDefinition {
  return {
    name: EXIT_WORKTREE,
    title: "Wyjście z drzewa roboczego",
    description:
      "Kończy pracę w drzewie roboczym utworzonym przez EnterWorktree i przywraca poprzedni katalog roboczy.\n\n" +
      "# Instrukcje\n" +
      "- action keep zostawia drzewo i gałąź na dysku; remove usuwa drzewo i jego gałąź.\n" +
      "- remove odmawia, gdy drzewo ma niezapisane zmiany albo gałąź ma rewizje spoza rewizji początkowej; discard_changes równe true usuwa mimo to.\n" +
      "- Wynik podaje liczbę porzuconych plików i rewizji.\n\n" +
      "NIE należy ustawiać discard_changes bez zgody użytkownika na utratę pracy.\n\n" +
      "Przykład: action „keep”.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["keep", "remove"], description: "keep albo remove." },
        discard_changes: { type: "boolean", description: "Usuwa drzewo mimo niezapisanych zmian i nowych rewizji. Domyślnie false." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const action = enumField(input, "action", ["keep", "remove"] as const);
      const state = readWorktree(context);
      if (state === null) throw new ToolError("no_worktree", "The session does not work in a worktree created by EnterWorktree.");
      if (action === "keep") {
        writeWorktree(context, null);
        ports.setCwd?.(state.originalCwd);
        return conversationResult(EXIT_WORKTREE, [{ key: "drzewo", value: state.path }, { key: "gałąź", value: state.branch }], "Drzewo robocze zachowane: " + state.path + " (gałąź " + state.branch + "). Katalog roboczy: " + state.originalCwd + ".", { ...state, action });
      }
      const present = existsSync(state.path);
      const dirty = present ? (await gitOk(state.path, ["status", "--porcelain"], context.signal)).split("\n").filter((line) => line.trim() !== "").length : 0;
      const ahead = Number((await git(state.repository, ["rev-list", "--count", state.baseCommit + ".." + state.branch], context.signal)).stdout.trim() || "0");
      if ((dirty > 0 || ahead > 0) && input["discard_changes"] !== true)
        throw new ToolError("unsaved_work", "The worktree has " + String(dirty) + " changed files and " + String(ahead) + " new commits.", "Commit or merge the work, use action keep, or set discard_changes after the user agrees to lose it.");
      await permit(context, EXIT_WORKTREE, input, state.path);
      if (present) await gitOk(state.repository, ["worktree", "remove", "--force", state.path], context.signal);
      else await git(state.repository, ["worktree", "prune"], context.signal);
      await git(state.repository, ["branch", "-D", state.branch], context.signal);
      writeWorktree(context, null);
      ports.setCwd?.(state.originalCwd);
      const text = "Drzewo robocze usunięte: " + state.path + "; gałąź " + state.branch + " usunięta" + (dirty + ahead > 0 ? "; porzucone pliki: " + String(dirty) + ", rewizje: " + String(ahead) : "") + ". Katalog roboczy: " + state.originalCwd + ".";
      return conversationResult(EXIT_WORKTREE, [{ key: "drzewo", value: state.path }, { key: "porzucone pliki", value: String(dirty) }, { key: "porzucone rewizje", value: String(ahead) }], text, { ...state, action, discardedFiles: dirty, discardedCommits: ahead });
    },
  };
}

export { ENTER_WORKTREE, EXIT_WORKTREE, WORKTREES_DIRECTORY, createEnterWorktreeTool, createExitWorktreeTool, readWorktree };
export type { WorktreeState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
