// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia SearchContent. Odpowiada za wyszukiwanie w treści plików programem rg
// z trybami wyniku, kontekstem, licznikami, podglądem zamiany, maskowaniem, stronicowaniem
// kursorem, odnośnikami do plików oraz definicję narzędzia ze schematem wejścia.

import { statSync } from "node:fs";
import { table } from "../../view/index.ts";
import type { TableCell, ViewNode } from "../../view/index.ts";
import type { ToolDefinition, ToolResult } from "../tool.ts";
import { ToolError } from "../tool.ts";
import { argumentError, booleanArgument, buildResult, choiceArgument, guarded, integerArgument, linesView, prepare, protectedIn, requireExists, stringList, textArgument } from "./common.ts";
import type { FilesRun, ResultLink } from "./common.ts";
import { exclusionGlobs, maskResult } from "./guard.ts";
import { grepLines, orderedPaths, runGrep } from "./grep.ts";
import type { GrepOptions, GrepResult } from "./grep.ts";
import { truncateLine } from "./ops.ts";
import { pythonEnclosing } from "./outline.ts";
import { pageItems } from "./paging.ts";
import { prop } from "./read.ts";
import { listBudget } from "./settings.ts";

// --- Korzenie i opcje wyszukiwania ---
/** Korzenie wyszukiwania po kontroli polityki i istnienia; domyślnie katalog roboczy. */
function grepRoots(run: FilesRun, arg: Record<string, unknown>): string[] {
  const requested = [...(textArgument(arg, "path") !== "" ? [textArgument(arg, "path")] : []), ...stringList(arg["paths"], "paths", run.settings.MAX_GREP_PATHS)];
  return (requested.length > 0 ? requested : [run.cwd]).map((target) => {
    const real = guarded(run, target);
    requireExists(real, target);
    return real;
  });
}

/** Opcje `rg` z pól wywołania, ustawień i wykluczeń chronionych katalogów. */
function grepOptions(run: FilesRun, arg: Record<string, unknown>, roots: string[], mode: string): GrepOptions {
  const context = integerArgument(arg, "-C", 0, 0, 100);
  const exclusions: string[] = [];
  for (const root of roots) {
    let isDir = false;
    try {
      isDir = statSync(root).isDirectory();
    } catch {
      isDir = false;
    }
    if (isDir) for (const item of exclusionGlobs(root, run.settings, run.cwd, run.env)) if (!exclusions.includes(item)) exclusions.push(item);
  }
  const content = mode === "content";
  return {
    pattern: textArgument(arg, "pattern", true, 1, 5000), paths: roots, glob: textArgument(arg, "glob"), type: textArgument(arg, "type"),
    ignoreCase: booleanArgument(arg, "-i", false), before: content ? integerArgument(arg, "-B", context, 0, 100) : 0, after: content ? integerArgument(arg, "-A", context, 0, 100) : 0,
    multiline: booleanArgument(arg, "multiline", false), fixed: booleanArgument(arg, "fixed_strings", false), maxCount: integerArgument(arg, "max_count_per_file", 0, 0, 1e6),
    threads: integerArgument(arg, "threads", run.settings.GREP_THREADS, 0, 1e4), maxFilesize: textArgument(arg, "max_filesize") || run.settings.GREP_MAX_FILESIZE,
    filesWithoutMatch: booleanArgument(arg, "files_without_match", false), exclusionGlobs: exclusions, backend: run.settings.GREP_BACKEND,
    timeoutMs: run.settings.GREP_TIMEOUT_S * 1000, storeMax: run.settings.GREP_STORE_MAX, onlyMatching: booleanArgument(arg, "only_matching", false) && content,
  };
}

// --- Zamiana podglądowa i tryb wyniku ---
/** Podgląd zamiany `replace` na dopasowanych wierszach (grupy `$1`, `${name}`), bez zapisu. */
function applyReplace(found: GrepResult, options: GrepOptions, replacement: string): void {
  const flags = "g" + (options.ignoreCase ? "i" : "") + (options.multiline ? "ms" : "");
  let expression: RegExp;
  try {
    expression = new RegExp(options.fixed ? options.pattern.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") : options.pattern, flags);
  } catch (failure) {
    throw new ToolError("invalid_argument", "field replace needs a pattern valid as a JavaScript regular expression: " + (failure as Error).message + ".");
  }
  const template = replacement.replace(/\$\{(\w+)\}/g, "$<$1>");
  if (/\$<\d+>/.test(template)) throw new ToolError("invalid_argument", "field replace has an invalid replacement template.", "Write groups as $1 or ${name}.");
  for (const path of found.order) {
    const entry = found.files.get(path)!;
    entry.items = entry.items.map(([kind, number, text, offset]) => [kind, number, kind === "m" ? text.replace(expression, template) : text, offset]);
  }
}

/** Tryb wyniku: przy `adaptive` i wielu trafieniach liczniki zamiast treści (z podpowiedzią). */
function grepMode(run: FilesRun, arg: Record<string, unknown>, found: GrepResult, mode: string, filesMatched: number, notes: string[]): string {
  const limit = run.settings.GREP_COUNT_FIRST_MAX;
  if (booleanArgument(arg, "adaptive", false) && mode === "content" && limit > 0 && limit < found.matchesTotal) {
    notes.push("hint: " + found.matchesTotal + " matches in " + filesMatched + " files; narrow path, glob or type, then content");
    return "count";
  }
  return mode;
}

/** Wiersze wyniku dla trybu i opcji składania. */
function grepItems(run: FilesRun, arg: Record<string, unknown>, found: GrepResult, options: GrepOptions, mode: string, filesMatched: number, notes: string[]): string[] {
  if (options.filesWithoutMatch) return [...found.withoutMatch];
  const countBy = typeof arg["count_by"] === "string" ? arg["count_by"] : "";
  if (!["", "file", "dir", "ext"].includes(countBy)) throw argumentError("field count_by accepts the values: file, dir, ext.");
  const effective = grepMode(run, arg, found, mode, filesMatched, notes);
  const content = effective === "content";
  const enclosing = booleanArgument(arg, "enclosing", false) && content ? pythonEnclosing(run.settings.PROGRAM_TIMEOUT_S, run.env) : undefined;
  const items = grepLines(found, effective, arg["format"] === "compact" ? "compact" : "text", {
    numbers: booleanArgument(arg, "-n", true), maxColumns: integerArgument(arg, "max_columns", run.settings.GREP_MAX_LINE_CHARS, 20, 1e9),
    context: (options.before > 0 || options.after > 0) && content, dedupe: booleanArgument(arg, "dedupe_lines", false) && content, countBy, enclosing, sort: typeof arg["sort"] === "string" ? arg["sort"] : "",
  });
  return booleanArgument(arg, "trim", false) ? items.map((line) => (line.startsWith("  ") ? "  " + line.trim() : line.trim())) : items;
}

/** Dopasowania jako rekordy danych (ścieżka, wiersz, offset, rodzaj, tekst) do limitu. */
function grepMatches(found: GrepResult, maxColumns: number, limit: number): Record<string, unknown>[] {
  const matches: Record<string, unknown>[] = [];
  for (const path of found.order)
    for (const [kind, line, text, offset] of found.files.get(path)!.items)
      matches.push({ path, line, offset, kind: kind === "m" ? "match" : "context", text: truncateLine(text, maxColumns) });
  return matches.slice(0, limit > 0 ? limit : matches.length);
}

/** Widok tabeli trafień z wierszy `plik:N:tekst` albo ścieżek. */
function matchesView(rows: string[], mode: string): ViewNode {
  const columns = mode === "content" ? ["path", "line", "text"] : mode === "count" ? ["path", "count"] : ["path"];
  const cells: TableCell[][] = rows.map((row) => {
    if (mode === "content") {
      const match = /^(.*?)[:-](\d+)[:-](.*)$/.exec(row);
      return match !== null ? [match[1]!, match[2]!, match[3]!] : [row, "", ""];
    }
    if (mode === "count") {
      const index = row.lastIndexOf(":");
      return index > 0 ? [row.slice(0, index), row.slice(index + 1)] : [row, ""];
    }
    return [row];
  });
  return table(columns.map((key) => ({ key, label: key })), cells);
}

// --- Obsługa narzędzia ---
/** Kolejna strona z migawki kursora. */
function cursorPage(run: FilesRun, arg: Record<string, unknown>, limit: number): ToolResult {
  const page = pageItems(run.snapshots, { items: [], offset: 0, limit, label: "grep", cursor: String(arg["cursor"]), session: run.session, now: run.ctx.clock.now(), budget: listBudget(run.settings) });
  const text = page.shown.join("\n");
  return buildResult(run, { text, control: page.control, data: { truncated: page.control.length > 0, next_cursor: page.cursor }, view: linesView("grep", page.shown) });
}

/** Obsługa narzędzia SearchContent. */
async function runSearchContent(input: Record<string, unknown>, ctx: Parameters<ToolDefinition["run"]>[1]): Promise<ToolResult> {
  const run = prepare(ctx);
  if (typeof input["cursor"] === "string" && input["cursor"] !== "") return cursorPage(run, input, integerArgument(input, "head_limit", run.settings.GREP_MAX_MATCHES, 0, 1e7));
  const mode = choiceArgument(input, "output_mode", ["content", "files_with_matches", "count"], "files_with_matches");
  const options = grepOptions(run, input, grepRoots(run, input), mode);
  let found: GrepResult;
  try {
    found = await runGrep(options, (path) => protectedIn(run, path), ctx.clock, run.env);
  } catch (failure) {
    throw new ToolError("not_found", (failure as Error).message + ".", "Set DANACO_TOOLS_FILES_GREP_BACKEND to the rg program from the program catalogue.");
  }
  if (found.error !== "") throw new ToolError("invalid_argument", "pattern rejected by " + options.backend + ": " + found.error, "Literal text: fixed_strings=true; lookaround needs PCRE2.");
  if (input["replace"] !== undefined && input["replace"] !== null && mode === "content") applyReplace(found, options, String(input["replace"]));
  const filesMatched = options.filesWithoutMatch ? found.withoutMatch.length : found.order.filter((path) => found.files.get(path)!.count > 0).length;
  const data: Record<string, unknown> = { files_searched: found.filesSearched, files_matched: filesMatched, matches_total: found.matchesTotal };
  if (found.hiddenByPolicy > 0) data["hidden_by_policy"] = found.hiddenByPolicy;
  const notes: string[] = [];
  if (found.timedOut) {
    data["timed_out"] = true;
    notes.push("warn: search stopped after the time limit; result incomplete");
  }
  const ordered = orderedPaths(found, typeof input["sort"] === "string" ? input["sort"] : "");
  const firstHits = mode === "content" ? ordered.flatMap((path) => found.files.get(path)!.items.filter(([kind]) => kind === "m").map(([, number]) => path + ":" + number)) : ordered.filter((path) => found.files.get(path)!.count > 0);
  ctx.emit({ version: 1, root: { kind: "keyvalue", title: "search", props: { entries: [{ key: "tool", value: "SearchContent" }, { key: "target", value: options.paths.join(", ") }, { key: "pattern", value: options.pattern }, { key: "hits", value: String(mode === "files_with_matches" ? filesMatched : found.matchesTotal) }, { key: "first", value: firstHits.slice(0, run.settings.PREVIEW_FIRST_HITS).join("\n") }] } } });
  const items = grepItems(run, input, found, options, mode, filesMatched, notes);
  if (items.length === 0) {
    data["truncated"] = false;
    return buildResult(run, { text: "0", control: notes, data, view: linesView("grep", ["0"]), unchangedSince: input["unchanged_since"] });
  }
  const headLimit = integerArgument(input, "head_limit", run.settings.GREP_MAX_MATCHES, 0, 1e7);
  const offset = integerArgument(input, "offset", 0, 0, 1e9);
  const page = pageItems(run.snapshots, { items, offset, limit: headLimit, label: "grep", session: run.session, now: ctx.clock.now(), budget: listBudget(run.settings) });
  let text = page.shown.join("\n");
  data["truncated"] = page.control.length > 0;
  if (page.cursor !== "") {
    data["next_offset"] = offset + page.shown.length;
    data["next_cursor"] = page.cursor;
  }
  if (mode === "content") data["matches"] = grepMatches(found, integerArgument(input, "max_columns", run.settings.GREP_MAX_LINE_CHARS, 20, 1e9), run.settings.GREP_MATCHES_MAX);
  if (run.settings.MASK_RESULTS) {
    const outcome = maskResult(text);
    if (outcome.kinds.length > 0) data["masked"] = outcome.kinds;
    text = outcome.text;
  }
  const links: ResultLink[] = mode === "files_with_matches" && !options.filesWithoutMatch && (input["count_by"] === undefined || input["count_by"] === null || input["count_by"] === "") && items.length <= Math.max(1, run.settings.RESULT_LINKS_MAX)
    ? items.filter((path) => path.startsWith("/")).map((path) => ({ path, description: "" })) : [];
  return buildResult(run, { text, control: [...page.control, ...notes], data, view: matchesView(text.split("\n"), mode), links, unchangedSince: input["unchanged_since"] });
}

// --- Definicja narzędzia ---
/** Narzędzie SearchContent: wyszukiwanie w treści plików wyrażeniem regularnym. */
const SEARCH_CONTENT: ToolDefinition = {
  name: "SearchContent",
  title: "Search content",
  description: "Searches file content with a regular expression (ripgrep) and returns files, counts or matching lines.\n\n# Instructions\n- Match context (-A, -B, -C) works with output_mode=content; paths adds more files to path.\n- A result above head_limit is paged; the next page is returned by the cursor from the last result line.\n- Protected paths are skipped; the number skipped is hidden_by_policy.\n\nDo NOT use it to list files by name; SearchFile does that.\n\nExample: pattern \"def \\\\w+\", glob \"*.py\", output_mode \"content\".",
  inputSchema: {
    type: "object",
    properties: {
      pattern: prop("string", "Regular expression (ripgrep) to search; at most 5000 characters", "none (required)"),
      path: prop("string", "File or directory to search", "working directory"),
      glob: prop("string", "File name filter in glob syntax (*.py)", "none"),
      type: prop("string", "File type of ripgrep (rg --type-list)", "none"),
      output_mode: prop("string", "Result: files_with_matches (files), content (lines) or count (counts)", "files_with_matches", { enum: ["content", "files_with_matches", "count"] }),
      "-A": prop("integer", "Context lines after a match, 0–100; content mode only", "value of -C (0)", { minimum: 0 }),
      "-B": prop("integer", "Context lines before a match, 0–100; content mode only", "value of -C (0)", { minimum: 0 }),
      "-C": prop("integer", "Context lines before and after a match, 0–100; content mode only", "0", { minimum: 0 }),
      "-i": prop("boolean", "Ignores letter case", "false"),
      "-n": prop("boolean", "Numbers lines; content mode only", "true"),
      multiline: prop("boolean", "Allows matches across line boundaries", "false"),
      head_limit: prop("integer", "Maximum result lines per page; 0 means no limit", "1000", { minimum: 0 }),
      offset: prop("integer", "Number of skipped result lines", "0", { minimum: 0 }),
      fixed_strings: prop("boolean", "Treats pattern as literal text", "false"),
      sort: prop("string", "File order: path or mtime", "ripgrep order", { enum: ["path", "mtime"] }),
      max_columns: prop("integer", "Maximum characters per result line; longer lines are cut", "500", { minimum: 20 }),
      max_count_per_file: prop("integer", "Maximum matches in one file; 0 means no limit", "0", { minimum: 0 }),
      files_without_match: prop("boolean", "Returns files without matches", "false"),
      adaptive: prop("boolean", "Returns counts instead of content when there are more than 50 matches", "false"),
      count_by: prop("string", "Counters grouped by file, dir or ext", "none", { enum: ["file", "dir", "ext"] }),
      dedupe_lines: prop("boolean", "Collapses identical lines with their count", "false"),
      only_matching: prop("boolean", "Returns only the matched fragments; content mode only", "false"),
      trim: prop("boolean", "Strips whitespace from both ends of lines", "false"),
      enclosing: prop("boolean", "Adds the enclosing Python function or class name", "false"),
      replace: prop("string", "Replacement template with $1 groups; preview in output_mode=content, no write", "none"),
      paths: prop("array", "Additional files to search; at most 200", "none", { items: { type: "string" } }),
      threads: prop("integer", "Number of ripgrep threads; 0 means automatic", "0", { minimum: 0 }),
      max_filesize: prop("string", "Largest searched file in the 10M form", "10M"),
      format: prop("string", "Result text style: text or compact", "text", { enum: ["text", "compact"] }),
      cursor: prop("string", "Cursor from the last line of the previous result", "none"),
      unchanged_since: prop("string", "Etag of the previous result; a matching etag returns no content", "none"),
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: runSearchContent,
};

export { SEARCH_CONTENT, applyReplace, runSearchContent };
