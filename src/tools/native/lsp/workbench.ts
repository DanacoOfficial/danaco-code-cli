// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ToolError, childEnvironment } from "../core/index.ts";
import { candidateFiles, contextRunner, findReferences } from "../safety/index.ts";
import type { ReferenceReport } from "../safety/index.ts";
import type { Clock, ToolContext } from "../core/index.ts";
import { fileUri } from "./client.ts";
import type { LspClient } from "./client.ts";
import { defaultInitOptions, findServer, isDirectory, languageFor, languageId, projectRoot, whichIn } from "./languages.ts";
import type { Which } from "./languages.ts";
import { ServerPool } from "./pool.ts";
import { processLauncher } from "./protocol.ts";
import type { Launcher } from "./protocol.ts";
import { readLspSettings } from "./settings.ts";
import type { LspSettings } from "./settings.ts";
import { SymbolIndex } from "./symbol-index.ts";
import type { LoadedIndex } from "./symbol-index.ts";
import { fileSymbols } from "./symbols.ts";
import type { CodeSymbol } from "./symbols.ts";

/** Zależności wymienialne w testach: uruchamianie serwera języka i wyszukiwanie programów. */
interface LspOptions {
  launcher?: Launcher;
  which?: Which;
}

/** Miejsce w kodzie; `role` wypełnia klasyfikacja odwołań. */
interface Position {
  path: string;
  line: number;
  column: number;
  text: string;
  role?: string;
}

/** Wynik operacji przed złożeniem tekstu: wiersz podsumowania, treść pełna i skrócona oraz dane strukturalne. */
interface Report {
  summary: string;
  body: string[];
  brief: string[];
  data: Record<string, unknown>;
}

const IDENTIFIER = /[A-Za-z_$][\w$]*/g;
const INITIALIZE_MS = 120_000;
const WARM_ROUNDS = 5;
const WARM_WAIT_MS = 5000;
const PREOPEN_MAX = 60;
const SKIPPED_PATH = /(?:^|\/)(?:\.git|node_modules|__pycache__|venv|\.venv)\//;

/** Stan programu wspólny dla wywołań: pule serwerów języka według katalogu sesji i indeks symboli. */
class LspRuntime {
  readonly index = new SymbolIndex();
  readonly #options: LspOptions;
  readonly #pools = new Map<string, ServerPool>();

  constructor(options: LspOptions = {}) {
    this.#options = options;
  }

  pool(sessionDir: string, clock: Clock): ServerPool {
    const known = this.#pools.get(sessionDir);
    if (known !== undefined) return known;
    const pool = new ServerPool(this.#options.launcher ?? processLauncher, clock);
    this.#pools.set(sessionDir, pool);
    return pool;
  }

  which(context: ToolContext): Which {
    return this.#options.which ?? whichIn(context.env);
  }

  /** Zamyka wszystkie serwery języka; wywołuje integrator przy zamykaniu Code CLI. Zwraca liczbę zamkniętych. */
  shutdown(): number {
    let closed = 0;
    for (const pool of this.#pools.values()) closed += pool.stop();
    this.#pools.clear();
    return closed;
  }
}

function isLspFailure(error: unknown): error is ToolError {
  return error instanceof ToolError && error.code.startsWith("lsp_");
}

/** Kontekst roboczy jednego wywołania: odczyt plików przez strażnicę, budżet czasu, dostęp do serwera języka i indeksu. */
class Workbench {
  readonly context: ToolContext;
  readonly runtime: LspRuntime;
  readonly settings: LspSettings;
  /** Uwagi o przejściu na analizę lokalną; trafiają do podsumowania wyniku. */
  readonly notes: string[] = [];
  readonly #texts = new Map<string, string | null>();
  readonly #symbols = new Map<string, CodeSymbol[]>();
  readonly #deadline: number;

  constructor(runtime: LspRuntime, context: ToolContext, timeoutS?: number) {
    this.runtime = runtime;
    this.context = context;
    this.settings = readLspSettings(context.env);
    const seconds = Math.min(timeoutS ?? this.settings.timeoutS, this.settings.timeoutMaxS);
    this.#deadline = context.clock.monotonicNow() + seconds * 1000;
  }

  remainingMs(): number {
    return Math.max(1, this.#deadline - this.context.clock.monotonicNow());
  }

  resolvePath(path: string): string {
    return this.context.guard.check("read", isAbsolute(path) ? path : resolve(this.context.cwd, path));
  }

  /** Treść pliku albo `null`, gdy plik jest chroniony, nieczytelny, binarny lub większy od limitu Operatora. */
  text(path: string): string | null {
    if (this.#texts.has(path)) return this.#texts.get(path) ?? null;
    let text: string | null = null;
    try {
      if (!this.context.guard.isProtected(path) && statSync(path).size <= this.settings.fileBytesMax) text = readFileSync(path, "utf8");
      if (text !== null && text.includes("\u0000")) text = null;
    } catch {
      text = null;
    }
    this.#texts.set(path, text);
    return text;
  }

  requireText(path: string): string {
    const text = this.text(path);
    if (text === null) throw new ToolError("unreadable", "Nie można odczytać pliku " + path + ".", "Plik nie istnieje, jest binarny albo przekracza limit rozmiaru.");
    return text;
  }

  lineText(path: string, line: number): string {
    return (this.text(path) ?? "").split(/\r\n|\r|\n/)[line - 1] ?? "";
  }

  symbols(path: string): CodeSymbol[] {
    const known = this.#symbols.get(path);
    if (known !== undefined) return known;
    const text = this.text(path);
    const symbols = text === null ? [] : fileSymbols(path, text, languageFor(path) ?? "");
    this.#symbols.set(path, symbols);
    return symbols;
  }

  index(root: string): Promise<LoadedIndex> {
    return this.runtime.index.load(this.context, root, this.settings);
  }

  /** Wystąpienia nazwy pod korzeniem z podziałem na kod, importy, konfigurację, dokumentację i testy; bez katalogów zależności. */
  async scan(name: string, root: string, limit: number): Promise<ReferenceReport> {
    const listed = await candidateFiles(name, [root], contextRunner(this.context));
    const report = findReferences({ name, roots: [root], guard: this.context.guard, limit: listed === null ? limit * 4 : limit, ...(listed === null ? {} : { candidates: listed.filter((path) => !SKIPPED_PATH.test(path)) }) });
    if (listed !== null) return report;
    const references = report.references.filter((reference) => !SKIPPED_PATH.test(reference.path));
    return { ...report, references, total: references.length };
  }

  serverCommand(language: string): string[] | null {
    return findServer(language, this.settings, this.runtime.which(this.context));
  }

  /** Wykonuje pracę na serwerze języka; `null` oznacza brak serwera, błąd serwera albo przekroczony limit czasu (wtedy uwaga w `notes`). */
  async withServer<T>(language: string, root: string, work: (client: LspClient) => Promise<T>): Promise<T | null> {
    const argv = this.serverCommand(language);
    if (argv === null) return null;
    const server = basename(argv[0] ?? "");
    const pool = this.runtime.pool(this.context.session.dir, this.context.clock);
    const initOptions = this.settings.initOptions[language] ?? defaultInitOptions(server, root, this.runtime.which(this.context));
    const starting = pool.acquire({ argv, root, env: childEnvironment(this.context.env), processes: this.context.processes, idleMs: this.settings.idleMs, maxServers: this.settings.maxServers, initializeMs: INITIALIZE_MS, initOptions, retryMs: this.settings.retryMs });
    try {
      const client = await this.#within(starting, server);
      client.onProgress = (note) => this.context.emit(note.slice(0, 200));
      this.#refresh(client);
      return await work(client);
    } catch (error) {
      if (!isLspFailure(error)) throw error;
      this.notes.push(failureNote(server, error));
      return null;
    }
  }

  /** Uzgadnia dokumenty otwarte w serwerze z dyskiem: plik zmieniony od ostatniej synchronizacji dostaje nową treść, usunięty albo nieczytelny jest zamykany. */
  #refresh(client: LspClient): void {
    for (const document of client.documents()) {
      const stamp = fileStamp(document.path);
      if (stamp !== "" && stamp === document.stamp) continue;
      const text = stamp === "" ? null : this.text(document.path);
      if (text === null) client.forget(document.path);
      else client.sync(document.path, document.languageId, text, stamp);
    }
  }

  /**
   * Żądanie do serwera w pozostałym budżecie czasu; zatrzymanie zadania anuluje je po stronie serwera.
   * Odpowiedź serwera, który jeszcze ładuje projekt, bywa pusta albo niepełna, więc żądanie jest ponawiane po zakończeniu ładowania:
   * przy odpowiedzi pustej w całym budżecie czasu, przy niepustej jeden raz i najwyżej po `WARM_WAIT_MS`.
   */
  async ask(client: LspClient, method: string, params: unknown): Promise<unknown> {
    let answer = await this.#attempt(client, method, params);
    const patience = this.context.clock.monotonicNow() + WARM_WAIT_MS;
    for (let round = 0; round < WARM_ROUNDS && answer.loading && (answer.empty || round === 0); round += 1) {
      this.context.emit("serwer " + client.name + " ładuje projekt");
      const waitMs = answer.empty ? this.remainingMs() : Math.min(this.remainingMs(), patience - this.context.clock.monotonicNow());
      const ready = waitMs > 0 && (await client.settled(waitMs, this.context.signal));
      if (!ready && answer.empty) throw new ToolError(this.context.signal.aborted ? "lsp_stopped" : "lsp_timeout", "Serwer języka " + client.name + " nie zakończył ładowania projektu w limicie czasu.");
      if (!ready) break;
      answer = await this.#attempt(client, method, params);
    }
    if (answer.error !== null) throw answer.error;
    return answer.value;
  }

  /** Jedno żądanie; `loading` oznacza, że serwer ładował projekt w chwili wysłania, odpowiedzi albo między nimi. */
  async #attempt(client: LspClient, method: string, params: unknown): Promise<{ value: unknown; empty: boolean; error: ToolError | null; loading: boolean }> {
    const loads = client.loads;
    const busyBefore = client.busy();
    const loading = (): boolean => busyBefore || client.busy() || client.loads !== loads;
    try {
      const value = await client.request(method, params, this.remainingMs(), this.context.signal);
      return { value, empty: isEmptyAnswer(value), error: null, loading: loading() };
    } catch (error) {
      if (error instanceof ToolError && error.code === "lsp_error") return { value: null, empty: true, error, loading: loading() };
      throw error;
    }
  }

  /** Otwiera w serwerze pliki projektu zawierające nazwę celu, aby odpowiedź objęła pliki, których rozgrzewający się serwer jeszcze nie wczytał. */
  async openCandidates(client: LspClient, target: Target): Promise<void> {
    if (target.word === "") return;
    const listed = await candidateFiles(target.word, [target.root], contextRunner(this.context));
    const server = this.serverCommand(target.language)?.[0];
    const sameServer = new Map<string, boolean>();
    let opened = 0;
    for (const path of listed ?? []) {
      if (opened >= PREOPEN_MAX) break;
      const language = languageFor(path);
      if (language === null || path === target.path || SKIPPED_PATH.test(path)) continue;
      if (!sameServer.has(language)) sameServer.set(language, this.serverCommand(language)?.[0] === server);
      const text = sameServer.get(language) === true ? this.text(path) : null;
      if (text === null) continue;
      client.sync(path, languageId(path, language), text, fileStamp(path));
      opened += 1;
    }
  }

  /** Zapis korzenia w podsumowaniu: pusty dla katalogu roboczego, względny wewnątrz niego, w pozostałych przypadkach bezwzględny. */
  place(root: string): string {
    if (!isAbsolute(root)) return root;
    if (root === this.context.cwd) return "";
    const inside = relative(this.context.cwd, root);
    return inside.startsWith("..") || isAbsolute(inside) ? root : inside.split(sep).join("/");
  }

  /** Człon podsumowania z korzeniem (` w <korzeń>`) albo pusty napis dla katalogu roboczego. */
  inPlace(root: string): string {
    const place = this.place(root);
    return place === "" ? "" : " w " + place;
  }

  /** Czeka na uruchomienie serwera najwyżej do końca budżetu czasu albo do zatrzymania zadania. */
  #within<T>(promise: Promise<T>, server: string): Promise<T> {
    const signal = this.context.signal;
    if (signal.aborted) return Promise.reject(new ToolError("lsp_stopped", "Zadanie zatrzymane."));
    return new Promise<T>((resolvePromise, reject) => {
      const onAbort = (): void => {
        cancel();
        reject(new ToolError("lsp_stopped", "Zadanie zatrzymane."));
      };
      const cancel = this.context.clock.setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        reject(new ToolError("lsp_timeout", "Serwer języka " + server + " nie odpowiedział w limicie czasu."));
      }, this.remainingMs());
      signal.addEventListener("abort", onAbort, { once: true });
      const release = (): void => {
        cancel();
        signal.removeEventListener("abort", onAbort);
      };
      promise.then(
        (value) => {
          release();
          resolvePromise(value);
        },
        (error: unknown) => {
          release();
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  }

  /** Synchronizuje treść pliku z serwerem i zwraca jego identyfikator URI. */
  open(client: LspClient, path: string, text?: string): void {
    client.sync(path, languageId(path, languageFor(path) ?? ""), text ?? this.requireText(path), text === undefined ? fileStamp(path) : "");
  }

  /** Miejsce z odpowiedzi serwera (`Location` albo `LocationLink`); `null` dla pliku chronionego albo spoza systemu plików. */
  position(raw: unknown): Position | null {
    const item = raw as { uri?: string; range?: RawRange; targetUri?: string; targetSelectionRange?: RawRange; targetRange?: RawRange };
    const uri = item.uri ?? item.targetUri;
    const start = (item.range ?? item.targetSelectionRange ?? item.targetRange)?.start;
    if (typeof uri !== "string" || !uri.startsWith("file:") || start === undefined) return null;
    const path = fileURLToPath(uri);
    if (this.context.guard.isProtected(path)) return null;
    return { path, line: start.line + 1, column: start.character + 1, text: this.lineText(path, start.line + 1).trim() };
  }

  positions(raw: unknown): Position[] {
    const items = raw === null || raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    const seen = new Set<string>();
    const found: Position[] = [];
    for (const item of items) {
      const position = this.position(item);
      const key = position === null ? "" : position.path + ":" + String(position.line) + ":" + String(position.column);
      if (position === null || seen.has(key)) continue;
      seen.add(key);
      found.push(position);
    }
    return found;
  }
}

/** Znacznik stanu pliku na dysku (czas zmiany i rozmiar); pusty, gdy pliku nie ma. */
function fileStamp(path: string): string {
  try {
    const stat = statSync(path);
    return String(stat.mtimeMs) + ":" + String(stat.size);
  } catch {
    return "";
  }
}

function isEmptyAnswer(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === "object" && Object.keys(value).length === 0;
}

/** Uwaga do podsumowania o przejściu na analizę lokalną. */
function failureNote(server: string, error: ToolError): string {
  if (error.code === "lsp_timeout") return "serwer " + server + " przekroczył limit czasu, wynik z analizy lokalnej";
  if (error.code === "lsp_stopped") return "zadanie zatrzymane, wynik z analizy lokalnej";
  return "serwer " + server + ": " + clip(error.message.replace(/\s+/g, " "), 120);
}

interface RawRange {
  start: { line: number; character: number };
  end: { line: number; character: number };
}

/** Cel operacji pozycyjnej: plik, język, korzeń projektu, pozycja i identyfikator pod pozycją. */
interface Target {
  path: string;
  language: string;
  root: string;
  line: number;
  column: number;
  word: string;
}

interface TargetInput {
  file?: string | undefined;
  line?: number | undefined;
  column?: number | undefined;
  symbol?: string | undefined;
  language?: string | undefined;
  root?: string | undefined;
}

function wordAt(lineText: string, column: number): { word: string; column: number } {
  for (const match of lineText.matchAll(IDENTIFIER)) {
    const start = match.index + 1;
    if (column >= start && column <= start + match[0].length) return { word: match[0], column: start };
  }
  return { word: "", column };
}

function firstWordColumn(lineText: string): number {
  const match = /[A-Za-z_$]/.exec(lineText);
  return match === null ? 1 : match.index + 1;
}

function matchesSelector(symbol: CodeSymbol, selector: string): boolean {
  return symbol.name === selector || (symbol.container === "" ? symbol.name : symbol.container + "." + symbol.name) === selector;
}

function describeSymbol(symbol: CodeSymbol, root: string): string {
  return symbol.kind + " " + (symbol.container === "" ? "" : symbol.container + ".") + symbol.name + " " + displayPath(symbol.path, root) + ":" + String(symbol.line);
}

/** Ścieżka względem korzenia, gdy plik w nim leży; w przeciwnym razie bezwzględna. */
function displayPath(path: string, root: string): string {
  const inside = relative(root, path);
  return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside) ? inside.split(sep).join("/") : path;
}

function pickSymbol(candidates: readonly CodeSymbol[], selector: string, root: string): CodeSymbol {
  const first = candidates[0];
  if (first === undefined) throw new ToolError("symbol_not_found", "Nie znaleziono definicji symbolu " + selector + ".", "Sprawdź nazwę poleceniem SearchCode albo podaj file, line i column.");
  if (candidates.length > 1)
    throw new ToolError("symbol_ambiguous", "Symbol " + selector + " ma " + String(candidates.length) + " definicje: " + candidates.slice(0, 8).map((item) => describeSymbol(item, root)).join("; ") + ".", "Podaj file albo nazwę z kontenerem (Kontener.nazwa).");
  return first;
}

function rootFor(bench: Workbench, input: TargetInput, path: string | null): string {
  if (input.root !== undefined) {
    const root = bench.resolvePath(input.root);
    if (!isDirectory(root)) throw new ToolError("invalid_argument", "root: " + root + " nie jest katalogiem.");
    return root;
  }
  return projectRoot(path ?? bench.context.cwd);
}

function languageOfTarget(input: TargetInput, path: string): string {
  const language = input.language ?? languageFor(path);
  if (language === null) throw new ToolError("unsupported_language", "Nieobsługiwane rozszerzenie pliku " + path + ".", "Podaj language.");
  return language;
}

/** Wyznacza cel operacji z `file`, `line`, `column` albo z nazwy symbolu (pozycję definicji znajduje narzędzie). */
async function resolveTarget(bench: Workbench, input: TargetInput): Promise<Target> {
  const file = input.file === undefined ? null : bench.resolvePath(input.file);
  const root = rootFor(bench, input, file);
  if (input.symbol !== undefined) {
    const selector = input.symbol;
    const pool = file === null ? (await bench.index(root)).symbols : bench.symbols(file);
    const symbol = pickSymbol(pool.filter((item) => matchesSelector(item, selector)), selector, root);
    return { path: symbol.path, language: languageOfTarget(input, symbol.path), root, line: symbol.line, column: symbol.column, word: symbol.name };
  }
  if (file === null) throw new ToolError("invalid_argument", "Operacja wymaga parametru file albo symbol.");
  const line = input.line ?? 1;
  const lineText = bench.requireText(file).split(/\r\n|\r|\n/)[line - 1];
  if (lineText === undefined) throw new ToolError("invalid_argument", "line: plik " + file + " ma mniej niż " + String(line) + " wierszy.");
  const found = wordAt(lineText, input.column ?? firstWordColumn(lineText));
  return { path: file, language: languageOfTarget(input, file), root, line, column: found.column, word: found.word };
}

function lspPosition(target: Target): { textDocument: { uri: string }; position: { line: number; character: number } } {
  return { textDocument: { uri: fileUri(target.path) }, position: { line: target.line - 1, character: target.column - 1 } };
}

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

export { LspRuntime, Workbench, resolveTarget, rootFor, displayPath, describeSymbol, matchesSelector, lspPosition, clip, isLspFailure };
export type { LspOptions, Position, Report, Target, TargetInput, RawRange };
