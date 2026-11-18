// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Edit. Odpowiada za zamianę fragmentu, zastąpienie zakresu wierszy i wstawienie
// tekstu (także wsadowo i transakcyjnie), kontrolę świeżości i odczytanych zakresów, cofanie
// zmian przez undo, podgląd dry_run z diffem oraz definicję narzędzia.

import { statSync, unlinkSync } from "node:fs";
import { diff as diffNode, keyValue } from "../../view/index.ts";
import type { ViewNode } from "../../view/index.ts";
import type { ToolDefinition, ToolResult } from "../tool.ts";
import { ToolError } from "../tool.ts";
import { argumentError, booleanArgument, buildResult, choiceArgument, clip, optionalInteger, prepare } from "./common.ts";
import type { FilesRun, ResultLink } from "./common.ts";
import { computeEdits, operation, anchorLine, EditProblem } from "./edit-plan.ts";
import type { AppliedEdits, EditOperation, PlanLimits } from "./edit-plan.ts";
import { textLines } from "./diff.ts";
import { sha256Hex } from "./paging.ts";
import { prop } from "./read.ts";
import { checkResultSize, contextView, encodeDocument, lineStat, loadDoc, readFile, unifiedDiff, validationOutcome } from "./write-doc.ts";
import { stampBytes } from "./marking.ts";
import { atomicWrite, backupPathFor, backupRequested, checkFresh, commitWrite, diffHunks, emitChange, prepareParent, register, requireWritePermission, resolveTarget, withPathLock } from "./write-io.ts";
import { undoLoad, undoSave } from "./write-undo.ts";
import { DIFF_MODES, VALIDATE_MODES, hexArgument, rawString, resolveDiffMode } from "./write.ts";

// --- Argumenty ---
/** Tryby dopasowania białych znaków. */
const WHITESPACE_MODES = ["exact", "trailing", "indent", "normalize"];
/** Pola dopuszczone w elemencie listy `edits`. */
const ITEM_FIELDS = ["old_string", "new_string", "replace_all", "expected_count", "occurrence", "regex", "on_missing", "whitespace", "whole_word"];
/** Pola trybu pojedynczej zmiany, wykluczające się z listą `edits`. */
const SINGLE_MODE_FIELDS = ["old_string", "new_string", "replace_all", "expected_count", "occurrence", "regex", "line_range", "insert_after", "insert_before", "at_line", "in_lines"];

/** Opcje edycji wspólne dla wszystkich zmian. */
interface EditOptions {
  expectSha: string;
  dryRun: boolean;
  diffMode: string;
  contextLines: number;
  validate: string;
}

/** Limity planowania z ustawień. */
function limitsOf(run: FilesRun): PlanLimits {
  return { maxMatches: run.settings.EDIT_MAX_MATCHES, listLines: run.settings.LIST_LINES_MAX, closestMinRatio: run.settings.CLOSEST_MIN_RATIO, closestScanLines: run.settings.CLOSEST_SCAN_LINES };
}

/** Para liczb całkowitych `[od, do]` z od ≤ do albo `undefined`. */
function intPair(arg: Record<string, unknown>, name: string): [number, number] | undefined {
  const value = arg[name];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length !== 2 || !value.every((v) => Number.isInteger(v)) || (value[0] as number) < 0 || (value[1] as number) < (value[0] as number))
    throw argumentError("field " + name + " must be a pair of integers [from, to] with from <= to.");
  return [value[0] as number, value[1] as number];
}

/** Opcje edycji z pól wywołania i ustawień. */
function editOptions(run: FilesRun, arg: Record<string, unknown>): EditOptions {
  const dryRun = booleanArgument(arg, "dry_run", false);
  const context = optionalInteger(arg, "context_lines", 0, 50);
  const validate = choiceArgument(arg, "validate", VALIDATE_MODES, "");
  return { expectSha: hexArgument(arg, "expect_sha256"), dryRun, diffMode: resolveDiffMode(arg, run.settings.EDIT_DIFF, dryRun), contextLines: context ?? run.settings.EDIT_CONTEXT_LINES, validate: validate !== "" ? validate : VALIDATE_MODES.includes(run.settings.EDIT_VALIDATE) ? run.settings.EDIT_VALIDATE : "warn" };
}

/** Zmiana old→new z pól wejścia albo elementu `edits`; `base` niesie wartości domyślne. */
function replaceOp(run: FilesRun, source: Record<string, unknown>, base: EditOperation): EditOperation {
  const old = rawString(source, "old_string", true)!;
  const next = rawString(source, "new_string", true)!;
  const regex = booleanArgument(source, "regex", false);
  const whitespace = choiceArgument(source, "whitespace", WHITESPACE_MODES, base.whitespace);
  const replaceAll = booleanArgument(source, "replace_all", false);
  const occurrence = optionalInteger(source, "occurrence", 1, run.settings.EDIT_MAX_MATCHES);
  if (occurrence !== undefined && replaceAll) throw argumentError("field occurrence excludes replace_all.");
  if (regex && source["whitespace"] !== undefined && source["whitespace"] !== null) throw argumentError("field regex excludes whitespace.");
  if (old === next && !regex) throw argumentError("fields old_string and new_string are identical.");
  return operation({ kind: "replace", old, new: next, replaceAll, expected: optionalInteger(source, "expected_count", 1, run.settings.EDIT_MAX_MATCHES), occurrence, regex, whitespace: regex ? "exact" : whitespace, wholeWord: booleanArgument(source, "whole_word", base.wholeWord), onMissing: choiceArgument(source, "on_missing", ["error", "skip"], base.onMissing) });
}

/** Pojedyncza zmiana: dokładnie jeden sposób (old_string, line_range, insert). */
function singleOp(run: FilesRun, arg: Record<string, unknown>, base: EditOperation): EditOperation {
  const old = rawString(arg, "old_string");
  const next = rawString(arg, "new_string");
  const lineRange = intPair(arg, "line_range");
  const after = rawString(arg, "insert_after", false, true);
  const before = rawString(arg, "insert_before", false, true);
  const atLine = optionalInteger(arg, "at_line", 1, 1e9);
  const insertMode = after !== undefined || before !== undefined || (atLine !== undefined && old === undefined && lineRange === undefined);
  if ([old !== undefined, lineRange !== undefined, insertMode].filter(Boolean).length !== 1) throw argumentError("give exactly one way of changing: old_string, line_range, insert_after/insert_before/at_line, edits or undo.");
  if (next === undefined) throw argumentError("field new_string is required (an empty string removes the fragment).");
  if (after !== undefined && before !== undefined) throw argumentError("fields insert_after and insert_before exclude each other.");
  if (lineRange !== undefined) return operation({ kind: "lines", new: next, lineRange, onMissing: base.onMissing });
  if (insertMode) return operation({ kind: "insert", new: next, anchor: after ?? before ?? "", after: before === undefined, atLine, occurrence: optionalInteger(arg, "occurrence", 1, run.settings.EDIT_MAX_MATCHES), onMissing: base.onMissing });
  return { ...replaceOp(run, arg, base), inLines: intPair(arg, "in_lines") };
}

/** Zmiany wsadowe z pola `edits`; każda to zmiana old→new. */
function batchOps(run: FilesRun, edits: unknown, base: EditOperation): EditOperation[] {
  if (!run.settings.EDIT_BATCH) throw new ToolError("disabled", "field edits is disabled (DANACO_TOOLS_FILES_EDIT_BATCH=0).", "Make the changes in separate calls.");
  if (!Array.isArray(edits) || edits.length < 1 || edits.length > run.settings.EDIT_MAX_EDITS) throw argumentError("field edits must be a list of 1 to " + run.settings.EDIT_MAX_EDITS + " changes.");
  return edits.map((item, index) => {
    if (typeof item !== "object" || item === null || Array.isArray(item) || Object.keys(item).some((key) => !ITEM_FIELDS.includes(key)))
      throw argumentError("element edits[" + (index + 1) + "] must be an object with the fields: " + ITEM_FIELDS.join(", ") + ".");
    try {
      return replaceOp(run, item as Record<string, unknown>, base);
    } catch (failure) {
      if (failure instanceof ToolError && failure.code === "invalid_argument") throw argumentError("edits[" + (index + 1) + "]: " + failure.message);
      throw failure;
    }
  });
}

/** `[zmiany, czy wsad, semantyka serii]` z pól wejścia. */
function buildOps(run: FilesRun, arg: Record<string, unknown>): [EditOperation[], boolean, string] {
  const chosen = choiceArgument(arg, "whitespace", WHITESPACE_MODES, "");
  const whitespace = chosen !== "" ? chosen : WHITESPACE_MODES.includes(run.settings.EDIT_WHITESPACE) ? run.settings.EDIT_WHITESPACE : "exact";
  const base = operation({ whitespace, onMissing: choiceArgument(arg, "on_missing", ["error", "skip"], "error"), wholeWord: booleanArgument(arg, "whole_word", false) });
  const apply = choiceArgument(arg, "apply", ["sequential", "independent"], "sequential");
  if (arg["edits"] === undefined || arg["edits"] === null) return [[singleOp(run, arg, base)], false, apply];
  const conflicting = SINGLE_MODE_FIELDS.filter((name) => arg[name] !== undefined && arg[name] !== null);
  if (conflicting.length > 0) throw argumentError("field edits excludes the fields: " + conflicting.join(", ") + ".");
  return [batchOps(run, arg["edits"], base), true, apply];
}

/** Normalizuje CRLF do LF w polach zmiany pliku CRLF (poza regex). */
function normalizeLineEndings(op: EditOperation): EditOperation {
  return op.regex ? op : { ...op, old: op.old.replace(/\r\n/g, "\n"), new: op.new.replace(/\r\n/g, "\n"), anchor: op.anchor.replace(/\r\n/g, "\n") };
}

// --- Odczyt częściowy ---
/** Czy wiersze first…last mieszczą się w sumie odczytanych zakresów. */
function covered(ranges: number[][] | null | undefined, first: number, last: number): boolean {
  let position = first;
  for (const [start, end] of [...(ranges ?? [])].sort((a, b) => a[0]! - b[0]!)) if (start! <= position && position <= end!) position = end! + 1;
  return position > last;
}

/** Operacje po numerach wierszy wymagają odczytanych zakresów (odczyt częściowy). */
function requireReadLines(run: FilesRun, ranges: number[][] | null, text: string, ops: EditOperation[]): void {
  const lines = textLines(text);
  for (const op of ops) {
    let first: number;
    let last: number;
    if (op.kind === "lines") [first, last] = op.lineRange ?? [0, 0];
    else if (op.kind === "insert") {
      if (op.anchor !== "") {
        try {
          first = last = anchorLine(text, lines, op, limitsOf(run)) + 1;
        } catch (failure) {
          if (failure instanceof EditProblem) continue;
          throw failure;
        }
      } else if (op.atLine !== undefined) first = last = Math.min(op.atLine, lines.length);
      else continue;
    } else continue;
    if (!covered(ranges, first, last)) throw new ToolError("stale", "lines " + first + "–" + last + " were not read in this session (partial read).", "Read those lines with Read or use old_string.");
  }
}

// --- Wynik ---
/** Podsumowanie edycji. */
interface EditReport {
  path: string;
  oldText: string;
  newText: string;
  newBytes: Uint8Array;
  computed: AppliedEdits;
  options: EditOptions;
  undoId: string;
  warnings: string[];
  backupSource: Uint8Array | undefined;
}

/** Liczebnik zamian. */
function plural(count: number): string {
  return count + (count === 1 ? " replacement" : " replacements");
}

/** Wynik Edit: potwierdzenie `OK Nx <sha8> +A-R undo=<id>`, diff, kontekst i odnośniki. */
function editResult(run: FilesRun, report: EditReport): ToolResult {
  const { oldText, newText, options, path } = report;
  const changed = newText !== oldText;
  const [added, removed] = lineStat(oldText, newText, run.settings.STAT_EXACT_LINES);
  const sha = sha256Hex(report.newBytes);
  if (changed) emitChange(run, "Edit", path, oldText, loadDoc(report.newBytes, run.settings.READ_ENCODING_FALLBACK).text, options.dryRun);
  const replacements = report.computed.counts.reduce((sum, count) => sum + count, 0);
  const confirm = (options.dryRun ? "DRY" : "OK") + " " + replacements + "x " + sha.slice(0, 8) + " +" + added + "-" + removed + (report.undoId !== "" ? " undo=" + report.undoId : "");
  const parts = [confirm];
  const unified = changed ? unifiedDiff(oldText, newText, path) : "";
  if (options.diffMode === "unified" && changed) parts.push(unified);
  if (options.contextLines > 0 && changed) parts.push(contextView(oldText, newText, options.contextLines, run.settings.CONTEXT_VIEW_MAX_ROWS));
  const data: Record<string, unknown> = { sha256: sha, bytes: report.newBytes.length, lines: textLines(newText).length, added, removed, replacements, skipped: report.computed.skipped.map((n) => n + 1), undo_id: report.undoId, dry_run: options.dryRun, identical: !changed, path, digest: plural(replacements) };
  const view: ViewNode = changed ? diffNode(diffHunks(unified), path) : keyValue([{ key: "result", value: confirm }]);
  view.title = options.dryRun ? "preview" : "edited";
  view.children = [keyValue([{ key: "replacements", value: String(replacements) }, { key: "added", value: String(added) }, { key: "removed", value: String(removed) }, { key: "undo_id", value: report.undoId }])];
  const links: ResultLink[] = [];
  const exists = ((): boolean => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  })();
  if (options.dryRun) {
    if (exists) links.push({ path, description: "preview (dry_run)" });
  } else if (changed && exists) {
    links.push({ path, description: "changed: +" + added + "/−" + removed + " lines" });
    const backup = backupPathFor(run, path, report.backupSource);
    if (backup !== "") links.push({ path: backup, description: "backup copy" });
  }
  return buildResult(run, { text: parts.join("\n"), control: report.warnings, data, view, links });
}

// --- Przebiegi ---
/** Edycja nieistniejącego pliku z pustym `old_string` tworzy plik. */
async function createFromEdit(run: FilesRun, input: Record<string, unknown>, path: string, ops: EditOperation[], batch: boolean, options: EditOptions): Promise<ToolResult> {
  const op = ops[0]!;
  if (batch || op.kind !== "replace" || op.old !== "" || op.regex) throw new ToolError("not_found", "file does not exist.", "Create a new file with Write or an edit with an empty old_string.");
  const data = stampBytes(path, Buffer.from(op.new, "utf-8"), run.settings.READ_ENCODING_FALLBACK);
  checkResultSize(run, data.length);
  let warnings = validationOutcome(run, path, op.new, options.validate);
  let undoId = "";
  if (!options.dryRun) {
    await requireWritePermission(run, "Edit", input, path);
    prepareParent(path, false);
    undoId = undoSave(run, path, undefined, data);
    warnings = [...warnings, ...commitWrite(run, { path, raw: undefined, existing: undefined }, data, false)];
  }
  return editResult(run, { path, oldText: "", newText: op.new, newBytes: data, computed: { text: op.new, counts: [1], skipped: [] }, options, undoId, warnings, backupSource: undefined });
}

/** Cofa edycję z migawki undo; plik utworzony przez edycję jest usuwany. */
async function undoEdit(run: FilesRun, input: Record<string, unknown>, path: string, undoId: string): Promise<ToolResult> {
  const [meta, before] = undoLoad(run, undoId);
  if (meta.path !== path) throw new ToolError("invalid_argument", "the snapshot concerns a different file than file_path.");
  return withPathLock(path, async () => {
    const loaded = readFile(path, run.settings.MAX_BYTES);
    if (loaded === undefined || sha256Hex(loaded[0]) !== meta.after_sha) throw new ToolError("stale", "file was changed after the edit; undo refused.", "Read the file and fix it manually.");
    await requireWritePermission(run, "Edit", input, path);
    let sha8 = "-";
    if (before === undefined) unlinkSync(path);
    else {
      const [written] = atomicWrite(path, before, loaded[1]);
      register(run, path, before, written);
      sha8 = sha256Hex(before).slice(0, 8);
    }
    emitChange(run, "Edit", path, Buffer.from(loaded[0]).toString("utf-8"), before !== undefined ? Buffer.from(before).toString("utf-8") : "", false);
    const text = "OK undo " + sha8;
    const links: ResultLink[] = before !== undefined ? [{ path, description: "restored (undo " + undoId + ")" }] : [];
    return buildResult(run, { text, data: { undone: true, sha256: before !== undefined ? sha256Hex(before) : "", path }, view: keyValue([{ key: "result", value: text }]), links });
  });
}

/** Obsługa narzędzia Edit. */
async function runEdit(input: Record<string, unknown>, ctx: Parameters<ToolDefinition["run"]>[1]): Promise<ToolResult> {
  const run = prepare(ctx);
  const filePath = rawString(input, "file_path", true, true)!;
  const options = editOptions(run, input);
  const path = resolveTarget(run, filePath);
  if (input["undo"] !== undefined && input["undo"] !== null) return undoEdit(run, input, path, String(input["undo"]));
  const [rawOps, batch, apply] = buildOps(run, input);
  return withPathLock(path, async () => {
    const loaded = readFile(path, run.settings.MAX_BYTES);
    if (loaded === undefined) return createFromEdit(run, input, path, rawOps, batch, options);
    const [raw, existingStat] = loaded;
    const doc = loadDoc(raw, run.settings.READ_ENCODING_FALLBACK);
    const entry = checkFresh(run, path, raw, options.expectSha);
    const ops = doc.eol === "crlf" ? rawOps.map(normalizeLineEndings) : rawOps;
    if (entry !== undefined && entry.partial) requireReadLines(run, entry.ranges, doc.text, ops);
    const computed = computeEdits(doc.text, ops, apply, batch, limitsOf(run), run.settings.MESSAGE_MAX, run.settings.HINT_MAX);
    const changed = computed.text !== doc.text;
    let warnings = changed ? validationOutcome(run, path, computed.text, options.validate) : [];
    const newBytes = changed ? stampBytes(path, encodeDocument(doc, computed.text), run.settings.READ_ENCODING_FALLBACK) : raw;
    checkResultSize(run, newBytes.length);
    let undoId = "";
    if (changed && !options.dryRun) {
      await requireWritePermission(run, "Edit", input, path);
      undoId = undoSave(run, path, raw, newBytes);
      warnings = [...warnings, ...commitWrite(run, { path, raw, existing: existingStat }, newBytes, backupRequested(run, input))];
    }
    const kept = changed && !options.dryRun && backupRequested(run, input) ? raw : undefined;
    return editResult(run, { path, oldText: doc.text, newText: computed.text, newBytes, computed, options, undoId, warnings: warnings.map((w) => clip(w, run.settings.MESSAGE_MAX)), backupSource: kept });
  });
}

// --- Definicja narzędzia ---
/** Element listy `edits`. */
const EDIT_ITEM = { type: "object" as const, additionalProperties: false, required: ["old_string", "new_string"], properties: { old_string: { type: "string" as const }, new_string: { type: "string" as const }, replace_all: { type: "boolean" as const }, expected_count: { type: "integer" as const }, occurrence: { type: "integer" as const }, regex: { type: "boolean" as const }, on_missing: { type: "string" as const, enum: ["error", "skip"] }, whitespace: { type: "string" as const, enum: WHITESPACE_MODES }, whole_word: { type: "boolean" as const } } };

/** Narzędzie Edit: edycja fragmentu, zakresu wierszy albo wstawienie tekstu. */
const EDIT: ToolDefinition = {
  name: "Edit",
  title: "Edit file",
  description: "Edits a file: replaces a fragment, replaces a line range or inserts text; atomic write; the result carries sha256, the number of replacements and the undo identifier.\n\n# Instructions\n- The way of changing is exactly one of: old_string with new_string, line_range, insert_after or insert_before (with at_line), edits, undo.\n- old_string must match unambiguously; with many matches replace_all, occurrence, in_lines and expected_count apply.\n- edits runs a series of changes transactionally: all or nothing; the error points at the change that does not match.\n- Editing requires a read of the file in the session before the change or a matching expect_sha256; no match returns an error with the closest fragment of the file.\n\nDo NOT use it to write a whole file; Write does that. Do NOT edit files in protected paths or repeat a refused change without a fix.\n\nExample: file_path \"/path/file.py\", old_string \"a = 1\", new_string \"a = 2\".",
  inputSchema: {
    type: "object",
    properties: {
      file_path: prop("string", "Path of the file to edit", "none (required)"),
      old_string: prop("string", "Fragment to replace; an empty string in a missing file creates the file", "none"),
      new_string: prop("string", "Replacement text; an empty string removes the fragment", "none"),
      replace_all: prop("boolean", "Replaces all matches of old_string; excludes occurrence", "false"),
      dry_run: prop("boolean", "Returns the diff without writing", "false"),
      expect_sha256: prop("string", "Expected file sha256 (8–64 hexadecimal characters); a mismatch refuses the change", "none"),
      occurrence: prop("integer", "Number of the match to replace; excludes replace_all", "none", { minimum: 1 }),
      regex: prop("boolean", "Treats old_string as a regular expression and new_string may contain groups; excludes whitespace", "false"),
      expected_count: prop("integer", "Required number of matches; another number refuses the change", "none", { minimum: 1 }),
      diff: prop("string", "Diff in the result: none, stat or unified", "stat (unified with dry_run=true)", { enum: DIFF_MODES }),
      context_lines: prop("integer", "Context lines around the change in the result, 0–50", "0", { minimum: 0 }),
      line_range: prop("array", "Line range [from, to] replaced by new_string", "none", { items: { type: "integer", minimum: 1 } }),
      insert_after: prop("string", "Anchor line after which new_string is inserted", "none"),
      insert_before: prop("string", "Anchor line before which new_string is inserted", "none"),
      at_line: prop("integer", "Line number: insertion position or anchor narrowing", "none", { minimum: 1 }),
      in_lines: prop("array", "Line range [from, to] searched for old_string", "whole file", { items: { type: "integer", minimum: 1 } }),
      whitespace: prop("string", "Whitespace tolerance: exact, trailing, indent or normalize", "exact", { enum: WHITESPACE_MODES }),
      undo: prop("string", "Undo identifier from an edit result; restores the previous content", "none"),
      on_missing: prop("string", "Behaviour on no match: error or skip", "error", { enum: ["error", "skip"] }),
      validate: prop("string", "Syntax check of json, toml, xml and py: off, warn or reject", "warn", { enum: VALIDATE_MODES }),
      apply: prop("string", "Semantics of edits: sequential (one after another) or independent (on the input text)", "sequential", { enum: ["sequential", "independent"] }),
      whole_word: prop("boolean", "Matches whole words only", "false"),
      backup: prop("boolean", "Saves a copy of the file before the change in the backup directory", "false"),
      edits: prop("array", "Changes applied transactionally (all or none); excludes single-change fields", "none", { items: EDIT_ITEM }),
    },
    required: ["file_path"],
    additionalProperties: false,
  },
  sideEffects: "write",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  run: runEdit,
};

export { EDIT, WHITESPACE_MODES, covered, runEdit };
