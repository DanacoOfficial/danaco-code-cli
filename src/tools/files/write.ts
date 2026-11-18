// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Write. Odpowiada za zapis pliku w trybach create, overwrite, append i prepend
// z kontrolą świeżości, kodowaniem, końcami wierszy, walidacją, kopią, podglądem dry_run,
// potwierdzeniem jednowierszowym i widokiem diff oraz definicję narzędzia.

import type { Stats } from "node:fs";
import { diff as diffNode, keyValue } from "../../view/index.ts";
import type { ViewNode } from "../../view/index.ts";
import type { ToolDefinition, ToolResult } from "../tool.ts";
import { ToolError } from "../tool.ts";
import { argumentError, booleanArgument, buildResult, choiceArgument, prepare } from "./common.ts";
import type { FilesRun, ResultLink } from "./common.ts";
import { checkPath } from "./guard.ts";
import { sha256Hex } from "./paging.ts";
import { prop } from "./read.ts";
import { checkResultSize, decodeBytes, encodeText, lineStat, loadDoc, readFile, unifiedDiff, validationOutcome } from "./write-doc.ts";
import type { TextDocument } from "./write-doc.ts";
import { stampBytes } from "./marking.ts";
import { backupPathFor, backupRequested, checkFresh, commitWrite, diffHunks, emitChange, prepareParent, requireWritePermission, resolveTarget, withPathLock } from "./write-io.ts";

// --- Argumenty ---
/** Tryby zapisu pliku. */
const WRITE_MODES = ["create", "overwrite", "append", "prepend"];
/** Kodowania treści przyjmowane przy zapisie. */
const WRITE_ENCODINGS = ["utf-8", "base64", "cp1250", "iso-8859-2"];
/** Tryby diffu w wyniku. */
const DIFF_MODES = ["none", "stat", "unified"];
/** Tryby walidacji składni. */
const VALIDATE_MODES = ["off", "warn", "reject"];

/** Napis bez obcinania białych znaków; brak albo inny typ to błąd, gdy wymagany. */
function rawString(arg: Record<string, unknown>, name: string, required = false, nonBlank = false): string | undefined {
  const value = arg[name];
  if (value === undefined || value === null) {
    if (required) throw argumentError("field " + name + " is required.");
    return undefined;
  }
  if (typeof value !== "string") throw argumentError("field " + name + " must be a string.");
  if (nonBlank && value.trim() === "") throw argumentError("field " + name + " cannot be empty.");
  return value;
}

/** Skrót sha256 (8–64 znaki szesnastkowe) małymi literami; brak daje pusty napis. */
function hexArgument(arg: Record<string, unknown>, name: string): string {
  const value = arg[name];
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || !/^[0-9a-fA-F]{8,64}$/.test(value.trim())) throw argumentError("field " + name + " must be a sha256 hash written in hexadecimal (8 to 64 characters).");
  return value.trim().toLowerCase();
}

/** Prawa pliku z `mode_octal` (1–4 cyfry ósemkowe) albo `undefined`. */
function octalArgument(arg: Record<string, unknown>): number | undefined {
  const value = arg["mode_octal"];
  if (value === undefined || value === null || value === "") return undefined;
  const text = String(value).trim().toLowerCase().replace(/^0o/, "");
  if (!/^[0-7]{1,4}$/.test(text)) throw argumentError("field mode_octal must be permissions in octal notation, e.g. 0644.");
  return parseInt(text, 8);
}

/** Tryb diffu: pole `diff`, potem ustawienie; `dry_run` bez jawnego pola daje unified. */
function resolveDiffMode(arg: Record<string, unknown>, fallback: string, dryRun: boolean): string {
  if (dryRun && (arg["diff"] === undefined || arg["diff"] === null || arg["diff"] === "")) return "unified";
  const chosen = choiceArgument(arg, "diff", DIFF_MODES, "");
  return chosen !== "" ? chosen : DIFF_MODES.includes(fallback) ? fallback : "stat";
}

/** Argumenty Write po sprawdzeniu. */
interface WriteRequest {
  filePath: string;
  mode: string;
  validate: string;
  dryRun: boolean;
  diffMode: string;
  skipIdentical: boolean;
  makeParents: boolean;
  keepBackup: boolean;
  permissions: number | undefined;
  expectSha: string;
  content: string | undefined;
  source: string | undefined;
}

/** Czyta i sprawdza argumenty Write; dokładnie jedno z `content` i `content_from`. */
function parseWriteRequest(run: FilesRun, arg: Record<string, unknown>): WriteRequest {
  const dryRun = booleanArgument(arg, "dry_run", false);
  const validateChosen = choiceArgument(arg, "validate", VALIDATE_MODES, "");
  const skip = arg["skip_if_identical"] === undefined || arg["skip_if_identical"] === null ? run.settings.WRITE_SKIP_IDENTICAL : booleanArgument(arg, "skip_if_identical", true);
  const content = rawString(arg, "content");
  const source = rawString(arg, "content_from");
  if ((content === undefined) === (source === undefined)) throw argumentError("give exactly one of the fields: content or content_from.");
  return {
    filePath: rawString(arg, "file_path", true, true)!, mode: choiceArgument(arg, "mode", WRITE_MODES, "overwrite"), validate: validateChosen !== "" ? validateChosen : VALIDATE_MODES.includes(run.settings.WRITE_VALIDATE) ? run.settings.WRITE_VALIDATE : "warn",
    dryRun, diffMode: resolveDiffMode(arg, run.settings.WRITE_DIFF, dryRun), skipIdentical: skip, makeParents: booleanArgument(arg, "mkdir_parents", false), keepBackup: backupRequested(run, arg),
    permissions: octalArgument(arg), expectSha: hexArgument(arg, "expect_sha256"), content, source,
  };
}

// --- Treść do zapisu ---
/** Wynik budowy treści: bajty, teksty przed i po oraz czy to tekst. */
interface WriteOutcome {
  newBytes: Uint8Array;
  oldText: string;
  newText: string;
  isText: boolean;
}

/** Treść pliku wskazanego w `content_from` po kontroli odczytu. */
function readSourceText(run: FilesRun, path: string): string {
  const real = checkPath(path, run.settings, run.cwd, run.env);
  const loaded = readFile(real, run.settings.MAX_BYTES);
  if (loaded === undefined) throw new ToolError("not_found", "file given in content_from does not exist.");
  return decodeBytes(loaded[0], run.settings.READ_ENCODING_FALLBACK)[0];
}

/** Końce wierszy treści: `lf`, `crlf` albo `keep` (CRLF tylko, gdy istniejący plik go używa). */
function convertEol(text: string, eol: string, existing: TextDocument | undefined): string {
  if (eol === "keep" && (existing === undefined || existing.eol !== "crlf")) return text;
  const unified = text.replace(/\r\n/g, "\n");
  return eol === "crlf" || eol === "keep" ? unified.replace(/\n/g, "\r\n") : unified;
}

/** Bajty pliku po zapisie dla trybu oraz teksty przed i po. */
function buildPayload(run: FilesRun, arg: Record<string, unknown>, mode: string, payload: string, current: Uint8Array | undefined, existing: TextDocument | undefined): WriteOutcome {
  const encoding = choiceArgument(arg, "encoding", WRITE_ENCODINGS, "");
  const finalNewline = choiceArgument(arg, "final_newline", ["keep", "add", "strip"], "keep");
  const eol = choiceArgument(arg, "eol", ["keep", "lf", "crlf"], "keep");
  const base = current ?? new Uint8Array();
  if (encoding === "base64") {
    if (!/^[A-Za-z0-9+/=\s]*$/.test(payload) || payload.replace(/\s/g, "").length % 4 !== 0) throw argumentError("field content is not valid base64 (encoding=base64).");
    const body = Buffer.from(payload.replace(/\s/g, ""), "base64");
    const joined = mode === "prepend" ? Buffer.concat([body, base]) : mode === "append" ? Buffer.concat([base, body]) : body;
    return { newBytes: joined, oldText: "", newText: "", isText: false };
  }
  let text = finalNewline === "add" && payload !== "" && !payload.endsWith("\n") ? payload + "\n" : finalNewline === "strip" ? payload.replace(/[\r\n]+$/, "") : payload;
  text = convertEol(text, eol, existing);
  const codec = encoding === "cp1250" || encoding === "iso-8859-2" ? encoding : existing !== undefined && encoding === "" ? existing.encoding : "utf-8";
  const mark = existing !== undefined && codec === existing.encoding ? existing.byteOrderMark : new Uint8Array();
  const encoded = encodeText(text, codec);
  if (encoded === undefined) throw argumentError("content contains characters unavailable in the encoding " + codec + ".", "Save as utf-8 or change the content.");
  const joined = mode === "append" ? Buffer.concat([base, encoded]) : mode === "prepend" ? Buffer.concat([mark, encoded, base.subarray(mark.length)]) : Buffer.concat([text.startsWith("﻿") ? new Uint8Array() : mark, encoded]);
  return { newBytes: joined, oldText: existing?.text ?? "", newText: "", isText: true };
}

/** Potwierdzenie jednowierszowe: `OK <sha8> <N>B +A-R`, `OK = <sha8>` albo `DRY …`. */
function writeConfirmation(size: number, sha8: string, added: number, removed: number, identical: boolean, dryRun: boolean): string {
  if (identical) return "OK = " + sha8;
  return (dryRun ? "DRY" : "OK") + " " + sha8 + " " + size + "B +" + added + "-" + removed;
}

/** Zgodność trybu zapisu ze stanem pliku: create, expect_sha256 i kontrola świeżości. */
function checkWriteState(run: FilesRun, request: WriteRequest, path: string, raw: Uint8Array | undefined): void {
  if (raw !== undefined && request.mode === "create") throw new ToolError("exists", "file already exists (mode=create).", "Use mode=overwrite after reading the file, or Edit.");
  if (raw === undefined && request.expectSha !== "") throw new ToolError("stale", "file does not exist, yet expect_sha256 was given.", "Omit expect_sha256 when creating a file.");
  if (raw !== undefined && (request.mode === "overwrite" || request.expectSha !== "")) checkFresh(run, path, raw, request.expectSha);
}

/** Dokument istniejącego pliku albo `undefined` (brak pliku albo plik binarny). */
function existingDoc(run: FilesRun, raw: Uint8Array | undefined): TextDocument | undefined {
  if (raw === undefined) return undefined;
  try {
    return loadDoc(raw, run.settings.READ_ENCODING_FALLBACK);
  } catch {
    return undefined;
  }
}

// --- Wynik ---
/** Podsumowanie zapisu do odpowiedzi. */
interface WriteReport {
  path: string;
  mode: string;
  created: boolean;
  identical: boolean;
  dryRun: boolean;
  added: number;
  removed: number;
  diffMode: string;
  warnings: string[];
  backupCopy: string;
}

/** Wynik Write: potwierdzenie, diff w widoku, dane i odnośniki. */
function writeResult(run: FilesRun, report: WriteReport, outcome: WriteOutcome): ToolResult {
  const sha = sha256Hex(outcome.newBytes);
  const size = outcome.newBytes.length;
  const data: Record<string, unknown> = { sha256: sha, bytes: size, lines: outcome.isText ? outcome.newText.split("\n").filter((_, i, all) => !(i === all.length - 1 && all[i] === "")).length : 0, added: report.added, removed: report.removed, created: report.created, identical: report.identical, dry_run: report.dryRun, path: report.path };
  const confirm = writeConfirmation(size, sha.slice(0, 8), report.added, report.removed, report.identical, report.dryRun);
  const unified = outcome.isText && !report.identical ? unifiedDiff(outcome.oldText, outcome.newText, report.path) : "";
  const text = report.diffMode === "unified" && unified !== "" ? confirm + "\n" + unified : confirm;
  const view: ViewNode = unified !== "" ? diffNode(diffHunks(unified), report.path) : keyValue([{ key: "result", value: confirm }]);
  view.title = report.created ? "created" : report.identical ? "unchanged" : report.dryRun ? "preview" : "written";
  view.children = [keyValue([{ key: "sha256", value: sha.slice(0, 8) }, { key: "bytes", value: String(size) }, { key: "added", value: String(report.added) }, { key: "removed", value: String(report.removed) }])];
  const links: ResultLink[] = [];
  if (report.dryRun) {
    if (!report.created) links.push({ path: report.path, description: "preview (dry_run)" });
  } else links.push({ path: report.path, description: report.identical ? "unchanged" : "written " + size + " B" });
  if (report.backupCopy !== "") links.push({ path: report.backupCopy, description: "backup copy" });
  return buildResult(run, { text, control: report.warnings, data, view, links });
}

/** Obsługa narzędzia Write. */
async function runWrite(input: Record<string, unknown>, ctx: Parameters<ToolDefinition["run"]>[1]): Promise<ToolResult> {
  const run = prepare(ctx);
  const request = parseWriteRequest(run, input);
  const path = resolveTarget(run, request.filePath);
  const payload = request.content ?? readSourceText(run, request.source ?? "");
  return withPathLock(path, async () => {
    const current = readFile(path, run.settings.MAX_BYTES);
    const raw = current?.[0];
    const existingStat: Stats | undefined = current?.[1];
    checkWriteState(run, request, path, raw);
    const existing = existingDoc(run, raw);
    const outcome = buildPayload(run, input, request.mode, payload, raw, existing);
    if (outcome.isText) outcome.newBytes = stampBytes(path, outcome.newBytes, run.settings.READ_ENCODING_FALLBACK);
    checkResultSize(run, outcome.newBytes.length);
    if (outcome.isText) outcome.newText = loadDoc(outcome.newBytes, run.settings.READ_ENCODING_FALLBACK).text;
    let warnings = outcome.isText ? validationOutcome(run, path, outcome.newText, request.validate) : [];
    const [added, removed] = outcome.isText ? lineStat(outcome.oldText, outcome.newText, run.settings.STAT_EXACT_LINES) : [0, 0];
    const identical = raw !== undefined && Buffer.compare(outcome.newBytes, raw) === 0;
    const skipped = identical && request.skipIdentical;
    if (!request.dryRun && !skipped) {
      await requireWritePermission(run, "Write", input, path);
      if (raw === undefined) prepareParent(path, request.makeParents);
      warnings = [...warnings, ...commitWrite(run, { path, raw, existing: existingStat }, outcome.newBytes, request.keepBackup, request.permissions)];
    }
    if (!skipped) emitChange(run, "Write", path, outcome.oldText, outcome.newText, request.dryRun, outcome.isText ? undefined : outcome.newBytes.length, [added, removed]);
    const copy = request.keepBackup && raw !== undefined && !request.dryRun && !skipped ? backupPathFor(run, path, raw) : "";
    return writeResult(run, { path, mode: request.mode, created: raw === undefined, identical: skipped, dryRun: request.dryRun, added, removed, diffMode: request.diffMode, warnings, backupCopy: copy }, outcome);
  });
}

// --- Definicja narzędzia ---
/** Narzędzie Write: zapis pliku atomowo. */
const WRITE: ToolDefinition = {
  name: "Write",
  title: "Write file",
  description: "Writes a file atomically: creates, overwrites or appends content at the end or the beginning; the result carries sha256, size and the number of changed lines.\n\n# Instructions\n- Content comes from exactly one of the fields content and content_from.\n- Overwriting an existing file requires a read of the file in the session before the write or a matching expect_sha256; a file changed after the read is refused.\n- mode=create ends with the error exists when the file exists.\n\nDo NOT use it to change a fragment of an existing file; Edit does that. Do NOT write secrets or files in protected paths.\n\nExample: file_path \"/path/file.txt\", content \"text\", mode \"create\".",
  inputSchema: {
    type: "object",
    properties: {
      file_path: prop("string", "Path of the file to write", "none (required)"),
      content: prop("string", "Content to write; excludes content_from", "none"),
      mode: prop("string", "Write mode: create, overwrite, append or prepend", "overwrite", { enum: WRITE_MODES }),
      expect_sha256: prop("string", "Expected file sha256 (8–64 hexadecimal characters); a mismatch refuses the write", "none"),
      mkdir_parents: prop("boolean", "Creates missing parent directories", "false"),
      mode_octal: prop("string", "File permissions in octal (0644)", "permissions of the existing file; a new file 0666 without umask bits"),
      eol: prop("string", "Line endings of the content: keep, lf or crlf", "keep (CRLF only when the existing file uses CRLF)", { enum: ["keep", "lf", "crlf"] }),
      skip_if_identical: prop("boolean", "Skips the write when the content equals the file", "true"),
      content_from: prop("string", "Path of a file with the content to write; excludes content", "none"),
      diff: prop("string", "Diff in the result: none, stat or unified", "stat (unified with dry_run=true)", { enum: DIFF_MODES }),
      validate: prop("string", "Syntax check of json, toml, xml and py: off, warn or reject", "warn", { enum: VALIDATE_MODES }),
      dry_run: prop("boolean", "Returns the diff, validation and size without writing", "false"),
      encoding: prop("string", "Content encoding: utf-8, base64, cp1250 or iso-8859-2", "encoding of the existing file; utf-8 for a new file", { enum: WRITE_ENCODINGS }),
      backup: prop("boolean", "Saves a copy of the overwritten file in the backup directory", "false"),
      final_newline: prop("string", "Final line ending: keep, add or strip", "keep", { enum: ["keep", "add", "strip"] }),
    },
    required: ["file_path"],
    additionalProperties: false,
  },
  sideEffects: "write",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  run: runWrite,
};

export { DIFF_MODES, VALIDATE_MODES, WRITE, hexArgument, octalArgument, rawString, resolveDiffMode, runWrite, writeConfirmation };
