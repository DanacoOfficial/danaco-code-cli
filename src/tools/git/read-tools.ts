// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzi odczytu git. Odpowiada za definicje GitStatus, GitDiff, GitLog i GitShow:
// odczyt pól wejścia, wywołanie warstwy historii i stanu oraz widoki (klucz–wartość i tabela,
// diff, oś czasu) z tekstem zapasowym.

import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { diff as diffNode, keyValue, panel, table, timeline } from "../../view/index.ts";
import type { TableCell, ViewNode } from "../../view/index.ts";
import { booleanArgument, choiceArgument, integerArgument, stringListArgument, textArgument } from "./arguments.ts";
import type { Input } from "./arguments.ts";
import { gitEnvironment, repoName, storePreview, toolResult } from "./common.ts";
import type { GitEnvironment } from "./common.ts";
import { DIFF_DESCRIPTION, LOG_DESCRIPTION, PATHS_PROPERTY, READ_ONLY, REPO_PROPERTY, SHOW_DESCRIPTION, STATUS_DESCRIPTION } from "./descriptions.ts";
import { diff, log, renderLog, show } from "./history.ts";
import { diffHunks } from "./output.ts";
import { readStatus, renderHead, renderStatus } from "./status.ts";

// --- Funkcje wspólne ---
/** Ścieżki z pola `paths` po kontroli polityki, względem korzenia repozytorium. */
function pathsArgument(envr: GitEnvironment, input: Input, root: string, tool: string): string[] {
  return envr.git.relativePaths(root, stringListArgument(input, "paths"), "read", tool);
}

/** Pole `repo` jako tekst albo brak. */
function repoArgument(input: Input): string | undefined {
  return typeof input["repo"] === "string" && input["repo"].trim().length > 0 ? input["repo"] : undefined;
}

/** Węzeł diffu z panelem podsumowania; pusty patch daje sam panel. */
function diffView(title: string, summary: string, patch: string): ViewNode {
  const head = panel(title, summary);
  return patch.trim() ? { ...head, children: [diffNode(diffHunks(patch))] } : head;
}

// --- GitStatus ---
/** Uruchamia GitStatus: stan repozytorium jako lista par i tabela zmian. */
async function runStatus(input: Input, ctx: ToolContext): Promise<ToolResult> {
  const envr = gitEnvironment(ctx);
  const root = await envr.git.resolve(repoArgument(input), ctx.cwd, "read", "GitStatus");
  const mode = choiceArgument(input, "untracked", ["normal", "all", "no"], "normal");
  const limit = integerArgument(input, "limit", envr.settings.statusLimitDefault, 1, envr.settings.statusLimitMax);
  const state = await readStatus(envr.git, root, mode);
  const rows: TableCell[][] = [
    ...state.staged.map((item) => ["staged", item.status, item.path] as TableCell[]),
    ...state.unstaged.map((item) => ["unstaged", item.status, item.path] as TableCell[]),
    ...state.untracked.map((item) => ["untracked", "untracked", item] as TableCell[]),
    ...state.conflicts.map((item) => ["conflict", "unmerged", item] as TableCell[]),
  ];
  const head = keyValue([
    { key: "repository", value: repoName(root) },
    { key: "branch", value: renderHead(state) },
    { key: "changes", value: String(state.changes), severity: state.clean ? "success" : "notice" },
  ]);
  const view: ViewNode = { ...head, title: "Git status", children: rows.length > 0 ? [table([{ key: "group", label: "Group" }, { key: "status", label: "Status" }, { key: "path", label: "Path" }], rows)] : [] };
  return toolResult(envr, ctx, view, state, renderStatus(state, limit), "GitStatus");
}

/** Definicja GitStatus. */
const GIT_STATUS: ToolDefinition = {
  name: "GitStatus",
  title: "Stan repozytorium git",
  description: STATUS_DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      repo: REPO_PROPERTY,
      untracked: { type: "string", enum: ["normal", "all", "no"], description: "Pliki nieśledzone: normal, all (rozwija katalogi) albo no. Domyślnie normal." },
      limit: { type: "integer", minimum: 1, maximum: 5000, description: "Najwyżej tyle plików na grupę w tekście wyniku. Domyślnie 200." },
    },
  },
  sideEffects: "read",
  annotations: READ_ONLY,
  run: runStatus,
};

// --- GitDiff ---
/** Uruchamia GitDiff: diff roboczy, indeksu albo między rewizjami jako widok diff. */
async function runDiff(input: Input, ctx: ToolContext): Promise<ToolResult> {
  const envr = gitEnvironment(ctx);
  const root = await envr.git.resolve(repoArgument(input), ctx.cwd, "read", "GitDiff");
  const result = await diff(envr.git, root, {
    staged: booleanArgument(input, "staged", false), base: textArgument(input, "base"), target: textArgument(input, "target"),
    paths: pathsArgument(envr, input, root, "GitDiff"), stat: booleanArgument(input, "stat", false),
    context: integerArgument(input, "context", envr.settings.contextDefault, 0, envr.settings.contextMax),
  });
  const reference = result.empty ? "" : storePreview(envr, ctx, repoName(root) + "-" + result.mode, result.patch);
  const summary = result.empty ? "no differences" : result.file_count + " files, +" + result.added + " −" + result.removed;
  const { patch, ...rest } = result;
  const data = { ...rest, diff_ref: reference };
  const text = result.empty ? "No differences (" + result.mode + ")." : (result.mode + " · " + summary + "\n" + patch).replace(/\n+$/, "");
  return toolResult(envr, ctx, diffView("Git diff (" + result.mode + ")", summary, patch), data, text, "GitDiff");
}

/** Definicja GitDiff. */
const GIT_DIFF: ToolDefinition = {
  name: "GitDiff",
  title: "Diff repozytorium git",
  description: DIFF_DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      repo: REPO_PROPERTY,
      paths: PATHS_PROPERTY,
      staged: { type: "boolean", description: "Diff indeksu (zmiany zaindeksowane). Domyślnie false." },
      base: { type: "string", description: "Rewizja wyjściowa. Domyślnie brak." },
      target: { type: "string", description: "Rewizja docelowa (wymaga base). Domyślnie brak." },
      stat: { type: "boolean", description: "Tylko zestawienie zmian zamiast pełnego diffu. Domyślnie false." },
      context: { type: "integer", minimum: 0, maximum: 200, description: "Liczba wierszy kontekstu. Domyślnie 3." },
    },
  },
  sideEffects: "read",
  annotations: READ_ONLY,
  run: runDiff,
};

// --- GitLog ---
/** Uruchamia GitLog: historia rewizji jako oś czasu ze stronicowaniem. */
async function runLog(input: Input, ctx: ToolContext): Promise<ToolResult> {
  const envr = gitEnvironment(ctx);
  const root = await envr.git.resolve(repoArgument(input), ctx.cwd, "read", "GitLog");
  const data = await log(envr.git, root, {
    range: textArgument(input, "range"), paths: pathsArgument(envr, input, root, "GitLog"), author: textArgument(input, "author"),
    since: textArgument(input, "since"), until: textArgument(input, "until"), grep: textArgument(input, "grep"),
    maxCount: integerArgument(input, "max_count", envr.settings.logMaxCountDefault, 1, envr.settings.logMaxCountMax),
    skip: integerArgument(input, "skip", 0, 0, envr.settings.logSkipMax),
  });
  const entries = data.commits.map((item) => {
    const at = Date.parse(item.date);
    return { at: Number.isFinite(at) ? at : 0, label: item.short + " " + item.subject, detail: item.author + " <" + item.email + ">" + (item.refs ? " · " + item.refs : "") };
  });
  const view: ViewNode = { ...timeline(entries), title: "Git log (" + data.count + (data.next_skip !== null ? ", more from skip=" + data.next_skip : "") + ")" };
  return toolResult(envr, ctx, view, data, renderLog(data), "GitLog");
}

/** Definicja GitLog. */
const GIT_LOG: ToolDefinition = {
  name: "GitLog",
  title: "Historia rewizji git",
  description: LOG_DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      repo: REPO_PROPERTY,
      paths: PATHS_PROPERTY,
      range: { type: "string", description: "Rewizja lub zakres (a..b). Domyślnie HEAD." },
      author: { type: "string", description: "Filtr autora (wyrażenie regularne). Domyślnie brak." },
      since: { type: "string", description: "Rewizje od daty. Domyślnie brak." },
      until: { type: "string", description: "Rewizje do daty. Domyślnie brak." },
      grep: { type: "string", description: "Filtr komunikatu (wyrażenie regularne). Domyślnie brak." },
      max_count: { type: "integer", minimum: 1, maximum: 500, description: "Liczba rewizji. Domyślnie 30." },
      skip: { type: "integer", minimum: 0, description: "Liczba pomijanych rewizji (strona). Domyślnie 0." },
    },
  },
  sideEffects: "read",
  annotations: READ_ONLY,
  run: runLog,
};

// --- GitShow ---
/** Uruchamia GitShow: metadane rewizji i diff jako widok diff. */
async function runShow(input: Input, ctx: ToolContext): Promise<ToolResult> {
  const envr = gitEnvironment(ctx);
  const root = await envr.git.resolve(repoArgument(input), ctx.cwd, "read", "GitShow");
  const result = await show(envr.git, root, {
    rev: textArgument(input, "rev") || "HEAD", paths: pathsArgument(envr, input, root, "GitShow"), stat: booleanArgument(input, "stat", false),
    context: integerArgument(input, "context", envr.settings.contextDefault, 0, envr.settings.contextMax),
  });
  const reference = result.patch.trim() ? storePreview(envr, ctx, repoName(root) + "-" + result.short, result.patch) : "";
  const summary = result.short + " " + result.subject;
  const header = [result.hash, result.author + " <" + result.email + "> " + result.date, result.subject, result.body].filter((line) => line.length > 0).join("\n");
  const { patch, ...rest } = result;
  const data = { ...rest, diff_ref: reference };
  const text = (header + (patch.trim() ? "\n\n" + patch : "")).replace(/\n+$/, "");
  return toolResult(envr, ctx, diffView("Git show " + summary, header, patch), data, text, "GitShow");
}

/** Definicja GitShow. */
const GIT_SHOW: ToolDefinition = {
  name: "GitShow",
  title: "Zawartość rewizji git",
  description: SHOW_DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      repo: REPO_PROPERTY,
      paths: PATHS_PROPERTY,
      rev: { type: "string", description: "Rewizja do pokazania. Domyślnie HEAD." },
      stat: { type: "boolean", description: "Tylko zestawienie zmian zamiast pełnego diffu. Domyślnie false." },
      context: { type: "integer", minimum: 0, maximum: 200, description: "Liczba wierszy kontekstu. Domyślnie 3." },
    },
  },
  sideEffects: "read",
  annotations: READ_ONLY,
  run: runShow,
};

export { GIT_STATUS, GIT_DIFF, GIT_LOG, GIT_SHOW, repoArgument, pathsArgument, diffView };
