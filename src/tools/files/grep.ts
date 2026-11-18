// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyszukiwania w treści podsystemu files. Odpowiada za budowę argumentów `rg`, odczyt
// strumienia JSON (dopasowania, kontekst, podsumowanie) z filtrem polityki ścieżek, limit
// czasu, składanie wierszy wyniku (content, files_with_matches, count, dedupe) i metadane Stat.

import { lstatSync, readlinkSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, extname } from "node:path";
import type { EnvSource } from "../../config/index.ts";
import type { Clock } from "../../shared/index.ts";
import { classify, guessEncoding, isoUtc, scanFile, truncateLine } from "./ops.ts";
import { findProgram, programEnvironment } from "./programs.ts";

// --- Opcje i wynik wyszukiwania ---
/** Opcje wyszukiwania w treści przekazywane programowi `rg`. */
interface GrepOptions {
  pattern: string;
  paths: string[];
  glob: string;
  type: string;
  ignoreCase: boolean;
  before: number;
  after: number;
  multiline: boolean;
  fixed: boolean;
  maxCount: number;
  threads: number;
  maxFilesize: string;
  filesWithoutMatch: boolean;
  exclusionGlobs: string[];
  backend: string;
  timeoutMs: number;
  storeMax: number;
  onlyMatching: boolean;
}

/**
 * Jeden element wyniku: rodzaj (`m` dopasowanie, `c` kontekst, `s` separator), wiersz, tekst,
 * offset.
 */
type GrepItem = [string, number, string, number];

/** Wpis pliku w wyniku: liczba dopasowań i przechowywane elementy. */
interface GrepFile {
  count: number;
  items: GrepItem[];
}

/** Wynik wyszukiwania: pliki w kolejności, liczniki, pliki bez trafień i ukryte przez politykę. */
interface GrepResult {
  files: Map<string, GrepFile>;
  order: string[];
  filesSearched: number;
  matchesTotal: number;
  elapsedMs: number;
  stored: number;
  timedOut: boolean;
  withoutMatch: string[];
  hiddenByPolicy: number;
  error: string;
}

/** Argumenty `rg` dla opcji: JSON albo lista plików bez trafień, flagi, limity, filtry, wzorzec. */
function buildRgArgs(options: GrepOptions): string[] {
  const args = ["--no-messages", "--no-config", "--color", "never", options.filesWithoutMatch ? "--files-without-match" : "--json"];
  if (options.fixed) args.push("-F");
  if (options.ignoreCase) args.push("-i");
  if (options.multiline) args.push("-U", "--multiline-dotall");
  if (!options.filesWithoutMatch) {
    if (options.before > 0) args.push("-B", String(options.before));
    if (options.after > 0) args.push("-A", String(options.after));
  }
  if (options.maxCount > 0) args.push("-m", String(options.maxCount));
  if (options.threads > 0) args.push("--threads", String(options.threads));
  if (options.maxFilesize !== "") args.push("--max-filesize", options.maxFilesize);
  if (options.type !== "") args.push("-t", options.type);
  for (const item of options.glob.trim().split(/\s+/)) if (item !== "") args.push("--glob", item);
  for (const item of options.exclusionGlobs) args.push("--glob", item);
  args.push("-e", options.pattern, "--", ...options.paths);
  return args;
}

/** Tekst węzła JSON `rg` (`text` albo `bytes` w base64). */
function textOf(node: unknown): string {
  if (typeof node !== "object" || node === null) return "";
  const record = node as Record<string, unknown>;
  if (typeof record["text"] === "string") return record["text"];
  if (typeof record["bytes"] === "string") return Buffer.from(record["bytes"], "base64").toString("utf-8");
  return "";
}

/** Dopisuje dopasowanie albo kontekst z jednego zdarzenia JSON do wyniku. */
function storeEvent(result: GrepResult, options: GrepOptions, kind: string, data: Record<string, unknown>, path: string): void {
  let entry = result.files.get(path);
  if (entry === undefined) {
    entry = { count: 0, items: [] };
    result.files.set(path, entry);
    result.order.push(path);
  }
  const number = typeof data["line_number"] === "number" ? data["line_number"] : 0;
  const text = textOf(data["lines"]).replace(/\n$/, "");
  const submatches = Array.isArray(data["submatches"]) ? (data["submatches"] as Record<string, unknown>[]) : [];
  if (kind === "match") {
    entry.count += Math.max(submatches.length, 1);
    result.matchesTotal += Math.max(submatches.length, 1);
  }
  if (result.stored >= options.storeMax) return;
  const offset = typeof data["absolute_offset"] === "number" ? data["absolute_offset"] : 0;
  if (kind === "match" && options.onlyMatching) {
    for (const sub of submatches) {
      entry.items.push(["m", number, textOf(sub["match"]), offset + (typeof sub["start"] === "number" ? sub["start"] : 0)]);
      result.stored++;
    }
    return;
  }
  (text.includes("\n") ? text.split("\n") : [text]).forEach((line, index) => {
    entry!.items.push([kind === "match" ? "m" : "c", number + index, line, offset]);
    result.stored++;
  });
}

/** Składa zdarzenia JSON `rg` (match, context, summary) w wynik; ścieżki chronione są pomijane. */
function consumeJsonLine(raw: string, result: GrepResult, options: GrepOptions, blocked: (path: string) => boolean, progress: { files: number }): void {
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }
  const kind = event["type"];
  const data = (event["data"] ?? {}) as Record<string, unknown>;
  if (kind === "begin") progress.files++;
  if (kind === "match" || kind === "context") {
    const path = textOf(data["path"]);
    if (!blocked(path)) storeEvent(result, options, kind, data, path);
  } else if (kind === "summary") {
    const stats = (data["stats"] ?? {}) as Record<string, unknown>;
    result.filesSearched = typeof stats["searches"] === "number" ? stats["searches"] : 0;
    const elapsed = (stats["elapsed"] ?? {}) as Record<string, unknown>;
    result.elapsedMs = Math.floor(((elapsed["nanos"] as number | undefined) ?? 0) / 1e6 + ((elapsed["secs"] as number | undefined) ?? 0) * 1000);
  }
}

/** Czyta strumień bajtów wiersz po wierszu, wołając `onLine` dla każdego pełnego wiersza. */
async function readLines(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of stream) {
    pending += decoder.decode(chunk, { stream: true });
    let index = pending.indexOf("\n");
    while (index >= 0) {
      onLine(pending.slice(0, index));
      pending = pending.slice(index + 1);
      index = pending.indexOf("\n");
    }
  }
  pending += decoder.decode();
  if (pending !== "") onLine(pending);
}

/**
 * Uruchamia `rg` i składa wynik; wpisy ścieżek chronionych są odrzucane (druga warstwa obok
 * `--glob '!…'`). Przekroczenie limitu czasu zabija proces i oznacza `timedOut`. Brak programu
 * rzuca `Error` z nazwą programu.
 */
async function runGrep(options: GrepOptions, isProtected: (path: string) => boolean, clock: Clock, env: EnvSource, onProgress?: (files: number, matches: number) => void): Promise<GrepResult> {
  const result: GrepResult = { files: new Map(), order: [], filesSearched: 0, matchesTotal: 0, elapsedMs: 0, stored: 0, timedOut: false, withoutMatch: [], hiddenByPolicy: 0, error: "" };
  const program = findProgram(env, options.backend);
  if (program === "") throw new Error("search program " + options.backend + " is unavailable");
  const started = clock.monotonicNow();
  const process = Bun.spawn([program, ...buildRgArgs(options)], { stdin: "ignore", stdout: "pipe", stderr: "pipe", env: programEnvironment(env) });
  const cancel = clock.setTimeout(() => {
    result.timedOut = true;
    process.kill();
  }, options.timeoutMs, { unref: true });
  const cache = new Map<string, boolean>();
  const hidden = new Set<string>();
  const blocked = (path: string): boolean => {
    let value = cache.get(path);
    if (value === undefined) {
      value = isProtected(path);
      cache.set(path, value);
      if (value) hidden.add(path);
    }
    return value;
  };
  const progress = { files: 0 };
  try {
    await readLines(process.stdout, (line) => {
      if (options.filesWithoutMatch) {
        if (line !== "" && !blocked(line)) result.withoutMatch.push(line);
      } else consumeJsonLine(line, result, options, blocked, progress);
      if (onProgress !== undefined) onProgress(options.filesWithoutMatch ? result.withoutMatch.length : progress.files, result.matchesTotal);
    });
    const errorText = (await new Response(process.stderr).text()).trim();
    const code = await process.exited;
    if (code === 2 && errorText !== "" && result.matchesTotal === 0 && result.withoutMatch.length === 0) result.error = errorText.split("\n")[0]!.slice(0, 300);
  } finally {
    cancel();
    if (process.exitCode === null) process.kill();
  }
  if (result.elapsedMs === 0) result.elapsedMs = Math.floor(clock.monotonicNow() - started);
  result.hiddenByPolicy = hidden.size;
  return result;
}

// --- Składanie wierszy wyniku ---
/** Elementy jednego pliku z separatorem `--` między nieciągłymi blokami kontekstu. */
function collapseBlocks(items: GrepItem[], context: boolean): GrepItem[] {
  if (!context) return items;
  const result: GrepItem[] = [];
  let previous: number | undefined;
  for (const item of items) {
    if (previous !== undefined && item[1] > previous + 1) result.push(["s", 0, "--", 0]);
    result.push(item);
    previous = item[1];
  }
  return result;
}

/** Opcje składania wierszy wyniku. */
interface GrepLineOptions {
  numbers?: boolean;
  maxColumns?: number;
  context?: boolean;
  dedupe?: boolean;
  countBy?: string;
  enclosing?: ((file: string, line: number) => string) | undefined;
  sort?: string;
}

/** Ścieżki wyniku w żądanej kolejności: `mtime` (najnowsze pierwsze), `path` albo kolejność rg. */
function orderedPaths(result: GrepResult, sort: string): string[] {
  const order = [...result.order];
  if (sort === "mtime") {
    const mtime = (path: string): number => {
      try {
        return statSync(path).mtimeMs;
      } catch {
        return 0;
      }
    };
    order.sort((a, b) => mtime(b) - mtime(a));
  } else if (sort === "path") order.sort();
  return order;
}

/** Liczniki trafień wg pliku, katalogu albo rozszerzenia. */
function countRows(result: GrepResult, order: string[], countBy: string, style: string): string[] {
  const counter = new Map<string, number>();
  for (const path of order) {
    const key = countBy === "ext" ? extname(path).toLowerCase() || "(none)" : countBy === "dir" ? dirname(path) : path;
    counter.set(key, (counter.get(key) ?? 0) + (result.files.get(path)?.count ?? 0));
  }
  return [...counter.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([key, count]) => (style === "compact" ? key + "\t" + count : key + ":" + count));
}

/** Wiersze zwinięte: `tekst\t×N\tplik:wiersz,…`. */
function dedupeRows(result: GrepResult, order: string[], maxColumns: number): string[] {
  const groups = new Map<string, string[]>();
  for (const path of order)
    for (const [kind, number, text] of result.files.get(path)?.items ?? [])
      if (kind === "m") {
        const key = text.trim();
        const where = groups.get(key) ?? [];
        where.push(path + ":" + number);
        groups.set(key, where);
      }
  return [...groups.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([text, where]) => {
    const shown = where.slice(0, 5).join(",") + (where.length > 5 ? ",+" + (where.length - 5) : "");
    return truncateLine(text, maxColumns) + "\t×" + where.length + "\t" + shown;
  });
}

/** Wiersze treści: `plik:N:tekst` (dopasowanie), `plik-N-tekst` (kontekst), `--` (separator). */
function contentRows(result: GrepResult, order: string[], style: string, options: GrepLineOptions): string[] {
  const numbers = options.numbers ?? true;
  const maxColumns = options.maxColumns ?? 0;
  const lines: string[] = [];
  for (const path of order) {
    const items = collapseBlocks(result.files.get(path)?.items ?? [], options.context ?? false);
    if (style === "compact") lines.push(path);
    for (const [kind, number, text] of items) {
      if (kind === "s") {
        lines.push("--");
        continue;
      }
      let body = truncateLine(text, maxColumns);
      const symbol = options.enclosing !== undefined && kind === "m" ? options.enclosing(path, number) : "";
      if (symbol !== "") body += "\t@" + symbol;
      const sep = kind === "m" ? ":" : "-";
      if (style === "compact") lines.push(numbers ? "  " + number + sep + body : "  " + body);
      else lines.push(numbers ? path + sep + number + sep + body : path + sep + body);
    }
  }
  return lines;
}

/** Wiersze wyniku wg `output_mode` i stylu (`text` albo `compact`). */
function grepLines(result: GrepResult, mode: string, style: string, options: GrepLineOptions = {}): string[] {
  const order = orderedPaths(result, options.sort ?? "");
  if (options.countBy !== undefined && options.countBy !== "") return countRows(result, order, options.countBy, style);
  if (mode === "files_with_matches") return order.filter((path) => (result.files.get(path)?.count ?? 0) > 0);
  if (mode === "count") return order.filter((path) => (result.files.get(path)?.count ?? 0) > 0).map((path) => (style === "compact" ? path + "\t" + result.files.get(path)!.count : path + ":" + result.files.get(path)!.count));
  if (options.dedupe === true) return dedupeRows(result, order, options.maxColumns ?? 0);
  return contentRows(result, order, style, options);
}

// --- Metadane ścieżki dla Stat ---
/** Kolumny narzędzia Stat. */
const STAT_COLUMNS = ["exists", "type", "size", "mtime", "mode", "account", "symlink", "sha256", "lines", "encoding", "eol", "protected"];

/** Metadane jednej ścieżki (bez treści); dla ścieżki nieistniejącej tylko `exists: false`. */
function statEntry(path: string, columns: string[], wantHash: boolean, headBytes: number, fallback: readonly string[]): Record<string, unknown> {
  const entry: Record<string, unknown> = { path };
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(path);
  } catch {
    entry["exists"] = false;
    return entry;
  }
  entry["exists"] = true;
  const kind = info.isSymbolicLink() ? "l" : info.isDirectory() ? "d" : info.isFile() ? "f" : "o";
  entry["type"] = kind;
  entry["size"] = info.size;
  entry["mtime"] = isoUtc(info.mtimeMs / 1000);
  entry["mode"] = (info.mode & 0o7777).toString(8);
  if (columns.includes("account")) entry["account"] = info.uid === userInfo().uid ? userInfo().username : String(info.uid);
  if (columns.includes("symlink") && kind === "l") entry["symlink"] = readlinkSync(path);
  if (kind === "f" && (columns.some((c) => ["sha256", "lines", "encoding", "eol"].includes(c)) || wantHash)) {
    try {
      const scan = scanFile(path, headBytes);
      entry["sha256"] = scan.sha256;
      entry["lines"] = scan.lines;
      entry["eol"] = scan.eol;
      const [fileKind] = classify(path, scan.head);
      entry["encoding"] = fileKind === "text" || fileKind === "notebook" ? guessEncoding(scan.head, fallback) : fileKind;
    } catch {
      return entry;
    }
  }
  return entry;
}

export { STAT_COLUMNS, buildRgArgs, collapseBlocks, grepLines, orderedPaths, runGrep, statEntry };
export type { GrepFile, GrepItem, GrepLineOptions, GrepOptions, GrepResult };
