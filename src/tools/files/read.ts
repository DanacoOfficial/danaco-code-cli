// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Read. Odpowiada za odczyt pliku tekstowego, obrazu, PDF i notatnika z wyborem
// treści, budżetem znaków, numerowaniem, maskowaniem, rejestracją odczytu w sesji, odczytem
// wielu plików ze znanymi skrótami oraz definicję narzędzia ze schematem wejścia.

import { statSync } from "node:fs";
import { basename } from "node:path";
import type { ToolDefinition, ToolResult } from "../tool.ts";
import { ToolError } from "../tool.ts";
import { argumentError, buildResult, choiceArgument, hashMap, integerArgument, linesView, metaEntries, prepare, guarded, renderPairs, requireExists, stringList, textArgument } from "./common.ts";
import type { FilesRun, ResultLink } from "./common.ts";
import { isProtected, maskResult } from "./guard.ts";
import { notebookLines } from "./json-ops.ts";
import { NotRegularFileError, classify, decodeBytes, guessEncoding, isoUtc, numberLines, readRegular, scanFile, splitLines, truncateLine } from "./ops.ts";
import type { FileScan } from "./ops.ts";
import { fitLines } from "./paging.ts";
import { baseMeta, readImage, readPdf } from "./read-media.ts";
import type { ReadOutcome } from "./read-media.ts";
import { select } from "./read-select.ts";
import type { Selection } from "./read-select.ts";
import { resultLimit } from "./settings.ts";
import { mergeSpans } from "./state.ts";

// --- Odczyt pliku tekstowego ---
/** Rejestruje odczyt pliku w sesji. */
function record(run: FilesRun, real: string, scan: FileScan, partial: boolean, ranges?: number[][]): void {
  run.registry.recordRead(real, scan.sha256, scan.mtime, scan.size, partial, ranges);
}

/**
 * Weryfikacja ścieżki faktycznie otwartego pliku (ochrona przed podmianą dowiązania po kontroli).
 */
function verifier(run: FilesRun): (actual: string) => void {
  return (actual) => {
    if (isProtected(actual, run.settings, run.cwd, run.env)) throw new ToolError("protected_path", "protected path: access refused by policy");
  };
}

/** Tekst, wiersze, kodowanie i BOM pliku; notatnik jest zwijany do komórek. */
function loadText(run: FilesRun, arg: Record<string, unknown>, real: string, scan: FileScan, kind: string): [string, string[], string, boolean] {
  const limit = run.settings.READ_FULL_MAX_BYTES;
  if (scan.size > limit) throw new ToolError("too_large", "file has " + scan.size + " B, above the read limit of " + limit + " B.", "Use SearchContent to search the content and Stat for metadata.");
  const encoding = typeof arg["encoding"] === "string" ? arg["encoding"].trim() : "";
  const raw = readRegular(real, verifier(run));
  let text: string;
  let name: string;
  let mark: boolean;
  try {
    [text, name, mark] = decodeBytes(raw, encoding, run.settings.READ_ENCODING_FALLBACK);
  } catch {
    throw argumentError("field encoding names an unknown encoding " + JSON.stringify(encoding) + "; examples: utf-8, cp1250, iso-8859-2.");
  }
  if (kind === "notebook") {
    try {
      return [text, notebookLines(text), name, mark];
    } catch (failure) {
      throw new ToolError("invalid_argument", ".ipynb file is not valid JSON: " + (failure as Error).message + ".");
    }
  }
  return [text, splitLines(text), name, mark];
}

/** Wiersze wyniku dla wybranej treści: numerowane i przycięte albo gotowe (zarys, JSON, diff). */
function textRows(run: FilesRun, arg: Record<string, unknown>, sel: Selection, lines: string[], kind: string, indent: string): string[] {
  if (sel.mode !== "lines") return indent !== "" ? sel.rows.map((row) => indent + row) : sel.rows;
  const numbers = (arg["numbers"] === undefined || arg["numbers"] === null ? run.settings.READ_NUMBERS : arg["numbers"] === true) && kind !== "notebook";
  const maxColumns = integerArgument(arg, "max_columns", run.settings.READ_MAX_COLUMNS, 20, 1e9);
  const rows = numberLines(sel.numbered.map(([n, t]): [number, string] => [n, truncateLine(t, maxColumns)]), numbers, indent);
  return rows.length > 0 ? rows : lines.length === 0 ? ["0L"] : [];
}

/** Linie sterujące ucięcia i offset dalszej części; uzupełnia metadane o znaczniki. */
function cutControl(sel: Selection, meta: Record<string, unknown>, rows: string[], shown: string[], lineCount: number): [string[], number] {
  const control = [...sel.notes];
  let nextOffset = sel.nextOffset;
  const omitted = rows.length - shown.length;
  if (omitted > 0) {
    meta["truncated"] = true;
    meta["overflow"] = rows;
    if (sel.mode === "lines" && sel.numbered.length > 0) {
      nextOffset = sel.numbered[shown.length]![0];
      control.push("…[+" + (sel.numbered.length - shown.length) + "L, offset=" + nextOffset + "]");
    } else control.push("…[+" + omitted + "L]");
  } else if (sel.defaultCut) {
    meta["truncated"] = true;
    control.push("…[+" + (lineCount - nextOffset + 1) + "L, offset=" + nextOffset + "]");
  }
  return [control, nextOffset];
}

/** Odczyt pliku tekstowego: nagłówek, wybór treści, budżet, migawka i rejestracja. */
function readText(run: FilesRun, arg: Record<string, unknown>, real: string, scan: FileScan, kind: string, budget: number, indent: string): ReadOutcome {
  const iso = isoUtc(scan.mtime);
  if (arg["header_only"] === true) {
    const meta = { ...baseMeta(scan, kind, iso), encoding: guessEncoding(scan.head, run.settings.READ_ENCODING_FALLBACK), eol: scan.eol, lines: scan.lines };
    record(run, real, scan, true, []);
    return { meta, out: [], control: [], blocks: [], header: true, path: real };
  }
  const [text, lines, encoding, mark] = loadText(run, arg, real, scan, kind);
  const meta: Record<string, unknown> = { ...baseMeta(scan, kind, iso), encoding, eol: scan.eol, byte_order_mark: mark, lines: lines.length };
  const sel = select(run, arg, real, scan, text, lines);
  const rows = textRows(run, arg, sel, lines, kind, indent);
  const shown = rows.slice(0, fitLines(rows, budget));
  const [control, nextOffset] = cutControl(sel, meta, rows, shown, lines.length);
  if (sel.numbered.length > 0) {
    meta["from"] = sel.numbered[0]![0];
    meta["to"] = sel.numbered[sel.numbered.length - 1]![0];
  }
  meta["next_offset"] = nextOffset;
  Object.assign(meta, sel.extra);
  run.registry.saveSnapshot(real, scan.sha256, text, run.settings.READ_SNAPSHOT_MAX_KB * 1024);
  if (sel.mode !== "lines") record(run, real, scan, true, []);
  else {
    const seen = sel.numbered.slice(0, shown.length);
    record(run, real, scan, seen.length < lines.length, mergeSpans(seen.map(([n]) => [n, n] as [number, number])));
  }
  return { meta, out: shown, control, blocks: [], path: real };
}

// --- Odczyt jednego pliku dowolnego rodzaju ---
/** Błąd dla obiektu niebędącego plikiem zwykłym. */
function notRegular(requested: string): ToolError {
  return new ToolError("invalid_argument", "path " + requested + " is not a regular file (pipe, device or socket).", "Read handles regular files; Stat gives metadata.");
}

/** Skan pliku z przekształceniem błędów systemowych na błędy narzędzia. */
function scan(run: FilesRun, real: string, requested: string): FileScan {
  try {
    return scanFile(real, run.settings.READ_HEAD_BYTES, verifier(run));
  } catch (failure) {
    if (failure instanceof NotRegularFileError) throw notRegular(requested);
    if (failure instanceof ToolError) throw failure;
    throw new ToolError("not_found", "cannot read file " + requested + ": " + ((failure as NodeJS.ErrnoException).code ?? (failure as Error).message) + ".");
  }
}

/** Odczyt jednego pliku: kontrola polityki, istnienie, typ, klasyfikacja i właściwy odczyt. */
function readOne(run: FilesRun, arg: Record<string, unknown>, requested: string, budget: number, indent = ""): ReadOutcome {
  const real = guarded(run, requested);
  requireExists(real, requested);
  let info: ReturnType<typeof statSync> | undefined;
  try {
    info = statSync(real);
  } catch {
    info = undefined;
  }
  if (info?.isDirectory() === true) throw new ToolError("invalid_argument", "path " + requested + " is a directory.", 'List its contents: SearchFile pattern="*" path="' + requested + '".');
  if (info === undefined || !info.isFile()) throw notRegular(requested);
  const scanned = scan(run, real, requested);
  const [kind, detail] = classify(real, scanned.head);
  if (kind === "binary") throw new ToolError("binary", "file " + requested + " is binary (" + detail + ", " + scanned.size + " B); content not returned.", "Metadata: Stat; documents: the matching program from the Danaco catalogue.");
  const recorder = (partial: boolean): void => record(run, real, scanned, partial, []);
  if (kind === "image") return readImage(run, real, scanned, detail, isoUtc(scanned.mtime), recorder, verifier(run));
  if (kind === "pdf") return readPdf(run, arg, real, scanned, budget, isoUtc(scanned.mtime), recorder);
  return readText(run, arg, real, scanned, kind, budget, indent);
}

/** Wiersz nagłówka `kind=… size=… … sha256=<8>`. */
function headerLine(meta: Record<string, unknown>): string {
  const fields: Record<string, unknown> = {};
  for (const key of ["kind", "size", "mtime", "encoding", "eol", "lines", "pages"]) if (meta[key] !== undefined) fields[key] = meta[key];
  fields["sha256"] = String(meta["sha256"]).slice(0, 8);
  return renderPairs(fields, Object.keys(fields));
}

/** Maskuje treść wyniku, gdy ustawienie jest włączone. */
function masked(run: FilesRun, text: string, data: Record<string, unknown>): string {
  if (!run.settings.MASK_RESULTS) return text;
  const outcome = maskResult(text);
  if (outcome.kinds.length > 0) data["masked"] = outcome.kinds;
  return outcome.text;
}

// --- Odczyt pojedynczy i wsadowy ---
/** Wynik odczytu jednego pliku: tekst, metadane, etag, bloki i odnośnik do pliku źródłowego. */
function readSingle(run: FilesRun, arg: Record<string, unknown>, requested: string, maxChars: number): ToolResult {
  const done = readOne(run, arg, requested, maxChars - run.settings.CONTROL_RESERVE);
  const meta = { ...done.meta };
  const overflow = meta["overflow"] as string[] | undefined;
  delete meta["overflow"];
  const rows = done.header === true ? [headerLine(meta)] : done.out;
  const text = rows.join("\n");
  const data: Record<string, unknown> = { path: done.path, ...meta, first: meta["from"] ?? (meta["lines"] !== undefined && meta["lines"] !== 0 ? 1 : 0), last: meta["to"] ?? 0, bytes: meta["size"] };
  if (overflow !== undefined) data["overflow"] = overflow;
  const links: ResultLink[] = meta["kind"] === "image" || meta["kind"] === "pdf" ? [{ path: done.path, description: "source file" }] : [];
  const shown = masked(run, text, data);
  const view = linesView(done.path, shown.split("\n"), metaEntries(meta, ["kind", "size", "mtime", "encoding", "eol", "lines", "from", "to", "next_offset", "pages", "mime", "width", "height", "outline"]));
  return buildResult(run, { text: shown, control: done.control, data, view, etagLine: true, etagSource: text + "\0" + String(meta["sha256"]).slice(0, 12), links, unchangedSince: arg["unchanged_since"], blocks: done.blocks });
}

/** Odczyt wielu plików: grupy `ścieżka` + wiersze z wcięciem; budżet dzielony między pliki. */
function readBatch(run: FilesRun, arg: Record<string, unknown>, requested: string[], maxChars: number): ToolResult {
  const known = hashMap(arg["known"], "known");
  const perFile = Math.max(run.settings.READ_BATCH_MIN_CHARS, Math.floor(maxChars / requested.length)) - run.settings.CONTROL_RESERVE;
  const groups: string[] = [];
  const entries: Record<string, unknown>[] = [];
  const blocks: ReadOutcome["blocks"] = [];
  const links: ResultLink[] = [];
  let denied = 0;
  requested.forEach((original, position) => {
    run.ctx.emit({ version: 1, root: { kind: "progress", props: { value: position + 1, total: requested.length, label: "reading " + (position + 1) + "/" + requested.length + ": " + (basename(original) || original) } } });
    const entry: Record<string, unknown> = { path: original };
    groups.push(original);
    try {
      const prefix = known[original] ?? "";
      if (prefix.length >= 6) {
        const real = guarded(run, original);
        requireExists(real, original);
        const scanned = scan(run, real, original);
        if (scanned.sha256.startsWith(prefix)) {
          record(run, real, scanned, false);
          groups.push("  = " + scanned.sha256.slice(0, 8));
          entries.push({ ...entry, unchanged: true, sha256: scanned.sha256 });
          return;
        }
      }
      const done = readOne(run, arg, original, perFile, "  ");
      const meta = Object.fromEntries(Object.entries(done.meta).filter(([key]) => key !== "overflow"));
      Object.assign(entry, { path: done.path }, meta);
      groups.push(...(done.header === true ? ["  " + headerLine(meta)] : done.out), ...done.control.map((line) => "  " + line));
      blocks.push(...done.blocks);
      if (meta["kind"] === "image" || meta["kind"] === "pdf") links.push({ path: done.path, description: "source file" });
    } catch (failure) {
      const error = failure instanceof ToolError ? failure : new ToolError("tool_failed", (failure as Error).message);
      if (error.code === "protected_path") {
        denied++;
        entry["error"] = "protected_path";
        groups.push("  ERR protected_path: protected path: access refused by policy.");
      } else {
        entry["error"] = error.code;
        groups.push("  ERR " + error.code + ": " + error.message.slice(0, 300));
      }
    }
    entries.push(entry);
  });
  const text = groups.join("\n");
  const readCount = entries.filter((entry) => entry["error"] === undefined).length;
  const data: Record<string, unknown> = { files: entries, files_read: readCount, hidden_by_policy: denied };
  const shown = masked(run, text, data);
  const view = linesView(requested.length + " files", shown.split("\n"), [{ key: "files_read", value: readCount + "/" + requested.length }]);
  return buildResult(run, { text: shown, data, view, etagLine: true, links, unchangedSince: arg["unchanged_since"], blocks, isError: readCount === 0 });
}

/** Obsługa narzędzia Read: lista ścieżek, limity i wybór odczytu pojedynczego albo wsadowego. */
async function runRead(input: Record<string, unknown>, ctx: Parameters<ToolDefinition["run"]>[1]): Promise<ToolResult> {
  const run = prepare(ctx);
  choiceArgument(input, "syntax", ["outline", "symbols"]);
  const requested = input["file_path"] !== undefined && input["file_path"] !== null && input["file_path"] !== "" ? [textArgument(input, "file_path")] : [];
  for (const path of stringList(input["paths"], "paths", run.settings.MAX_BATCH)) if (!requested.includes(path)) requested.push(path);
  if (requested.length === 0) throw new ToolError("invalid_argument", "no path: give file_path or paths.", 'Example: file_path="/path/file.py".');
  if (requested.length > run.settings.MAX_BATCH) throw argumentError("one call reads at most " + run.settings.MAX_BATCH + " files (" + requested.length + " given).");
  const limit = resultLimit(run.settings);
  const defaultChars = Math.min(run.settings.READ_MAX_CHARS, limit);
  const maxChars = Math.min(integerArgument(input, "max_chars", defaultChars, run.settings.READ_MIN_CHARS, run.settings.READ_MAX_CHARS), limit);
  return requested.length === 1 ? readSingle(run, input, requested[0]!, maxChars) : readBatch(run, input, requested, maxChars);
}

// --- Definicja narzędzia ---
/** Pole schematu z opisem i wartością domyślną w zdaniu. */
function prop(type: "string" | "integer" | "boolean" | "array" | "object", text: string, fallback: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { type, description: text.replace(/\.$/, "") + ". Default: " + fallback + ".", ...extra };
}

/** Narzędzie Read: odczyt plików tekstowych, obrazów, PDF i notatników z rejestracją odczytu. */
const READ: ToolDefinition = {
  name: "Read",
  title: "Read file",
  description: "Reads a text file, image, PDF or notebook and returns the content with line numbers; the read is recorded in the session state.\n\n# Instructions\n- One selector picks the content: offset with limit, ranges, tail, around, symbol or json_path.\n- Without a selector the result has at most 2000 lines and max_chars characters; the next part is returned by offset equal to next_offset.\n- The first result line (@ etag=…) carries the etag; unchanged_since equal to the etag returns a result without content when the file did not change.\n- Protected paths are refused without revealing content.\n- syntax=symbols returns only the list of Python functions and classes with line numbers, without content.\n\nDo NOT read binary files or directories; SearchFile lists files, SearchContent searches content of many files.\n\nExample: file_path \"/path/file.py\", offset 100, limit 50.",
  inputSchema: {
    type: "object",
    properties: {
      file_path: prop("string", "Absolute path of the file to read", "none (required when paths is omitted)"),
      offset: prop("integer", "Number of the first line; 0 means 1", "1", { minimum: 0 }),
      limit: prop("integer", "Number of lines to read", "2000", { minimum: 1 }),
      pages: prop("string", "PDF pages (3, 1-5 or 2,5-7); at most 20 pages", "first 20 pages"),
      ranges: prop("array", "Line ranges [[from, to], ...]; at most 50", "none", { items: { type: "array", items: { type: "integer" } } }),
      tail: prop("integer", "Number of last lines of the file", "none", { minimum: 1 }),
      around: prop("object", "Surroundings of matches {pattern: regular expression, context: 0–100, default 3}", "none", { properties: { pattern: { type: "string" }, context: { type: "integer" } }, required: ["pattern"] }),
      paths: prop("array", "Additional files to read; together with file_path at most 20", "none", { items: { type: "string" } }),
      syntax: prop("string", "Value outline returns the file outline; symbols returns only Python functions and classes with line numbers", "none", { enum: ["outline", "symbols"] }),
      symbol: prop("string", "Python function or class to read (Class.method)", "none"),
      header_only: prop("boolean", "Returns only size, sha256, EOL, encoding and line count", "false"),
      numbers: prop("boolean", "Adds line numbers", "true"),
      max_chars: prop("integer", "Maximum number of result characters", "10000", { minimum: 200, maximum: 10000 }),
      max_columns: prop("integer", "Maximum characters per line; the rest is cut", "4000", { minimum: 20 }),
      outline_first: prop("boolean", "Returns the outline when the call has no selector, offset or limit", "false"),
      json_path: prop("string", "Path inside a JSON file (a.b[0].c)", "none"),
      json_depth: prop("integer", "JSON preview depth; 1 shows top-level keys", "none", { minimum: 0, maximum: 20 }),
      diff_since: prop("string", "Prefix of the previous read sha256 or last; the result is a diff against that read", "none"),
      known: prop("object", "Known file sha256 {path: sha256 prefix, at least 6 characters}; a matching file gives = instead of content", "none", { additionalProperties: true }),
      pdf_mode: prop("string", "PDF mode: text or image (pages as images, at most 3)", "text", { enum: ["text", "image"] }),
      encoding: prop("string", "File encoding (utf-8, cp1250, iso-8859-2, utf-16le)", "detected"),
      unchanged_since: prop("string", "Etag of the previous result; a matching etag returns no content", "none"),
    },
    additionalProperties: false,
  },
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: runRead,
};

export { READ, headerLine, prop, readOne, runRead };
