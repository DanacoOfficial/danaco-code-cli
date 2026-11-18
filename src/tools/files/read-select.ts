// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyboru treści narzędzia Read. Odpowiada za selektory (offset z limit, ranges, tail,
// around, symbol, json_path, diff_since, zarys, symbole), wzajemne wykluczanie selektorów oraz
// numerowanie wybranych wierszy.

import { ToolError } from "../tool.ts";
import { argumentError, integerArgument } from "./common.ts";
import type { FilesRun } from "./common.ts";
import { unifiedDiff } from "./diff.ts";
import { jsonLimitDepth, jsonSelect } from "./json-ops.ts";
import { aroundRanges, parseRanges } from "./ops.ts";
import type { FileScan } from "./ops.ts";
import { PythonSyntaxError, PythonUnavailableError, findSymbol, formatOutline, outlineFor, symbolsFor } from "./outline.ts";

// --- Wynik wyboru ---
/**
 * Wybrana treść: wiersze numerowane (`numbered`) albo gotowe wiersze (`rows`) oraz dalsza część.
 */
interface Selection {
  mode: string;
  numbered: [number, string][];
  rows: string[];
  nextOffset: number;
  defaultCut: boolean;
  notes: string[];
  extra: Record<string, unknown>;
}

/** Pusta selekcja wierszy. */
function selection(partial: Partial<Selection> = {}): Selection {
  return { mode: "lines", numbered: [], rows: [], nextOffset: 0, defaultCut: false, notes: [], extra: {}, ...partial };
}

/** Selektory treści wykluczające się wzajemnie. */
const SELECTORS = ["ranges", "around", "tail", "symbol", "json_path"];

/** Wiersze numerowane dla listy zakresów `[od, do]`. */
function numbered(lines: readonly string[], spans: readonly [number, number][]): [number, string][] {
  const out: [number, string][] = [];
  for (const [low, high] of spans) for (let n = low; n <= high; n++) out.push([n, lines[n - 1] ?? ""]);
  return out;
}

/** Czy wartość pola jest podana (nie pusta, nie pusta lista ani obiekt). */
function given(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return true;
}

/**
 * Selektory podane w wywołaniu; dwa naraz to błąd; `json_depth` bez `json_path` liczy się jako
 * `json_path`.
 */
function chosenSelectors(arg: Record<string, unknown>): string[] {
  const chosen = SELECTORS.filter((key) => given(arg[key]));
  if (chosen.length > 1) throw argumentError("fields " + chosen.join(", ") + " are mutually exclusive; give one of them per call.");
  if (arg["json_depth"] !== undefined && arg["json_depth"] !== null && !given(arg["json_path"])) chosen.push("json_path");
  return chosen;
}

// --- Poszczególne selektory ---
/** Okno offset/limit; `offset` ponad plik to błąd; ucięcie domyślne oznacza `defaultCut`. */
function selectWindow(run: FilesRun, arg: Record<string, unknown>, lines: readonly string[]): Selection {
  const total = lines.length;
  const offset = Math.max(integerArgument(arg, "offset", 1, 0, 1e9), 1);
  const defaultLimit = run.settings.READ_MAX_LINES;
  const explicit = arg["limit"] !== undefined && arg["limit"] !== null;
  const limit = explicit ? integerArgument(arg, "limit", defaultLimit, 1, 1e9) : defaultLimit;
  if (total > 0 && offset > total) throw new ToolError("invalid_argument", "offset=" + offset + " is beyond the file (" + total + " lines).", "Give an offset from 1 to " + total + ".");
  const last = Math.min(offset + limit - 1, total);
  const more = last < total;
  return selection({ numbered: total > 0 ? numbered(lines, [[offset, last]]) : [], nextOffset: more ? last + 1 : 0, defaultCut: more && !explicit });
}

/** Ostatnie `tail` wierszy. */
function selectTail(arg: Record<string, unknown>, lines: readonly string[]): Selection {
  const count = integerArgument(arg, "tail", 1, 1, 1e9);
  return selection({ numbered: lines.length > 0 ? numbered(lines, [[Math.max(lines.length - count, 0) + 1, lines.length]]) : [] });
}

/** Zakresy `ranges` po walidacji i scaleniu. */
function selectRanges(run: FilesRun, arg: Record<string, unknown>, lines: readonly string[]): Selection {
  try {
    return selection({ numbered: numbered(lines, parseRanges(arg["ranges"], lines.length, run.settings.READ_RANGES_MAX)) });
  } catch (failure) {
    throw argumentError((failure as Error).message + ".");
  }
}

/** Okolice wierszy pasujących do `around.pattern`; brak trafień to `no_match`. */
function selectAround(run: FilesRun, arg: Record<string, unknown>, lines: readonly string[]): Selection {
  const around = arg["around"];
  if (typeof around !== "object" || around === null || Array.isArray(around) || typeof (around as Record<string, unknown>)["pattern"] !== "string" || (around as Record<string, unknown>)["pattern"] === "")
    throw argumentError("field around must be an object {pattern: expression, context: number of lines}.");
  const record = around as Record<string, unknown>;
  const context = integerArgument(record, "context", 3, 0, 100);
  let spans: [number, number][];
  let hits: number;
  try {
    [spans, hits] = aroundRanges(lines, record["pattern"] as string, context, run.settings.READ_AROUND_MAX_MATCHES);
  } catch (failure) {
    throw argumentError((failure as Error).message + ".");
  }
  if (spans.length === 0) throw new ToolError("no_match", "around.pattern does not match any line.", "Find the line with SearchContent.");
  return selection({ numbered: numbered(lines, spans), extra: { around_hits: hits } });
}

/** Wycinek JSON po `json_path` z ograniczeniem głębokości `json_depth`. */
function selectJson(arg: Record<string, unknown>, text: string): Selection {
  const depth = arg["json_depth"] !== undefined && arg["json_depth"] !== null ? integerArgument(arg, "json_depth", -1, 0, 20) : undefined;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (failure) {
    throw new ToolError("invalid_argument", "file is not valid JSON: " + (failure as Error).message + ".");
  }
  try {
    if (given(arg["json_path"])) data = jsonSelect(data, String(arg["json_path"]));
  } catch (failure) {
    throw new ToolError("no_match", (failure as Error).message, "json_depth=1 shows the top-level keys.");
  }
  if (depth !== undefined) data = jsonLimitDepth(data, depth);
  return selection({ mode: "json", rows: JSON.stringify(data, null, 2).split("\n") });
}

/** Diff względem migawki `diff_since`; `undefined`, gdy migawki brak albo skrót nie pasuje. */
function selectDiff(run: FilesRun, arg: Record<string, unknown>, real: string, scan: FileScan, text: string): Selection | undefined {
  const previous = run.registry.loadSnapshot(real);
  const wanted = String(arg["diff_since"]).trim();
  if (previous === undefined || !(wanted === "last" || previous[0].startsWith(wanted))) return undefined;
  if (previous[0] === scan.sha256) return selection({ mode: "diff", rows: ["= " + scan.sha256.slice(0, 8)] });
  return selection({ mode: "diff", rows: unifiedDiff(previous[1], text, real.split("/").pop() ?? real, 2) });
}

/** Zakres symbolu Pythona albo ctags; brak to `no_match`, zły Python to `invalid_argument`. */
function selectSymbol(run: FilesRun, arg: Record<string, unknown>, real: string, text: string, lines: readonly string[]): Selection {
  try {
    const [start, end] = findSymbol(real, text, lines, String(arg["symbol"]), run.settings.PROGRAM_TIMEOUT_S, run.env);
    return selection({ numbered: numbered(lines, [[start, end]]) });
  } catch (failure) {
    if (failure instanceof PythonSyntaxError) throw new ToolError("invalid_argument", "file is not valid Python code: " + failure.message + " (line " + failure.lineno + ").");
    if (failure instanceof PythonUnavailableError) throw new ToolError("not_found", "python3 is unavailable; the symbol selector needs the interpreter.", 'Use around or ranges, or syntax="outline".');
    throw new ToolError("no_match", (failure as Error).message, 'syntax="outline" lists the available symbols.');
  }
}

/** Czy wywołanie żąda zarysu: `syntax=outline`, `outline_first` albo próg wielkości pliku. */
function wantsOutline(run: FilesRun, arg: Record<string, unknown>, total: number, hasSelector: boolean): boolean {
  if (arg["syntax"] === "outline") return true;
  const plain = !hasSelector && (arg["offset"] === undefined || arg["offset"] === null) && (arg["limit"] === undefined || arg["limit"] === null);
  if (arg["outline_first"] !== undefined && arg["outline_first"] !== null) return plain && arg["outline_first"] === true;
  const threshold = run.settings.READ_OUTLINE_THRESHOLD;
  return plain && threshold > 0 && total > threshold;
}

/**
 * Wybór treści według pól wywołania; kolejność: symbols, outline, diff_since, json, symbol, around,
 * tail, ranges, okno.
 */
function select(run: FilesRun, arg: Record<string, unknown>, real: string, scan: FileScan, text: string, lines: readonly string[]): Selection {
  const chosen = chosenSelectors(arg);
  if (arg["syntax"] === "symbols") {
    const [rows, method] = symbolsFor(real, text, lines, run.settings.PROGRAM_TIMEOUT_S, run.env);
    return selection({ mode: "outline", rows: rows.length > 0 ? rows : ["0"], extra: { outline: method } });
  }
  if (wantsOutline(run, arg, lines.length, chosen.length > 0)) {
    const [rows, method] = outlineFor(real, text, lines, run.settings.PROGRAM_TIMEOUT_S, run.env);
    const formatted = formatOutline(rows);
    return selection({ mode: "outline", rows: formatted.length > 0 ? formatted : ["0"], extra: { outline: method } });
  }
  if (given(arg["diff_since"])) {
    const diff = selectDiff(run, arg, real, scan, text);
    if (diff !== undefined) return diff;
    const window = selectWindow(run, arg, lines);
    window.notes.push("warn: no snapshot for diff_since; full content returned");
    return window;
  }
  if (chosen.includes("json_path")) return selectJson(arg, text);
  if (chosen.includes("symbol")) return selectSymbol(run, arg, real, text, lines);
  if (chosen.includes("around")) return selectAround(run, arg, lines);
  if (chosen.includes("tail")) return selectTail(arg, lines);
  if (chosen.includes("ranges")) return selectRanges(run, arg, lines);
  return selectWindow(run, arg, lines);
}

export { SELECTORS, chosenSelectors, select, selection, selectWindow };
export type { Selection };
