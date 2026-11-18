// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia SearchFile. Odpowiada za wyszukiwanie plików po wzorcu glob z filtrami,
// sortowaniem, widokami (lista, kolumny, drzewo, grupy, rozmiary), stronicowaniem kursorem,
// zdarzeniem podglądu oraz definicję narzędzia ze schematem wejścia.

import { readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { table, tree } from "../../view/index.ts";
import type { TableCell, TreeItem, ViewNode } from "../../view/index.ts";
import type { ToolDefinition, ToolResult } from "../tool.ts";
import { argumentError, booleanArgument, buildResult, choiceArgument, guarded, integerArgument, linesView, prepare, protectedIn, requireExists, stringList, textArgument } from "./common.ts";
import type { FilesRun } from "./common.ts";
import { exclusionGlobs } from "./guard.ts";
import { factorPaths, globSizeGroups, globSizeText, globSizeTotalLine, groupCounts, sortEntries, treeLines } from "./glob-views.ts";
import type { SizeRow } from "./glob-views.ts";
import { EXCLUDE_PRESETS, globSearch, parseSize, parseTimeSpec, staticPrefix } from "./glob.ts";
import type { GlobEntry, GlobOptions, GlobResult } from "./glob.ts";
import { isoUtc } from "./ops.ts";
import { pageItems } from "./paging.ts";
import { runProgram } from "./programs.ts";
import { prop } from "./read.ts";
import { listBudget } from "./settings.ts";

// --- Opcje wyszukiwania z pól wywołania ---
/** Kolumny widoku listy po ścieżce. */
const GLOB_COLUMNS = ["path", "size", "mtime", "mode", "type", "lines"];

/** Katalog startowy i wzorzec względny dla wzorca bezwzględnego; względny zostaje bez zmian. */
function splitAbsolutePattern(pattern: string, base: string): [string, string] {
  if (!pattern.startsWith("/")) return [base, pattern];
  const prefix = staticPrefix(pattern);
  const rel = prefix !== "" ? pattern.slice(prefix.length).replace(/^\/+/, "") : pattern.replace(/^\/+/, "");
  return [prefix !== "" ? prefix : "/", rel !== "" ? rel : "*"];
}

/** Zestawy wykluczeń z pola albo ustawienia; nieznana nazwa to błąd argumentu. */
function presets(run: FilesRun, arg: Record<string, unknown>): string[] {
  const chosen = stringList(arg["exclude_preset"], "exclude_preset", 8);
  const names = chosen.length > 0 ? chosen : run.settings.GLOB_EXCLUDE_DEFAULT;
  const unknown = names.filter((name) => !(name in EXCLUDE_PRESETS) && name !== "none");
  if (unknown.length > 0) throw argumentError("field exclude_preset contains unknown values " + unknown.join(", ") + "; allowed: " + Object.keys(EXCLUDE_PRESETS).join(", ") + ", none.");
  return names.filter((name) => name !== "none");
}

/** Filtr czasu albo rozmiaru z pola; plik wzorcowy przechodzi kontrolę polityki. */
function filterValue(run: FilesRun, arg: Record<string, unknown>, key: string, kind: "time" | "size"): number | undefined {
  const value = textArgument(arg, key);
  if (value === "") return undefined;
  try {
    return kind === "time" ? parseTimeSpec(value, run.ctx.clock.now() / 1000, (path) => guarded(run, path)) : parseSize(value);
  } catch (failure) {
    if (failure instanceof Error && failure.name === "ToolError") throw failure;
    throw argumentError((failure as Error).message + ".");
  }
}

/** Opcje przebiegu wyszukiwania z pól wywołania i ustawień. */
function globOptions(run: FilesRun, arg: Record<string, unknown>, root: string, pattern: string): GlobOptions {
  return {
    pattern, root, sort: choiceArgument(arg, "sort", ["mtime", "name", "size"], "mtime"), order: choiceArgument(arg, "order", ["asc", "desc"], ""),
    types: choiceArgument(arg, "type", ["f", "d", "l"], "f"), maxDepth: integerArgument(arg, "max_depth", 0, 0, 1000),
    newerThan: filterValue(run, arg, "newer_than", "time"), olderThan: filterValue(run, arg, "older_than", "time"), includeHidden: booleanArgument(arg, "include_hidden", false),
    exclude: stringList(arg["exclude"], "exclude", 50), presets: presets(run, arg), minSize: filterValue(run, arg, "min_size", "size"), maxSize: filterValue(run, arg, "max_size", "size"),
    nameRegex: textArgument(arg, "name_regex", false, 1, 1000), timeBudgetMs: run.settings.GLOB_TIMEOUT_S * 1000, scanMax: run.settings.GLOB_SCAN_MAX, braceMax: run.settings.GLOB_BRACE_MAX,
  };
}

/** Lista plików z `rg --files` dla `respect_gitignore`; `undefined`, gdy program niedostępny. */
function gitignoreFiles(run: FilesRun, root: string, includeHidden: boolean): string[] | undefined {
  const args = ["--files", "--no-messages", ...(includeHidden ? ["--hidden"] : [])];
  for (const pattern of exclusionGlobs(root, run.settings, run.cwd, run.env)) args.push("--glob", pattern);
  const done = runProgram(run.env, run.settings.GREP_BACKEND, [...args, "--", root], run.settings.PROGRAM_TIMEOUT_S);
  if (done.code === -1 || done.code === -2) return undefined;
  return Buffer.from(done.stdout).toString("utf-8").split("\n").filter((line) => line !== "");
}

// --- Render wierszy ---
/** Liczba wierszy pliku do limitu rozmiaru; `-` dla plików większych albo nieczytelnych. */
function countLines(path: string, size: number, limitKb: number): number | string {
  if (size > limitKb * 1024) return "-";
  try {
    const data = readFileSync(path);
    let count = 0;
    for (const byte of data) if (byte === 10) count++;
    return count + (data.length > 0 && data[data.length - 1] !== 10 ? 1 : 0);
  } catch {
    return "-";
  }
}

/** Opis renderu wierszy zapisywany w migawce kursora. */
interface RenderMeta {
  kind?: string;
  columns?: string[];
  root: string;
  style: string;
  width?: number;
  totalSize?: number;
  totalFiles?: number;
  limitKb?: number;
}

/** Wiersz z kolumnami: ścieżka i wartości kolumn rozdzielone tabulatorem. */
function globRow(entry: GlobEntry, meta: RenderMeta): string {
  const cells = [meta.style === "relative" ? relative(meta.root, entry.path) : entry.path];
  for (const column of meta.columns ?? []) {
    if (column === "mtime") cells.push(isoUtc(entry.mtime));
    else if (column === "lines") cells.push(String(countLines(entry.path, entry.size, meta.limitKb ?? 1024)));
    else if (column !== "path") cells.push(String((entry as unknown as Record<string, unknown>)[column]));
  }
  return cells.join("\t");
}

/** Wiersz widoku sizes: rozmiar do prawej, liczba plików, dwie spacje i ścieżka. */
function sizesRow(item: SizeRow, meta: RenderMeta): string {
  const path = meta.style === "absolute" ? (item.key === "." ? meta.root : join(meta.root, item.key)) : item.key;
  return globSizeText(item.size).padStart(meta.width ?? 0) + " " + item.files + "  " + path;
}

/** Odtwarza funkcję renderu z opisu migawki. */
function restoreRender(meta: Record<string, unknown>): (item: unknown) => string {
  const descriptor = meta as unknown as RenderMeta;
  return descriptor.kind === "sizes" ? (item) => sizesRow(item as SizeRow, descriptor) : (item) => globRow(item as GlobEntry, descriptor);
}

/** Wiersze listy: grupy, drzewo, kolumny albo ścieżki w wybranym stylu. */
function globItems(arg: Record<string, unknown>, entries: GlobEntry[], root: string, columns: string[]): string[] {
  const style = choiceArgument(arg, "path_style", ["absolute", "relative", "factored"], "absolute");
  const paths = entries.map((entry) => entry.path);
  if (arg["group_by"] === "dir" || arg["group_by"] === "ext") return groupCounts(paths, root, arg["group_by"], integerArgument(arg, "group_depth", 1, 1, 20)).map(([key, count]) => key + "\t" + count);
  if (choiceArgument(arg, "view", ["list", "tree"], "list") === "tree") return treeLines(paths, root);
  if (columns.length > 0) return entries.map((entry) => globRow(entry, { columns, root, style }));
  if (style === "relative") return paths.map((path) => relative(root, path));
  if (style === "factored" && paths.length > 0) {
    const [prefix, rel] = factorPaths(paths);
    return [prefix + "/", ...rel.map((path) => "  " + path)];
  }
  return paths;
}

/** Widok drzewa z wierszy z wcięciami. */
function treeView(rows: string[]): ViewNode {
  const items: TreeItem[] = rows.map((row, index) => ({ id: "n" + index, label: row.trim() }));
  return tree(items);
}

/** Widok tabeli ścieżek z kolumnami. */
function tableView(rows: string[], columns: string[]): ViewNode {
  const names = ["path", ...columns.filter((c) => c !== "path")];
  const cells: TableCell[][] = rows.map((row) => row.split("\t")).map((parts) => names.map((_, index) => parts[index] ?? ""));
  return table(names.map((key) => ({ key, label: key })), cells);
}

// --- Obsługa narzędzia ---
/** Dane wyniku z liczników przebiegu. */
function globData(found: GlobResult, entries: GlobEntry[]): Record<string, unknown> {
  const data: Record<string, unknown> = { total: entries.length, scanned: found.scanned };
  if (found.hiddenByPolicy > 0) data["hidden_by_policy"] = found.hiddenByPolicy;
  if (found.excludedByPreset > 0) data["excluded_by_preset"] = found.excludedByPreset;
  return data;
}

/** Kolejna strona z migawki kursora; wyszukiwanie nie jest powtarzane. */
function cursorPage(run: FilesRun, arg: Record<string, unknown>, limit: number): ToolResult {
  const page = pageItems(run.snapshots, { items: [], offset: 0, limit, label: "glob", cursor: String(arg["cursor"]), session: run.session, now: run.ctx.clock.now(), budget: listBudget(run.settings) }, restoreRender);
  const snapshot = run.snapshots.get(String(arg["cursor"]), run.session, run.ctx.clock.now());
  const descriptor = snapshot.meta["render"] as RenderMeta | undefined;
  const tail = descriptor?.kind === "sizes" && page.control.length === 0 ? [globSizeTotalLine(descriptor.totalSize ?? 0, descriptor.totalFiles ?? 0)] : [];
  const text = [...page.shown, ...tail].join("\n");
  return buildResult(run, { text, control: page.control, data: { truncated: page.control.length > 0, next_cursor: page.cursor }, view: linesView("glob", text.split("\n")) });
}

/** Widok sizes: agregacja rozmiarów wg katalogów, wiersz total na ostatniej stronie. */
function sizesResult(run: FilesRun, arg: Record<string, unknown>, entries: GlobEntry[], root: string, data: Record<string, unknown>, control: string[]): ToolResult {
  const depth = integerArgument(arg, "group_depth", 1, 1, 20);
  const [rows, totalSize, totalFiles] = globSizeGroups(entries, root, depth);
  const total = globSizeTotalLine(totalSize, totalFiles);
  if (arg["count_only"] === true) return buildResult(run, { text: total, control, data, view: linesView("sizes", [total]), unchangedSince: arg["unchanged_since"] });
  const limit = integerArgument(arg, "limit", run.settings.GLOB_MAX_RESULTS, 1, 1e6);
  const offset = integerArgument(arg, "offset", 0, 0, 1e9);
  const descriptor: RenderMeta = { kind: "sizes", root, style: choiceArgument(arg, "path_style", ["absolute", "relative", "factored"], "absolute"), width: Math.max(0, ...rows.map((row) => globSizeText(row.size).length)), totalSize, totalFiles };
  const page = pageItems(run.snapshots, { items: rows, offset, limit, label: "glob", render: (item) => sizesRow(item as SizeRow, descriptor), renderMeta: descriptor as unknown as Record<string, unknown>, session: run.session, now: run.ctx.clock.now(), budget: listBudget(run.settings) });
  const text = [...page.shown, ...(page.control.length > 0 ? [] : [total])].join("\n");
  data["truncated"] = page.control.length > 0;
  if (page.cursor !== "") data["next_cursor"] = page.cursor;
  return buildResult(run, { text, control: [...page.control, ...control], data, view: tableView(text.split("\n").map((row) => row.trim().replace(/\s{2,}/g, "\t")), ["files", "path"]), unchangedSince: arg["unchanged_since"] });
}

/** Obsługa narzędzia SearchFile. */
async function runSearchFile(input: Record<string, unknown>, ctx: Parameters<ToolDefinition["run"]>[1]): Promise<ToolResult> {
  const run = prepare(ctx);
  const pattern = textArgument(input, "pattern", true);
  if (typeof input["cursor"] === "string" && input["cursor"] !== "") return cursorPage(run, input, integerArgument(input, "limit", run.settings.GLOB_MAX_RESULTS, 1, 1e6));
  const sizes = input["view"] === "sizes";
  if (sizes && input["type"] === "d") throw argumentError("the sizes view aggregates file sizes: type=d is not allowed with view=sizes; use type f or l.");
  const [base, relativePattern] = splitAbsolutePattern(pattern, textArgument(input, "path"));
  const root = guarded(run, base !== "" ? base : run.cwd);
  requireExists(root, base !== "" ? base : ".", true);
  const options = globOptions(run, input, root, relativePattern);
  const columns = stringList(input["columns"], "columns", GLOB_COLUMNS.length);
  const unknown = columns.filter((name) => !GLOB_COLUMNS.includes(name));
  if (unknown.length > 0) throw argumentError("field columns contains unknown values " + unknown.join(", ") + "; allowed: " + GLOB_COLUMNS.join(", ") + ".");
  let found: GlobResult;
  try {
    const listed = booleanArgument(input, "respect_gitignore", false) && options.types === "f" ? gitignoreFiles(run, root, options.includeHidden) : undefined;
    found = globSearch(options, (path) => protectedIn(run, path), () => ctx.clock.monotonicNow(), listed);
  } catch (failure) {
    if (failure instanceof SyntaxError) throw argumentError("field name_regex is invalid: " + failure.message + ".");
    throw argumentError((failure as Error).message + ".");
  }
  const entries = sortEntries(found.entries, options.sort, options.order);
  const data = globData(found, entries);
  ctx.emit({ version: 1, root: { kind: "keyvalue", title: "search", props: { entries: [{ key: "tool", value: "SearchFile" }, { key: "target", value: root }, { key: "pattern", value: relativePattern }, { key: "hits", value: String(entries.length) }, { key: "first", value: entries.slice(0, run.settings.PREVIEW_FIRST_HITS).map((e) => e.path).join("\n") }] } } });
  const control = found.timedOut ? ["warn: search stopped after the time limit; result incomplete"] : [];
  if (found.timedOut) data["timed_out"] = true;
  if (sizes) return sizesResult(run, input, entries, root, data, control);
  if (input["count_only"] === true) return buildResult(run, { text: String(entries.length), control, data, view: linesView("glob", [String(entries.length)]), unchangedSince: input["unchanged_since"] });
  if (entries.length === 0) return buildResult(run, { text: "0", control, data, view: linesView("glob", ["0"]), unchangedSince: input["unchanged_since"] });
  const limit = integerArgument(input, "limit", run.settings.GLOB_MAX_RESULTS, 1, 1e6);
  const offset = integerArgument(input, "offset", 0, 0, 1e9);
  const isTree = choiceArgument(input, "view", ["list", "tree", "sizes"], "list") === "tree";
  const grouped = input["group_by"] === "dir" || input["group_by"] === "ext";
  let page;
  if (columns.length > 0 && !isTree && !grouped) {
    const descriptor: RenderMeta = { columns, root, style: choiceArgument(input, "path_style", ["absolute", "relative", "factored"], "absolute"), limitKb: run.settings.GLOB_LINES_COLUMN_MAX_KB };
    page = pageItems(run.snapshots, { items: entries, offset, limit, label: "glob", render: (item) => globRow(item as GlobEntry, descriptor), renderMeta: descriptor as unknown as Record<string, unknown>, session: run.session, now: ctx.clock.now(), budget: listBudget(run.settings) });
  } else page = pageItems(run.snapshots, { items: globItems(input, entries, root, columns), offset, limit, label: "glob", session: run.session, now: ctx.clock.now(), budget: listBudget(run.settings) });
  const text = page.shown.join("\n");
  if (!grouped && !isTree && input["path_style"] !== "factored") data["entries"] = entries.slice(offset, offset + page.shown.length);
  data["truncated"] = page.control.length > 0;
  if (page.cursor !== "") data["next_cursor"] = page.cursor;
  const view = isTree ? treeView(page.shown) : tableView(page.shown, columns);
  return buildResult(run, { text, control: [...page.control, ...control], data, view, unchangedSince: input["unchanged_since"] });
}

/** Czy ścieżka istnieje i jest katalogiem (pomocnik testów i widoku). */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// --- Definicja narzędzia ---
/** Narzędzie SearchFile: wyszukiwanie plików i katalogów po wzorcu glob. */
const SEARCH_FILE: ToolDefinition = {
  name: "SearchFile",
  title: "Search files",
  description: "Searches files and directories by a glob pattern and returns paths sorted newest first.\n\n# Instructions\n- Hidden entries (dot names) need include_hidden=true or a dot in the pattern; an absolute pattern is allowed.\n- A result above the limit is paged; the next page is returned by the cursor from the last result line.\n- Protected paths are skipped; the number skipped is hidden_by_policy.\n- view=sizes returns a row per directory (size, file count, path; largest first) and a total row; group_depth limits the depth, type=d is refused.\n\nDo NOT use it to search file content; SearchContent does that.\n\nExample: pattern \"*.py\", path \"/path/project\", sort \"mtime\".",
  inputSchema: {
    type: "object",
    properties: {
      pattern: prop("string", "Glob pattern: *, ** (subdirectories), ?, [abc], {a,b}", "none (required)"),
      path: prop("string", "Starting directory of the search", "working directory"),
      sort: prop("string", "Sort key: mtime, name or size", "mtime", { enum: ["mtime", "name", "size"] }),
      order: prop("string", "Sort direction: asc or desc", "desc for mtime and size, asc for name", { enum: ["asc", "desc"] }),
      limit: prop("integer", "Maximum entries per page", "1000", { minimum: 1 }),
      offset: prop("integer", "Number of skipped entries", "0", { minimum: 0 }),
      type: prop("string", "Entry type: f (file), d (directory) or l (link)", "f", { enum: ["f", "d", "l"] }),
      max_depth: prop("integer", "Maximum subdirectory depth; 0 means no limit", "0", { minimum: 0 }),
      newer_than: prop("string", "Only entries newer than: ISO date, relative time (2h, 7d) or a reference file path", "none"),
      older_than: prop("string", "Only entries older than: ISO date, relative time (2h, 7d) or a reference file path", "none"),
      include_hidden: prop("boolean", "Includes hidden entries (dot names)", "false"),
      respect_gitignore: prop("boolean", "Skips files from .gitignore (type f only)", "false"),
      exclude: prop("array", "Exclusion patterns in gitignore syntax; at most 50", "none", { items: { type: "string" } }),
      count_only: prop("boolean", "Returns only the number of entries", "false"),
      group_by: prop("string", "Counters instead of a list: dir or ext; none returns the list", "none", { enum: ["dir", "ext", "none"] }),
      group_depth: prop("integer", "Directory grouping depth", "1", { minimum: 1, maximum: 20 }),
      columns: prop("array", "Columns after the path: size, mtime, mode, type, lines", "paths only", { items: { type: "string" } }),
      path_style: prop("string", "Paths: absolute, relative or factored (common prefix once)", "absolute", { enum: ["absolute", "relative", "factored"] }),
      view: prop("string", "View: list, tree (tree with counters) or sizes (directory sizes with file counts to group_depth, largest first)", "list", { enum: ["list", "tree", "sizes"] }),
      exclude_preset: prop("array", "Exclusion sets: vcs, deps, build, cache or none", "vcs", { items: { type: "string" } }),
      min_size: prop("string", "Minimum file size (10k, 2M, 1G)", "none"),
      max_size: prop("string", "Maximum file size (10k, 2M, 1G)", "none"),
      name_regex: prop("string", "Regular expression of the file name; at most 1000 characters", "none"),
      cursor: prop("string", "Cursor from the last line of the previous result", "none"),
      unchanged_since: prop("string", "Etag of the previous result; a matching etag returns no content", "none"),
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: runSearchFile,
};

export { GLOB_COLUMNS, SEARCH_FILE, countLines, isDirectory, runSearchFile, splitAbsolutePattern };
