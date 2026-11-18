// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dokumentu tekstowego narzędzi zapisu. Odpowiada za dekodowanie pliku z BOM i kodowaniem,
// styl końców wierszy, odczyt pliku z limitem rozmiaru, walidację składni (JSON, TOML, XML,
// Python), statystykę zmienionych wierszy, diff unified i widok kontekstu zmian.

import type { EnvSource } from "../../config/index.ts";
import { readFileSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, extname } from "node:path";
import { ToolError } from "../tool.ts";
import { clip } from "./common.ts";
import type { FilesRun } from "./common.ts";
import { opcodes, textLines, unifiedDiff as unifiedDiffLines } from "./diff.ts";
import { CODEC_ALIASES, decoderFor } from "./ops.ts";
import { runProgram } from "./programs.ts";

// --- Dokument tekstowy ---
/** Plik tekstowy: surowe bajty, tekst roboczy (CRLF → LF), kodowanie, BOM i styl końców wierszy. */
interface TextDocument {
  raw: Uint8Array;
  text: string;
  encoding: string;
  byteOrderMark: Uint8Array;
  eol: string;
}

/** Znaczniki BOM obsługiwane przy zapisie: bajty i nazwa kodowania. */
const BYTE_ORDER_MARKS: [number[], string][] = [
  [[0xff, 0xfe, 0x00, 0x00], "utf-32le"], [[0x00, 0x00, 0xfe, 0xff], "utf-32be"], [[0xff, 0xfe], "utf-16le"], [[0xfe, 0xff], "utf-16be"], [[0xef, 0xbb, 0xbf], "utf-8"],
];

/** Styl końców wierszy tekstu: `lf`, `crlf`, `mixed` albo `none`. */
function detectEol(text: string): string {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const cr = (text.match(/\r/g) ?? []).length - crlf;
  if (crlf === 0 && lf === 0 && cr === 0) return "none";
  if (crlf > 0 && lf === 0 && cr === 0) return "crlf";
  if (lf > 0 && crlf === 0 && cr === 0) return "lf";
  return "mixed";
}

/** `[BOM, kodowanie, treść bez BOM]`; bez BOM kodowanie utf-8. */
function splitByteOrderMark(raw: Uint8Array): [Uint8Array, string, Uint8Array] {
  for (const [mark, name] of BYTE_ORDER_MARKS) if (mark.every((byte, index) => raw[index] === byte)) return [Uint8Array.from(mark), name, raw.subarray(mark.length)];
  return [new Uint8Array(), "utf-8", raw];
}

/** Odrzuca plik binarny (bajt zerowy albo nadmiar znaków sterujących w pierwszych 8 KiB). */
function rejectBinary(body: Uint8Array): void {
  const head = body.subarray(0, 8192);
  let controls = 0;
  for (const byte of head) if (byte < 9 || (byte > 13 && byte < 32)) controls++;
  if (head.includes(0) || (head.length > 0 && controls / head.length > 0.1))
    throw new ToolError("binary", "file is binary; the tool edits text files only.", "Use Write with encoding=base64 to write bytes.");
}

/** Koduje tekst w podanym kodowaniu; znak poza kodowaniem to `undefined`. */
function encodeText(text: string, encoding: string): Uint8Array | undefined {
  const alias = CODEC_ALIASES[encoding.toLowerCase().replace(/_/g, "-")] ?? encoding;
  if (alias === "utf-8") return Buffer.from(text, "utf-8");
  if (alias === "utf-16le") return Buffer.from(text, "utf16le");
  if (alias === "utf-16be") {
    const little = Buffer.from(text, "utf16le");
    for (let index = 0; index + 1 < little.length; index += 2) {
      const first = little[index]!;
      little[index] = little[index + 1]!;
      little[index + 1] = first;
    }
    return little;
  }
  if (alias === "latin1" || alias === "ascii") {
    const limit = alias === "ascii" ? 0x7f : 0xff;
    const out = Buffer.alloc(text.length);
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code > limit) return undefined;
      out[index] = code;
    }
    return out;
  }
  return encodeSingleByte(text, alias);
}

/** Tabele kodowań jednobajtowych budowane z dekodera (odwzorowanie znak → bajt). */
const SINGLE_BYTE_TABLES = new Map<string, Map<string, number>>();

/** Koduje tekst w kodowaniu jednobajtowym (cp1250, iso-8859-2, cp1252) tabelą z dekodera. */
function encodeSingleByte(text: string, alias: string): Uint8Array | undefined {
  let table = SINGLE_BYTE_TABLES.get(alias);
  if (table === undefined) {
    table = new Map();
    const decoder = decoderFor(alias, false);
    for (let byte = 0; byte < 256; byte++) {
      const char = decoder.decode(Uint8Array.of(byte));
      if (char !== "\ufffd" && !table.has(char)) table.set(char, byte);
    }
    SINGLE_BYTE_TABLES.set(alias, table);
  }
  const out = Buffer.alloc([...text].length);
  let position = 0;
  for (const char of text) {
    const byte = table.get(char);
    if (byte === undefined) return undefined;
    out[position++] = byte;
  }
  return out;
}

/** Bajty pliku dla tekstu roboczego: EOL, kodowanie i BOM jak w dokumencie wejściowym. */
function encodeDocument(doc: TextDocument, work: string): Uint8Array {
  const body = doc.eol === "crlf" ? work.replace(/\n/g, "\r\n") : work;
  const encoded = encodeText(body, doc.encoding);
  if (encoded === undefined) throw new ToolError("invalid_argument", "content contains characters unavailable in the file encoding " + doc.encoding + ".", "Change the content or save the file as utf-8 with Write encoding=utf-8.");
  return Buffer.concat([doc.byteOrderMark, encoded]);
}

/** `[tekst, kodowanie, BOM]` z bajtów; plik binarny albo nieznany tekst to błąd `binary`. */
function decodeBytes(raw: Uint8Array, fallback: readonly string[]): [string, string, Uint8Array] {
  const [mark, encoding, body] = splitByteOrderMark(raw);
  if (encoding === "utf-8") rejectBinary(body);
  const candidates = mark.length > 0 ? [encoding] : ["utf-8", ...fallback.filter((name) => name !== "utf-8")];
  for (const candidate of candidates) {
    try {
      return [decoderFor(candidate, true).decode(body), candidate, mark];
    } catch {
      continue;
    }
  }
  throw new ToolError("binary", "file is not valid text in a known encoding (utf-8, cp1250, iso-8859-2).", "Use Write with encoding=base64 to write bytes.");
}

/** Dokument z bajtów: tekst roboczy ma CRLF sprowadzone do LF. */
function loadDoc(raw: Uint8Array, fallback: readonly string[]): TextDocument {
  const [text, encoding, mark] = decodeBytes(raw, fallback);
  const eol = detectEol(text);
  return { raw, text: eol === "crlf" ? text.replace(/\r\n/g, "\n") : text, encoding, byteOrderMark: mark, eol };
}

// --- Odczyt pliku do zapisu ---
/**
 * Przekształca błąd systemu odczytu na błąd narzędzia (`permission`, `not_found`,
 * `invalid_argument`).
 */
function readError(error: NodeJS.ErrnoException): never {
  if (error.code === "EACCES" || error.code === "EPERM") throw new ToolError("permission", "no read permission for the file.");
  if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new ToolError("not_found", "file does not exist.");
  throw new ToolError("invalid_argument", "cannot read the file: " + (error.code ?? error.message) + ".");
}

/** Bajty i stat istniejącego pliku zwykłego; `undefined`, gdy pliku nie ma. */
function readFile(path: string, maxBytes: number): [Uint8Array, Stats] | undefined {
  let info: Stats;
  try {
    info = statSync(path);
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return readError(failure as NodeJS.ErrnoException);
  }
  if (info.isDirectory()) throw new ToolError("invalid_argument", "path points at a directory, not a file.");
  if (!info.isFile()) throw new ToolError("invalid_argument", "path points at an object that is not a regular file.");
  if (info.size > maxBytes) throw new ToolError("too_large", "file has " + info.size + " B and exceeds the limit of " + maxBytes + " B (DANACO_TOOLS_FILES_MAX_BYTES).");
  try {
    return [readFileSync(path), info];
  } catch (failure) {
    return readError(failure as NodeJS.ErrnoException);
  }
}

/** Odrzuca wynik większy niż `MAX_BYTES`. */
function checkResultSize(run: FilesRun, size: number): void {
  if (size > run.settings.MAX_BYTES) throw new ToolError("too_large", "result has " + size + " B and exceeds the limit of " + run.settings.MAX_BYTES + " B (DANACO_TOOLS_FILES_MAX_BYTES).");
}

// --- Walidacja składni ---
/** Kontrola zrównoważenia znaczników XML; dokumenty z DOCTYPE albo ENTITY nie są sprawdzane. */
function validateXml(text: string): string {
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(text)) return "";
  const stack: string[] = [];
  const pattern = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/([\w:.-]+)\s*>|<([\w:.-]+)(?:\s[^<>]*?)?(\/?)>/g;
  let match: RegExpExecArray | null;
  let line = 1;
  let last = 0;
  while ((match = pattern.exec(text)) !== null) {
    line += (text.slice(last, match.index).match(/\n/g) ?? []).length;
    last = match.index;
    if (match[1] !== undefined) {
      if (stack.pop() !== match[1]) return "xml: line " + line + ": mismatched tag";
    } else if (match[2] !== undefined && match[3] !== "/") stack.push(match[2]);
  }
  return stack.length > 0 ? "xml: line " + line + ": unclosed tag " + stack[stack.length - 1] : "";
}

/** Składnia Pythona przez interpreter; pusty napis, gdy poprawna albo interpreter niedostępny. */
function validatePython(text: string, name: string, timeoutS: number, env: EnvSource): string {
  const script = "import ast, sys\ntry:\n    ast.parse(sys.stdin.read(), filename=sys.argv[1])\nexcept SyntaxError as e:\n    print(f'{e.lineno}:{e.offset or 0}:{e.msg}')\n";
  const done = runProgram(env, "python3", ["-I", "-c", script, name], timeoutS, Buffer.from(text, "utf-8"));
  if (done.code !== 0) return "";
  const out = Buffer.from(done.stdout).toString("utf-8").trim();
  if (out === "") return "";
  const [line, column, ...rest] = out.split(":");
  return "py: line " + line + ", column " + column + ": " + rest.join(":");
}

/** Pusty napis = składnia poprawna albo typ nieznany; inaczej krótki opis błędu z wierszem. */
function validateSyntax(path: string, text: string, timeoutS: number, env: EnvSource): string {
  const suffix = extname(path).toLowerCase();
  try {
    if (suffix === ".json" || suffix === ".ipynb") JSON.parse(text);
    else if (suffix === ".toml") {
      const toml = (Bun as unknown as { TOML?: { parse(text: string): unknown } }).TOML;
      if (toml !== undefined) toml.parse(text);
    } else if ([".xml", ".xsd", ".xsl", ".xslt", ".svg", ".xhtml"].includes(suffix)) return validateXml(text);
    else if (suffix === ".py" || suffix === ".pyi") return validatePython(text, basename(path), timeoutS, env);
  } catch (failure) {
    const message = (failure as Error).message;
    if (suffix === ".toml") return "toml: " + message;
    const position = /position (\d+)/.exec(message);
    if (position !== null) {
      const before = text.slice(0, Number(position[1]));
      const line = (before.match(/\n/g) ?? []).length + 1;
      const column = before.length - before.lastIndexOf("\n");
      return "json: line " + line + ", column " + column + ": " + message;
    }
    return "json: line 1, column 1: " + message;
  }
  return "";
}

/** Linie `warn:` (tryb warn) albo błąd (tryb reject); tryb off nic nie sprawdza. */
function validationOutcome(run: FilesRun, path: string, text: string, mode: string): string[] {
  if (mode === "off") return [];
  const problem = validateSyntax(path, text, run.settings.PROGRAM_TIMEOUT_S, run.env);
  if (problem === "") return [];
  if (mode === "reject") throw new ToolError("invalid_argument", "syntax validation rejected the write, file unchanged: " + problem + ".", "Fix the content or use validate=warn.");
  return ["warn: " + clip(problem, run.settings.HINT_MAX - 10)];
}

// --- Statystyka i diff ---
/** `[wiersze dodane, wiersze usunięte]`; dla dużych różnic zliczanie wielozbiorowe. */
function lineStat(oldText: string, newText: string, exactLimit: number): [number, number] {
  let a = textLines(oldText);
  let b = textLines(newText);
  if (a.length === b.length && a.every((line, index) => line === b[index])) return [0, 0];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  a = a.slice(head, a.length - tail);
  b = b.slice(head, b.length - tail);
  if (a.length + b.length > exactLimit) {
    const before = new Map<string, number>();
    const after = new Map<string, number>();
    for (const line of a) before.set(line, (before.get(line) ?? 0) + 1);
    for (const line of b) after.set(line, (after.get(line) ?? 0) + 1);
    let added = 0;
    let removed = 0;
    for (const [line, count] of after) added += Math.max(0, count - (before.get(line) ?? 0));
    for (const [line, count] of before) removed += Math.max(0, count - (after.get(line) ?? 0));
    return [added, removed];
  }
  let added = 0;
  let removed = 0;
  for (const [tag, i1, i2, j1, j2] of opcodes(a, b)) {
    if (tag === "replace" || tag === "delete") removed += i2 - i1;
    if (tag === "replace" || tag === "insert") added += j2 - j1;
  }
  return [added, removed];
}

/** Diff unified (3 wiersze kontekstu) jako jeden tekst z nazwą bazową pliku. */
function unifiedDiff(oldText: string, newText: string, name: string): string {
  const base = basename(name) || name;
  return unifiedDiffLines(oldText, newText, base, 3, textLines).join("\n");
}

/**
 * Zmienione fragmenty nowego tekstu z `context` wierszami otoczenia: `numer\ttekst`, rozdzielone
 * `…`.
 */
function contextView(oldText: string, newText: string, context: number, limit: number): string {
  const a = textLines(oldText);
  const b = textLines(newText);
  const windows: [number, number][] = [];
  for (const [tag, , , j1, j2] of opcodes(a, b)) {
    if (tag === "equal") continue;
    const start = Math.max(0, j1 - context);
    const end = Math.min(b.length, Math.max(j2, j1 + 1) + context);
    const last = windows[windows.length - 1];
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else windows.push([start, end]);
  }
  let rows: string[] = [];
  for (const [index, [start, end]] of windows.entries()) {
    if (index > 0) rows.push("…");
    for (let n = start; n < end; n++) rows.push(n + 1 + "\t" + b[n]);
    if (rows.length >= limit) {
      rows = [...rows.slice(0, limit), "…"];
      break;
    }
  }
  return rows.join("\n");
}

export { checkResultSize, contextView, decodeBytes, detectEol, encodeDocument, encodeText, lineStat, loadDoc, readFile, unifiedDiff, validateSyntax, validationOutcome };
export type { TextDocument };
