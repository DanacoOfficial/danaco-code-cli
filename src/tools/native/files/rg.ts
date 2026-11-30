// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/rg (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł składa argumenty wywołania programu wyszukiwania tekstu, uruchamia
//   go jednym procesem i czyta jego wynik strumieniowo, grupując trafienia według plików oraz
//   obsługując tryby wyniku (zdarzenia strukturalne, liczniki, pliki bez trafień), limit wierszy,
//   limit czasu i przerwanie po osiągnięciu zadanej liczby wierszy. Rozpoznaje także błędy wzorca
//   oraz dobiera liczbę wątków do wielkości przeszukiwanego drzewa.
// Zależności: moduły `node:fs` i `node:path`, klasa błędu oraz typy procesu i kontekstu z sektora
//   rdzenia narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { ToolError } from "../core/index.ts";
import type { SpawnOutcome, ToolContext } from "../core/index.ts";

/** Wiersz wyniku ripgrep: trafienie albo wiersz kontekstu. */
interface HitRow {
  line: number;
  text: string;
  match: boolean;
  /** Dopasowane fragmenty wiersza. */
  parts: string[];
  /** Pozycja znaku pierwszego dopasowania w wierszu. */
  column: number;
  /** Nazwa obejmującego elementu (funkcja, klasa), gdy zażądano `enclosing`. */
  scope?: string;
}

/** Trafienia w obrębie jednego pliku: ścieżka, wiersze wyniku oraz łączna liczba dopasowań. */
interface FileHits {
  path: string;
  rows: HitRow[];
  /** Liczba trafień w pliku. */
  count: number;
}

/** Komplet parametrów wywołania programu wyszukiwania tekstu: wzorce, ścieżki, tryb oraz opcje dopasowania i doboru plików. */
interface RgRequest {
  patterns: string[];
  paths: string[];
  mode: "json" | "count" | "without";
  ignoreCase: boolean;
  fixed: boolean;
  multiline: boolean;
  before: number;
  after: number;
  maxPerFile: number;
  globs: string[];
  type: string | undefined;
  hidden: boolean;
  sortPath: boolean;
  maxFilesize: string;
  timeoutMs: number;
  /** Liczba wątków ripgrep; brak albo 0 zostawia wybór programowi. */
  threads?: number;
  /** Liczba wierszy treści, po której proces ripgrep jest przerywany; brak albo 0 czyta do końca. */
  stopAfterRows?: number;
}

/** Wynik wyszukiwania: trafienia według plików, łączna liczba dopasowań oraz znaczniki ograniczenia, limitu czasu i przerwania. */
interface RgOutcome {
  files: FileHits[];
  matches: number;
  /** Prawda, gdy wiersze ponad limit pamięci zostały policzone bez zachowania treści. */
  truncated: boolean;
  timedOut: boolean;
  /** Prawda, gdy proces przerwano po osiągnięciu `stopAfterRows`; liczniki obejmują wyłącznie część przeczytaną. */
  cutShort: boolean;
}

interface RgText {
  text?: string;
  bytes?: string;
}

interface RgEvent {
  type: string;
  data: { path?: RgText; lines?: RgText; line_number?: number; submatches?: Array<{ match: RgText; start: number }> };
}

const ROWS_MAX = 50_000;
const SMALL_TREE_ENTRIES = 400;

/** Liczy wpisy pod ścieżkami najwyżej do limitu; wynik ponad limit oznacza drzewo duże. */
function countEntries(paths: readonly string[], limit: number): number {
  const pending = [...paths];
  let seen = 0;
  while (pending.length > 0 && seen <= limit) {
    const directory = pending.pop() ?? "";
    try {
      if (!statSync(directory).isDirectory()) {
        seen += 1;
        continue;
      }
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        seen += 1;
        if (entry.isDirectory()) pending.push(join(directory, entry.name));
      }
    } catch {
      seen += 1;
    }
  }
  return seen;
}

/** Jeden wątek dla małego drzewa: uruchomienie puli wątków ripgrep trwa tam dłużej niż samo przeszukanie; 0 zostawia wybór programowi. */
function searchThreads(paths: readonly string[]): number {
  return countEntries(paths, SMALL_TREE_ENTRIES) <= SMALL_TREE_ENTRIES ? 1 : 0;
}

/** Argumenty trybu wyniku: zdarzenia JSON, liczniki albo pliki bez trafień. */
function modeArguments(request: RgRequest): string[] {
  if (request.mode === "count") return ["--count-matches", "--with-filename", "--null"];
  return request.mode === "without" ? ["--files-without-match"] : ["--json"];
}

/** Argumenty dopasowania wzorca i kontekstu trafień (kontekst wyłącznie w trybie zdarzeń JSON). */
function matchArguments(request: RgRequest): string[] {
  const args: string[] = [];
  const context = request.mode === "json";
  if (request.ignoreCase) args.push("-i");
  if (request.fixed) args.push("-F");
  if (request.multiline) args.push("-U", "--multiline-dotall");
  if (context && request.before > 0) args.push("-B", String(request.before));
  if (context && request.after > 0) args.push("-A", String(request.after));
  if (request.maxPerFile > 0) args.push("-m", String(request.maxPerFile));
  return args;
}

/** Argumenty wyboru i kolejności plików. */
function fileArguments(request: RgRequest): string[] {
  const args: string[] = [];
  if (request.hidden) args.push("--hidden");
  if (request.sortPath) args.push("--sort", "path");
  else if (request.threads !== undefined && request.threads > 0) args.push("-j", String(request.threads));
  if (request.type !== undefined) args.push("--type", request.type);
  if (request.maxFilesize !== "") args.push("--max-filesize", request.maxFilesize);
  for (const glob of request.globs) args.push("--glob", glob);
  return args;
}

/**
 * Składa pełną listę argumentów wywołania programu wyszukiwania tekstu na podstawie żądania.
 *
 * @param request Parametry wyszukiwania.
 * @returns Lista argumentów procesu wyszukiwania wraz z nazwą programu i ścieżkami.
 */
function rgArguments(request: RgRequest): string[] {
  const patterns = request.patterns.flatMap((pattern) => ["-e", pattern]);
  return ["rg", "--no-messages", "--no-config", "--color", "never", ...modeArguments(request), ...matchArguments(request), ...fileArguments(request), ...patterns, "--", ...request.paths];
}

function textOfField(field: RgText | undefined): string {
  if (field === undefined) return "";
  return field.text ?? Buffer.from(field.bytes ?? "", "base64").toString("utf8");
}

/** Pozycja znaku odpowiadająca pozycji bajtu w wierszu UTF-8. */
function charColumn(text: string, byteStart: number): number {
  if (byteStart === 0 || Buffer.byteLength(text) === text.length) return byteStart;
  return Buffer.from(text).subarray(0, byteStart).toString("utf8").length;
}

/** Zbiera zdarzenia `rg --json` w wiersze pogrupowane według pliku. */
class JsonCollector {
  readonly files: FileHits[] = [];
  matches = 0;
  rows = 0;
  truncated = false;
  #current: FileHits | undefined;

  /**
   * Przyjmuje pojedynczy wiersz wyniku strukturalnego programu wyszukiwania i aktualizuje stan zbioru.
   *
   * @param line Wiersz wyniku w postaci obiektu zdarzenia; wiersze puste i niewłaściwego kształtu są pomijane.
   * @returns Metoda nie zwraca wartości.
   * @effects Dodaje pliki i wiersze trafień oraz aktualizuje liczniki dopasowań i znacznik ograniczenia.
   */
  feed(line: string): void {
    if (line === "" || line[0] !== "{") return;
    let event: RgEvent;
    try {
      event = JSON.parse(line) as RgEvent;
    } catch {
      return;
    }
    if (event.type === "begin") {
      this.#current = { path: textOfField(event.data.path), rows: [], count: 0 };
      this.files.push(this.#current);
    } else if (event.type === "match" || event.type === "context") this.#add(event);
  }

  #add(event: RgEvent): void {
    const file = this.#current;
    if (file === undefined) return;
    const isMatch = event.type === "match";
    const parts = isMatch ? (event.data.submatches ?? []).map((item) => textOfField(item.match)) : [];
    if (isMatch) {
      file.count += Math.max(1, parts.length);
      this.matches += Math.max(1, parts.length);
    }
    if (this.rows >= ROWS_MAX) {
      this.truncated = true;
      return;
    }
    const lines = textOfField(event.data.lines).replace(/\r?\n$/, "").split("\n");
    const first = event.data.line_number ?? 0;
    const column = isMatch ? charColumn(lines[0] ?? "", event.data.submatches?.[0]?.start ?? 0) : 0;
    lines.forEach((text, index) => file.rows.push({ line: first + index, text: text.replace(/\r$/, ""), match: isMatch, parts: index === 0 ? parts : [], column: index === 0 ? column : 0 }));
    this.rows += lines.length;
  }
}

function countLine(line: string, files: FileHits[]): number {
  const cut = line.indexOf("\0");
  if (cut < 0) return 0;
  const count = Number.parseInt(line.slice(cut + 1), 10) || 0;
  files.push({ path: line.slice(0, cut), rows: [], count });
  return count;
}

/** Komunikaty ripgrep o błędzie składni wzorca albo wzorca glob. */
const PATTERN_ERROR = /regex parse error|error parsing|unclosed|unrecognized|unopened|repetition operator|look-around/i;

/** Błąd ripgrep według komunikatu: odrzucony wzorzec albo inny błąd wyszukiwania. */
function rgFailure(outcome: SpawnOutcome): ToolError {
  const reason = outcome.stderr.split("\n").filter((line) => line.trim() !== "").slice(0, 3).join(" ").slice(0, 300);
  const text = reason === "" ? "kod " + String(outcome.exitCode) : reason;
  if (PATTERN_ERROR.test(reason)) return new ToolError("invalid_pattern", "ripgrep odrzucił wywołanie: " + text + ".", "Tekst dosłowny przyjmuje fixed_strings=true.");
  return new ToolError("search_failed", "ripgrep zakończył wyszukiwanie błędem: " + text + ".");
}

/** Brak ścieżki wyszukiwania jest błędem `not_found`; ripgrep z `--no-messages` zgłasza go samym kodem 2. */
async function requirePaths(context: ToolContext, paths: readonly string[]): Promise<void> {
  const remote = context.transport.kind !== "local";
  const present = await Promise.all(paths.map((path) => (remote ? context.transport.fs.exists(posix.resolve(context.cwd, path)) : Promise.resolve(existsSync(resolve(context.cwd, path))))));
  const missing = paths.filter((_, index) => !present[index]);
  if (missing.length > 0) throw new ToolError("not_found", "Ścieżka wyszukiwania nie istnieje: " + missing.join(", ") + ".", "Ścieżkę wskaże SearchFile.");
}

/** Zgłasza błąd wywołania ripgrep: odrzucony wzorzec, inny błąd albo brak programu; przerwanie i limit czasu nie są błędem. */
function requireRun(outcome: SpawnOutcome): void {
  if (outcome.timedOut || outcome.stopped) return;
  if (outcome.exitCode === 127) throw new ToolError("program_missing", "Program rg nie jest dostępny na celu wykonania.", "Program zapewnia przygotowanie celu zdalnego (provisioning) albo ręczna instalacja ripgrep.");
  if (outcome.exitCode !== null && outcome.exitCode > 1) throw rgFailure(outcome);
  if (outcome.exitCode === null && outcome.signal === null) throw new ToolError("program_missing", "Nie udało się uruchomić programu rg.");
}

/** Uruchamia ripgrep jednym procesem i czyta wynik strumieniowo; błąd wzorca zgłasza jako `invalid_pattern`. Po `stopAfterRows` wierszach treści proces jest przerywany. */
async function runRipgrep(context: ToolContext, request: RgRequest): Promise<RgOutcome> {
  const collector = new JsonCollector();
  const plain: FileHits[] = [];
  const enough = new AbortController();
  const rowLimit = request.mode === "json" ? (request.stopAfterRows ?? 0) : 0;
  let counted = 0;
  await requirePaths(context, request.paths);
  // Liczby wpisów drzewa nie da się tanio odczytać na celu zdalnym, więc o liczbie wątków decyduje ripgrep.
  const threads = request.threads ?? (context.transport.kind === "local" ? searchThreads(request.paths) : 0);
  const outcome = await context.spawn({
    argv: rgArguments({ ...request, threads }),
    timeoutMs: request.timeoutMs,
    captureChars: 2000,
    signal: enough.signal,
    onLine: (stream, line) => {
      if (stream !== "stdout" || enough.signal.aborted) return;
      if (request.mode === "json") collector.feed(line);
      else if (request.mode === "count") counted += countLine(line, plain);
      else if (line !== "") plain.push({ path: line, rows: [], count: 0 });
      if (rowLimit > 0 && collector.rows >= rowLimit) enough.abort();
    },
  });
  requireRun(outcome);
  const cutShort = enough.signal.aborted;
  if (request.mode === "json") return { files: collector.files.filter((file) => file.count > 0), matches: collector.matches, truncated: collector.truncated, timedOut: outcome.timedOut, cutShort };
  return { files: plain, matches: counted, truncated: false, timedOut: outcome.timedOut, cutShort };
}

export { rgArguments, runRipgrep, searchThreads, JsonCollector, charColumn };
export type { HitRow, FileHits, RgRequest, RgOutcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
