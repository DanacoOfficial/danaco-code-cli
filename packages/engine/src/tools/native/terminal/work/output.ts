// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/output.ts
// Responsibility:   moduł odczytuje zakresy strumieni wyjścia zadań, zarządza kursorami strumieni, filtruje wiersze według wzorca, wyznacza ogon, wiersze błędów i postęp oraz składa wynik w wybranym trybie.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu records programu zadań w tle oraz z modułu node:fs.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { closeSync, openSync, readSync } from "node:fs";
import { ToolError, cleanOutput } from "../../core/index.ts";
import type { KeepMode } from "../../core/index.ts";
import { fileSize } from "./records.ts";
import type { OutputFile, StreamName } from "./records.ts";

/** To dopuszczalne tryby kształtowania wyjścia zadania. */
const OUTPUT_MODES = ["auto", "head_tail", "head", "tail", "stderr", "errors", "summary", "none"] as const;
/** To tryb kształtowania wyjścia zadania. */
type OutputMode = (typeof OUTPUT_MODES)[number];

/** Przesunięcia bajtowe w strumieniach zadania; strumień to pliki kolejnych procesów złożone w jeden ciąg. */
interface StreamCursor {
  stdout: number;
  stderr: number;
}

/** To wynik odczytu strumienia: odczytany tekst, następne przesunięcie bajtowe oraz liczba pominiętych danych. */
interface StreamRead {
  text: string;
  next: number;
  skipped: number;
}

/** To opcje kształtowania wyjścia: tryb, filtr wierszy, liczba wierszy kontekstu i pozostałe limity. */
interface ShapeOptions {
  mode: OutputMode;
  filter: RegExp | null;
  context: number;
  dedupe: boolean;
  summaryLines: number;
  filterMax: number;
}

/** To wynik kształtowania wyjścia: tekst, sposób zachowania wyniku, liczba wierszy błędów i pozostałe dane. */
interface ShapedOutput {
  text: string;
  keep: KeepMode;
  errors: number;
}

const ERROR_LINE = /\b(error|errors|failed|failure|fatal|exception|traceback|panic|denied|błąd|blad|niepowodzenie)\b/i;
const NEWLINE = 0x0a;
const KEEP_BY_MODE: Partial<Record<OutputMode, KeepMode>> = { head: "head", tail: "tail", summary: "tail", stderr: "tail", errors: "tail" };

/**
 * Kompiluje wzorzec podany przez wywołującego do wyrażenia regularnego.
 *
 * @param source Wzorzec w postaci tekstu; wartość inna niż niepusty tekst oznacza brak wzorca.
 * @param parameter Nazwa parametru użyta w komunikacie błędu.
 * @param flags Flagi wyrażenia regularnego.
 * @returns Wyrażenie regularne albo `null`, gdy wzorca nie podano.
 * @throws ToolError z kodem `invalid_argument`, gdy wzorzec jest niepoprawny.
 */
function compilePattern(source: unknown, parameter: string, flags = ""): RegExp | null {
  if (typeof source !== "string" || source === "") return null;
  try {
    return new RegExp(source, flags);
  } catch (failure) {
    throw new ToolError("invalid_argument", parameter + ": niepoprawne wyrażenie regularne (" + (failure instanceof Error ? failure.message : String(failure)) + ").");
  }
}

/**
 * Odczytuje kursor strumieni zadania z wartości parametru.
 *
 * @param value Wartość w postaci „stdout.stderr” z wiersza cursor poprzedniego wyniku albo brak wartości.
 * @returns Przesunięcia bajtowe obu strumieni; zerowe, gdy wartości nie podano.
 * @throws ToolError z kodem `invalid_argument`, gdy wartość ma niepoprawną postać.
 */
function parseCursor(value: unknown): StreamCursor {
  if (value === undefined || value === null || value === "") return { stdout: 0, stderr: 0 };
  const match = /^(\d+)\.(\d+)$/.exec(String(value));
  if (match === null) throw new ToolError("invalid_argument", "cursor: oczekiwana wartość z wiersza cursor= poprzedniego wyniku.");
  return { stdout: Number(match[1]), stderr: Number(match[2]) };
}

/**
 * Zapisuje kursor strumieni zadania w postaci „stdout.stderr”.
 *
 * @param cursor Przesunięcia bajtowe obu strumieni.
 * @returns Kursor w postaci tekstowej.
 */
function formatCursor(cursor: StreamCursor): string {
  return cursor.stdout + "." + cursor.stderr;
}

/** Czyta zakres bajtów ciągu złożonego z plików jednego strumienia. */
function readRange(files: readonly OutputFile[], sizes: readonly number[], start: number, length: number): Buffer {
  const buffer = Buffer.alloc(Math.max(0, length));
  let filled = 0;
  let base = 0;
  for (const [index, file] of files.entries()) {
    const size = sizes[index] ?? 0;
    const from = Math.max(start + filled, base);
    if (filled < length && from < base + size) {
      const descriptor = openSync(file.path, "r");
      try {
        filled += readSync(descriptor, buffer, filled, Math.min(length - filled, base + size - from), from - base);
      } finally {
        closeSync(descriptor);
      }
    }
    base += size;
  }
  return buffer.subarray(0, filled);
}

function wholeLines(buffer: Buffer): Buffer {
  return buffer.subarray(0, buffer.lastIndexOf(NEWLINE) + 1);
}

function afterFirstLine(buffer: Buffer): Buffer {
  return buffer.subarray(buffer.indexOf(NEWLINE) + 1);
}

/**
 * Czyta strumień zadania od przesunięcia. Zadanie działające oddaje wyłącznie pełne wiersze; zakres
 * większy od limitu oddaje początek i koniec z liczbą pominiętych bajtów.
 */
function readStream(all: readonly OutputFile[], stream: StreamName, from: number, cap: number, complete: boolean): StreamRead {
  const files = all.filter((file) => file.stream === stream);
  const sizes = files.map((file) => fileSize(file.path));
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const start = Math.min(Math.max(0, from), total);
  if (total - start <= cap) {
    const raw = readRange(files, sizes, start, total - start);
    const kept = complete ? raw : wholeLines(raw);
    return { text: kept.toString("utf8"), next: start + kept.length, skipped: 0 };
  }
  const headLength = Math.floor(cap / 4);
  const head = wholeLines(readRange(files, sizes, start, headLength));
  const tailRaw = afterFirstLine(readRange(files, sizes, total - (cap - headLength), cap - headLength));
  const tail = complete ? tailRaw : wholeLines(tailRaw);
  const consumed = complete ? total : total - (tailRaw.length - tail.length);
  const skipped = consumed - start - head.length - tail.length;
  return { text: head.toString("utf8") + "…[pominięto " + skipped + " B]\n" + tail.toString("utf8"), next: consumed, skipped };
}

/** To koniec strumieni zadania do wyznaczenia postępu i ogona stanu. */
function tailText(all: readonly OutputFile[], bytes: number): string {
  const parts: string[] = [];
  for (const stream of ["stdout", "stderr"] as const) {
    const files = all.filter((file) => file.stream === stream);
    const sizes = files.map((file) => fileSize(file.path));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    const raw = readRange(files, sizes, Math.max(0, total - bytes), Math.min(bytes, total));
    parts.push((total > bytes ? afterFirstLine(raw) : raw).toString("utf8"));
  }
  return parts.join("\n");
}

/**
 * Wybiera z tekstu wiersze wyglądające na komunikaty o błędach.
 *
 * @param text Tekst wyjścia zadania.
 * @returns Tablica wierszy zawierających komunikaty o błędach; pusta dla pustego tekstu.
 */
function errorLines(text: string): string[] {
  return text === "" ? [] : text.split("\n").filter((line) => ERROR_LINE.test(line));
}

/** Wiersze pasujące do filtru z kontekstem; grupy nieprzylegające oddziela wiersz `--`. */
function filterLines(text: string, pattern: RegExp, context: number, limit: number): string {
  const lines = text.split("\n");
  const hits = lines.flatMap((line, index) => (pattern.test(line) ? [index] : []));
  const output: string[] = [];
  let last = -2;
  for (const hit of hits.slice(0, limit)) {
    const from = Math.max(last + 1, hit - context);
    if (output.length > 0 && from > last + 1 && context > 0) output.push("--");
    for (let index = from; index <= Math.min(lines.length - 1, hit + context); index += 1) output.push(lines[index] ?? "");
    last = Math.min(lines.length - 1, hit + context);
  }
  if (hits.length > limit) output.push("(+" + (hits.length - limit) + " trafień)");
  return output.join("\n");
}

function selectByMode(mode: OutputMode, out: string, err: string): string {
  if (mode === "stderr") return err;
  if (mode === "errors") return [err, errorLines(out).join("\n")].filter((part) => part !== "").join("\n");
  return [out, err].filter((part) => part !== "").join("\n");
}

const SESSION_META_LINE = /(^|\n)\u001edanaco [^\n]*/g;
const SESSION_META_TAIL = /\u001edanaco [^\n]*/g;

/** Usuwa wiersz danych sesji terminala dopisywany przez kod prowadzący na końcu stderr zadania. */
function withoutSessionMeta(text: string): string {
  return text.includes("\u001edanaco ") ? text.replace(SESSION_META_LINE, "").replace(SESSION_META_TAIL, "") : text;
}

/** Składa tekst wyjścia według trybu, filtru i zwijania powtórzeń; ucięcie do limitu wykonuje rdzeń. */
function shapeOutput(stdout: string, stderr: string, options: ShapeOptions): ShapedOutput {
  const out = cleanOutput(withoutSessionMeta(stdout), { repeats: false });
  const err = cleanOutput(withoutSessionMeta(stderr), { repeats: false });
  const errors = errorLines(out).length + errorLines(err).length;
  const keep = KEEP_BY_MODE[options.mode] ?? "both";
  if (options.mode === "none") return { text: "", keep, errors };
  let text = selectByMode(options.mode, out, err);
  if (options.filter !== null) text = filterLines(text, options.filter, options.context, options.filterMax);
  if (options.dedupe) text = cleanOutput(text);
  if (options.mode === "summary") text = text.split("\n").slice(-options.summaryLines).join("\n");
  return { text, keep, errors };
}

/** To procent postępu: ostatnie trafienie wyrażenia z grupą 1 liczbową. */
function progressPercent(text: string, pattern: RegExp | null): number | null {
  if (pattern === null) return null;
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
  let value: number | null = null;
  for (const match of text.matchAll(global)) {
    const parsed = Number.parseFloat(match[1] ?? "");
    if (Number.isFinite(parsed)) value = parsed;
  }
  return value;
}

export { OUTPUT_MODES, compilePattern, parseCursor, formatCursor, readRange, readStream, tailText, errorLines, filterLines, shapeOutput, progressPercent, withoutSessionMeta };
export type { OutputMode, StreamCursor, StreamRead, ShapeOptions, ShapedOutput };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
