// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/workspace/workspace.ts
// Responsibility:   moduł definiuje narzędzie, które dodaje, ustawia, wypisuje i usuwa korzenie przestrzeni roboczej sesji oraz przedstawia stan ich repozytoriów, wyszukiwanie i punkty kontrolne.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułów access, repo i state programu przestrzeni roboczej oraz z modułów node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join, normalize } from "node:path";
import { ToolError, defineCommandTool, isoStamp, isUnder } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../../core/index.ts";
import { createWorkspaceAccess, variableName } from "./access.ts";
import { isRepository, repoDiff, repoStatus } from "./repo.ts";
import type { RepoDiff, RepoStatus } from "./repo.ts";
import { ALIAS_PATTERN, AREA, TOOL, loadState, saveState, settingNumber } from "./state.ts";
import type { RootMode, WorkspaceRoot, WorkspaceState } from "./state.ts";

/** Typ dotyczy: wyszukiwanie w jednym korzeniu; usługa `workspace_search` podłączana przez integratora. */
interface WorkspaceSearch {
  files(request: { root: string; pattern: string; limit: number }): Promise<string[]>;
  content(request: { root: string; pattern: string; glob?: string; limit: number }): Promise<{ path: string; line: number; text: string }[]>;
}

/** Typ dotyczy: punkt rollback jednego korzenia; usługa `workspace_checkpoint` podłączana przez integratora. */
interface WorkspaceCheckpoints {
  create(request: { alias: string; path: string; label: string; repository: boolean }): Promise<{ id: string }>;
}

/** Typ dotyczy: punkt kontrolny jednego korzenia przestrzeni roboczej: alias korzenia, ścieżka i pozostałe dane punktu. */
interface CheckpointPoint {
  alias: string;
  path: string;
  checkpoint: string | null;
  error: string | null;
}

const MODE_LABELS: Readonly<Record<RootMode, string>> = { write: "zapis", read: "tylko odczyt" };
const DIFF_FILES = 3;
const TEXT_WIDTH = 100;

const ALIAS: JsonSchemaProperty = { type: "string", pattern: ALIAS_PATTERN, description: "Alias korzenia: małe litery, cyfry, podkreślnik i łącznik. Domyślnie nazwa katalogu w poleceniu add; w pozostałych wymagany." };
const MODE: JsonSchemaProperty = { type: "string", enum: ["write", "read"], description: "Tryb korzenia: write (zapis) albo read (tylko odczyt). Domyślnie read przy dodaniu, bez zmiany przy set." };
const PRIMARY: JsonSchemaProperty = { type: "boolean", description: "Ustawia korzeń jako repozytorium główne. Domyślnie false; pierwszy korzeń jest główny." };
const ALIASES: JsonSchemaProperty = { type: "array", items: { type: "string", pattern: ALIAS_PATTERN }, minItems: 1, maxItems: 32, description: "Zawężenie do wskazanych aliasów. Domyślnie wszystkie korzenie." };

function requireRoot(state: WorkspaceState, alias: string): WorkspaceRoot {
  const root = state.roots.find((item) => item.alias === alias);
  if (root === undefined) throw new ToolError("not_found", "Przestrzeń robocza nie ma korzenia " + alias + ".", "Korzenie: " + (state.roots.map((item) => item.alias).join(", ") || "brak") + ".");
  return root;
}

/** Korzenie wybrane parametrem `aliases`; alias nieznany jest błędem. */
function selected(state: WorkspaceState, input: Record<string, unknown>): WorkspaceRoot[] {
  const aliases = Array.isArray(input["aliases"]) ? input["aliases"].map(String) : null;
  const roots = aliases === null ? state.roots : aliases.map((alias) => requireRoot(state, alias));
  if (roots.length === 0) throw new ToolError("workspace_empty", "Przestrzeń robocza nie ma korzeni.", "Korzeń dodaje Operator: SessionWorkspace action=add.");
  return roots;
}

function rootLine(state: WorkspaceState, root: WorkspaceRoot): string {
  const scope = root.scope.length === 0 ? "" : " (zakres zapisu: " + root.scope.join(", ") + ")";
  return root.alias + (root.alias === state.primary ? "*" : "") + " [" + MODE_LABELS[root.mode] + "] " + (root.kind === "repository" ? "repozytorium" : "katalog") + " " + root.path + scope;
}

function defaultAlias(path: string): string {
  const alias = basename(path).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 32);
  return alias === "" ? "root" : alias;
}

async function runAdd(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const state = loadState(context.session);
  const path = context.guard.check("read", input["path"], context.cwd);
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory() !== true) throw new ToolError("not_directory", "Ścieżka " + path + " nie jest katalogiem.");
  const alias = typeof input["alias"] === "string" ? input["alias"] : defaultAlias(path);
  if (state.roots.some((root) => root.alias === alias)) throw new ToolError("exists", "Alias " + alias + " jest już zajęty.", "Inny alias podaje parametr alias.");
  const twin = state.roots.find((root) => root.path === path);
  if (twin !== undefined) throw new ToolError("exists", "Katalog " + path + " jest już korzeniem " + twin.alias + ".");
  const limit = settingNumber(context.env, "MAX_ROOTS", 16);
  if (state.roots.length >= limit) throw new ToolError("too_many", "Przestrzeń robocza ma już " + String(limit) + " korzeni.", "Limit ustawia Operator: DANACO_CODE_CLI_TOOLS_SESSION_WORKSPACE_MAX_ROOTS.");
  const root: WorkspaceRoot = { alias, path, mode: input["mode"] === "write" ? "write" : "read", kind: (await isRepository(context, path)) ? "repository" : "directory", scope: [], added_at: isoStamp(context.clock.now()) };
  state.roots.push(root);
  if (state.primary === null || input["primary"] === true) state.primary = alias;
  saveState(context.session, state);
  context.audit({ event: "workspace_add", alias, mode: root.mode, kind: root.kind });
  return { text: "Dodano korzeń " + rootLine(state, root) + "\nAdres: " + alias + ":ścieżka; zmienna terminala " + variableName(alias) + ". Korzeni: " + String(state.roots.length) + ".", data: { root, primary: state.primary } };
}

async function runRemove(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const state = loadState(context.session);
  const root = requireRoot(state, String(input["alias"]));
  if (state.primary === root.alias && state.roots.length > 1) throw new ToolError("primary_root", "Korzeń " + root.alias + " jest repozytorium głównym.", "Najpierw wskaż inne: SessionWorkspace action=set alias=… primary=true.");
  state.roots = state.roots.filter((item) => item.alias !== root.alias);
  if (state.roots.length === 0) state.primary = null;
  saveState(context.session, state);
  context.audit({ event: "workspace_remove", alias: root.alias });
  return { text: "Odłączono korzeń " + root.alias + " (" + root.path + "); pliki pozostały bez zmian. Korzeni: " + String(state.roots.length) + ".", data: { removed: root, roots: state.roots.length } };
}

async function runList(_input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const state = loadState(context.session);
  if (state.roots.length === 0) return { text: "Przestrzeń robocza jest pusta: zapis nie jest ograniczony do korzeni. Korzeń dodaje Operator: SessionWorkspace action=add.", data: state };
  const lines = ["Przestrzeń robocza: korzeni " + String(state.roots.length) + ", główny " + String(state.primary) + " (*)", ...state.roots.map((root) => rootLine(state, root))];
  return { text: lines.join("\n"), data: state };
}

function statusLine(root: WorkspaceRoot, status: RepoStatus): string {
  const head = root.alias + " [" + MODE_LABELS[root.mode] + "] ";
  if (!status.repository) return head + "katalog bez repozytorium";
  const track = status.upstream === "" ? "bez gałęzi zdalnej" : "przed " + String(status.ahead) + ", za " + String(status.behind);
  const changes = [["w poczekalni", status.staged], ["zmienione", status.unstaged], ["nieśledzone", status.untracked], ["konflikty", status.conflicted]] as const;
  const listed = changes.filter(([, count]) => count > 0).map(([label, count]) => label + " " + String(count));
  return head + status.branch + " (" + track + "): " + (listed.length === 0 ? "czysto" : listed.join(", "));
}

async function runStatus(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const roots = selected(loadState(context.session), input);
  const statuses = await Promise.all(roots.map((root) => repoStatus(context, root.path)));
  const rows = roots.map((root, index) => ({ alias: root.alias, path: root.path, mode: root.mode, ...(statuses[index] as RepoStatus) }));
  return { text: roots.map((root, index) => statusLine(root, statuses[index] as RepoStatus)).join("\n"), data: { roots: rows } };
}

/** Funkcja dotyczy: zakres zapisu: ścieżki względne wewnątrz korzenia, bez wyjścia w górę. */
function scopeOf(root: WorkspaceRoot, raw: unknown[]): string[] {
  return raw.map((item) => {
    const scope = normalize(String(item)).replace(/\/+$/, "");
    if (scope.startsWith("/") || !isUnder(join(root.path, scope), root.path) || scope === "..") throw new ToolError("invalid_argument", "Zakres zapisu " + String(item) + " nie leży wewnątrz korzenia " + root.alias + ".");
    return scope;
  }).filter((scope) => scope !== "." && scope !== "");
}

async function runSet(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const state = loadState(context.session);
  const root = requireRoot(state, String(input["alias"]));
  const changes: string[] = [];
  if (input["mode"] === "write" || input["mode"] === "read") {
    root.mode = input["mode"];
    changes.push("tryb " + MODE_LABELS[root.mode]);
  }
  if (Array.isArray(input["write_scope"])) {
    root.scope = scopeOf(root, input["write_scope"]);
    changes.push("zakres zapisu " + (root.scope.join(", ") || "cały korzeń"));
  }
  if (input["primary"] === true) {
    state.primary = root.alias;
    changes.push("repozytorium główne");
  }
  if (changes.length === 0) throw new ToolError("invalid_argument", "Polecenie set wymaga parametru mode, primary albo write_scope.");
  saveState(context.session, state);
  context.audit({ event: "workspace_set", alias: root.alias, changes });
  return { text: "Zmieniono " + root.alias + ": " + changes.join("; ") + "\n" + rootLine(state, root), data: { root, primary: state.primary } };
}

async function runResolve(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const access = createWorkspaceAccess(context);
  const address = String(input["address"]);
  const resolved = access.resolve(address);
  const path = context.guard.check("read", resolved.path, context.cwd);
  let denial = "";
  try {
    access.check("write", address);
  } catch (failure) {
    if (!(failure instanceof ToolError)) throw failure;
    denial = failure.code;
  }
  const place = resolved.root === null ? "poza korzeniami" : "korzeń " + resolved.root.alias + " [" + MODE_LABELS[resolved.root.mode] + "]";
  return { text: path + "\n" + place + "; zapis " + (denial === "" ? "dozwolony" : "niedozwolony (" + denial + ")"), data: { path, alias: resolved.root?.alias ?? null, relative: resolved.relative, writable: denial === "", denial } };
}

function clip(text: string): string {
  const flat = text.trim();
  return flat.length > TEXT_WIDTH ? flat.slice(0, TEXT_WIDTH) + "…" : flat;
}

/** Wyszukuje w jednym korzeniu i zwraca wiersze względne wobec korzenia. */
async function searchRoot(search: WorkspaceSearch, root: WorkspaceRoot, input: Record<string, unknown>, limit: number): Promise<string[]> {
  const relative = (path: string): string => (isUnder(path, root.path) && path !== root.path ? path.slice(root.path.length + 1) : path);
  if (typeof input["pattern"] !== "string") {
    const files = await search.files({ root: root.path, pattern: String(input["name"]), limit });
    return files.map(relative);
  }
  const request = typeof input["name"] === "string" ? { root: root.path, pattern: input["pattern"], glob: input["name"], limit } : { root: root.path, pattern: input["pattern"], limit };
  const hits = await search.content(request);
  return hits.map((hit) => relative(hit.path) + ":" + String(hit.line) + " " + clip(hit.text));
}

async function runSearch(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  if (typeof input["pattern"] !== "string" && typeof input["name"] !== "string") throw new ToolError("invalid_argument", "Polecenie search wymaga parametru pattern albo name.");
  const roots = selected(loadState(context.session), input);
  const search = context.service<WorkspaceSearch>("workspace_search");
  const limit = typeof input["limit"] === "number" ? input["limit"] : 5;
  const groups = await Promise.all(roots.map(async (root) => ({ alias: root.alias, hits: await searchRoot(search, root, input, limit + 1) })));
  const lines = groups.flatMap((group) => {
    const shown = group.hits.slice(0, limit);
    const more = group.hits.length > limit ? " (pokazano " + String(limit) + ", jest więcej)" : "";
    return [group.alias + ": " + (shown.length === 0 ? "brak trafień" : "trafień " + String(shown.length) + more), ...shown.map((hit) => "  " + group.alias + ":" + hit)];
  });
  return { text: lines.join("\n"), data: { groups } };
}

function diffLines(root: WorkspaceRoot, diff: RepoDiff): string[] {
  if (!diff.repository) return [root.alias + ": katalog bez repozytorium"];
  if (diff.files.length === 0 && diff.untracked === 0) return [root.alias + ": bez zmian"];
  const largest = [...diff.files].sort((left, right) => right.added + right.removed - (left.added + left.removed)).slice(0, DIFF_FILES);
  const head = root.alias + ": plików " + String(diff.files.length) + ", +" + String(diff.added) + " −" + String(diff.removed) + (diff.untracked > 0 ? ", nieśledzone " + String(diff.untracked) : "");
  return [head, ...largest.map((file) => "  " + file.path + " +" + String(file.added) + " −" + String(file.removed))];
}

async function runDiff(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const roots = selected(loadState(context.session), input);
  const diffs = await Promise.all(roots.map((root) => repoDiff(context, root.path)));
  const changed = diffs.filter((diff) => diff.files.length > 0 || diff.untracked > 0).length;
  const total = (pick: (diff: RepoDiff) => number): number => diffs.reduce((sum, diff) => sum + pick(diff), 0);
  const summary = "Zmiany w " + String(changed) + " z " + String(roots.length) + " korzeni: plików " + String(total((diff) => diff.files.length)) + ", +" + String(total((diff) => diff.added)) + " −" + String(total((diff) => diff.removed));
  return { text: [summary, ...roots.flatMap((root, index) => diffLines(root, diffs[index] as RepoDiff))].join("\n"), data: { roots: roots.map((root, index) => ({ alias: root.alias, ...(diffs[index] as RepoDiff) })) } };
}

/** Zapisuje rekord wspólnego punktu pod kolejnym identyfikatorem `wcp-N`. */
function saveJoint(context: ToolContext, label: string, points: CheckpointPoint[]): { id: string; path: string } {
  const directory = context.session.path(AREA, "checkpoints");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let number = readdirSync(directory).reduce((highest, name) => Math.max(highest, Number(/^wcp-(\d+)\.json$/.exec(name)?.[1] ?? 0)), 0);
  for (;;) {
    number += 1;
    const id = "wcp-" + String(number);
    const path = join(directory, id + ".json");
    if (existsSync(path)) continue;
    writeFileSync(path, JSON.stringify({ id, label, at: isoStamp(context.clock.now()), points }, null, 1), { mode: 0o600, flag: "wx" });
    return { id, path };
  }
}

async function runCheckpoint(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const roots = selected(loadState(context.session), input);
  const checkpoints = context.service<WorkspaceCheckpoints>("workspace_checkpoint");
  const label = typeof input["label"] === "string" ? input["label"] : "punkt wspólny";
  const points: CheckpointPoint[] = [];
  for (const root of roots) {
    context.emit("punkt rollback: " + root.alias);
    try {
      const made = await checkpoints.create({ alias: root.alias, path: root.path, label, repository: root.kind === "repository" });
      points.push({ alias: root.alias, path: root.path, checkpoint: made.id, error: null });
    } catch (failure) {
      points.push({ alias: root.alias, path: root.path, checkpoint: null, error: failure instanceof Error ? failure.message : String(failure) });
    }
  }
  const joint = saveJoint(context, label, points);
  const failed = points.filter((point) => point.error !== null);
  const lines = [joint.id + " „" + label + "”: punktów " + String(points.length - failed.length) + " z " + String(points.length), ...points.map((point) => "  " + point.alias + ": " + (point.checkpoint ?? "BŁĄD " + String(point.error)))];
  context.audit({ event: "workspace_checkpoint", joint: joint.id, failed: failed.length });
  return { text: lines.join("\n"), isError: failed.length > 0, data: { id: joint.id, label, points, record: joint.path } };
}

/**
 * Definicja narzędzia SessionWorkspace, które obsługuje przestrzeń roboczą sesji: pracę na co najmniej dwóch repozytoriach pod aliasami, z trybem zapisu albo wyłącznie odczytu dla każdego korzenia. Błędy argumentów są zgłaszane jako `ToolError`, a efektem ubocznym jest zmiana stanu trwałego przestrzeni roboczej.
 */
const sessionWorkspace: ToolDefinition = defineCommandTool({
  name: TOOL,
  description: "Przestrzeń robocza sesji: praca na dwóch lub więcej repozytoriach naraz pod aliasami, z trybem zapisu albo tylko odczytu na korzeń. Adres alias:ścieżka wskazuje plik w korzeniu. Skład i tryby zmienia Operator. Wynik jest doręczany samoczynnie.",
  sideEffects: "read",
  defaultCommand: "list",
  commands: {
    add: {
      description: "dodaje repozytorium albo katalog pod aliasem",
      sideEffects: "write",
      operator: true,
      properties: { path: { type: "string", minLength: 1, description: "Ścieżka repozytorium albo katalogu. Domyślnie brak (wymagany)." }, alias: ALIAS, mode: MODE, primary: PRIMARY },
      required: ["path"],
      run: runAdd,
    },
    remove: { description: "odłącza korzeń; pliki pozostają bez zmian", sideEffects: "write", operator: true, properties: { alias: ALIAS }, required: ["alias"], run: runRemove },
    list: { description: "korzenie z trybem, rodzajem i zakresem zapisu", control: true, run: runList },
    status: { description: "stan git każdego repozytorium: gałąź, zmiany, rewizje przed i za", properties: { aliases: ALIASES }, run: runStatus },
    set: {
      description: "zmienia tryb, repozytorium główne albo zakres zapisu korzenia",
      sideEffects: "write",
      operator: true,
      properties: { alias: ALIAS, mode: MODE, primary: PRIMARY, write_scope: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 64, description: "Podkatalogi korzenia dopuszczone do zapisu; pusty wykaz przywraca cały korzeń. Domyślnie bez zmiany." } },
      required: ["alias"],
      run: runSet,
    },
    resolve: { description: "zamienia adres alias:ścieżka na ścieżkę bezwzględną i podaje, czy zapis jest dozwolony", control: true, properties: { address: { type: "string", minLength: 1, description: "Adres alias:ścieżka albo ścieżka. Domyślnie brak (wymagany)." } }, required: ["address"], run: runResolve },
    search: {
      description: "wyszukuje pliki i treść we wszystkich korzeniach, wynik pogrupowany według aliasu",
      properties: {
        pattern: { type: "string", minLength: 1, description: "Wyrażenie regularne szukane w treści plików. Domyślnie brak (wyszukiwanie po nazwie)." },
        name: { type: "string", minLength: 1, description: "Wzorzec nazw plików (*, **, ?); z pattern zawęża pliki. Domyślnie brak." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Najwyższa liczba trafień na korzeń. Domyślnie 5." },
        aliases: ALIASES,
      },
      run: runSearch,
    },
    diff: { description: "podsumowanie zmian we wszystkich repozytoriach", properties: { aliases: ALIASES }, run: runDiff },
    checkpoint: {
      description: "tworzy wspólny punkt rollback wszystkich korzeni",
      sideEffects: "write",
      properties: { label: { type: "string", minLength: 1, maxLength: 120, description: "Etykieta punktu. Domyślnie punkt wspólny." }, aliases: ALIASES },
      run: runCheckpoint,
    },
  },
});

export { sessionWorkspace };
export type { WorkspaceSearch, WorkspaceCheckpoints, CheckpointPoint };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
