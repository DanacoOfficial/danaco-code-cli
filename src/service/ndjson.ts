// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wierszy strumienia trybu usługi. Odpowiada za kodowanie wierszy wyjścia (jeden obiekt JSON
// na wiersz), za czytanie wierszy wejścia z limitem długości i oddawaniem sterowania przy seriach
// oraz za rozbiór jednego wiersza wejścia na wynik: pominięty, wiersz protokołu, aktualizacja
// środowiska, porzucony albo błąd krytyczny kończący proces.

import { DanacoError } from "../shared/index.ts";
import type { ServiceConfig } from "./keys.ts";
import type { InputRow, OutputRow, UserInputRow } from "./protocol.ts";

// --- Kodowanie wyjścia ---
/** Wzorzec separatorów wiersza i akapitu, które psują czytniki oparte na JavaScripcie. */
const LINE_SEPARATORS = /\u2028|\u2029/g;

/** Zamienia separator wiersza albo akapitu na jego zapis ucieczkowy w JSON. */
function escapeSeparator(separator: string): string {
  return separator === "\u2028" ? "\\u2028" : "\\u2029";
}

/** Koduje wiersz wyjścia jako jeden wiersz JSON zakończony znakiem nowego wiersza. */
function encodeRow(row: OutputRow | Record<string, unknown>): string {
  return JSON.stringify(row).replace(LINE_SEPARATORS, escapeSeparator) + "\n";
}

/** Pisarz wierszy: kodowanie jednego wiersza i przekazanie go do ujścia tekstu. */
interface RowWriter {
  write(row: OutputRow | Record<string, unknown>): void;
}

/** Tworzy pisarza wierszy zapisującego zakodowane wiersze do ujścia. */
function createRowWriter(sink: (text: string) => void): RowWriter {
  return { write: (row) => sink(encodeRow(row)) };
}

// --- Cytowanie fragmentów w komunikatach ---
/** Wzorzec znaków sterujących i niewidocznych zamienianych na zapis ucieczkowy w cytatach. */
const UNSAFE_CHARS = /[\u007F-\u009F\u2028\u2029\p{Cf}]/gu;

/** Zamienia znak na zapis `\uXXXX` złożony z kolejnych jednostek kodu. */
function escapeChar(char: string): string {
  return char
    .split("")
    .map((unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"))
    .join("");
}

/** Zastępuje znaki sterujące zapisem ucieczkowym i obcina wynik do limitu jednostek kodu. */
function sanitize(text: string, maxUnits: number, readLimit: number): string {
  const escaped = text.slice(0, readLimit).replace(UNSAFE_CHARS, escapeChar);
  return escaped.length > maxUnits ? escaped.slice(0, maxUnits) : escaped;
}

/** Cytuje fragment cudzego tekstu do komunikatu; dłuższy tekst dostaje dopisek z jego długością. */
function quote(text: string, config: ServiceConfig): string {
  const clipped = sanitize(text, config.ERROR_SNIPPET_CHARS, 4096);
  if (text.length <= config.ERROR_SNIPPET_CHARS) return clipped;
  return `${clipped}… [${text.length} chars total]`;
}

/** Cytuje pole błędu; wartość niebędąca napisem jest zastępowana opisem. */
function quoteField(value: unknown, config: ServiceConfig): string {
  return typeof value === "string"
    ? sanitize(value, config.ERROR_FIELD_CHARS, 4096)
    : "a non-string error field";
}

// --- Komunikaty błędów wejścia ---
/** Zwraca komunikat o nieczytelnym wierszu: typ wiersza, jego długość i nazwę błędu. */
function describeInputFailure(line: string, failure: unknown, config: ServiceConfig): string {
  const limit = config.ERROR_TYPE_CHARS;
  const pattern = new RegExp(`"type"\\s*:\\s*"([\\w-]{1,${limit}})"`);
  const type = pattern.exec(line)?.[1] ?? "unknown";
  const name = failure instanceof Error ? failure.name : typeof failure;
  return `Error parsing streaming input line (type=${type}, ${line.length} chars): ${name}`;
}

/** Zwraca komunikat o wierszu wejścia przekraczającym limit długości bez znaku nowego wiersza. */
function oversizeLineMessage(maxChars: number): string {
  const megabytes = Math.round(maxChars / 1024 / 1024);
  return (
    `Error: stream-json input carried over ${megabytes}M characters with no newline. Each ` +
    "stream-json message must be a single newline-terminated JSON line: either the producer is " +
    "not newline-terminating its messages, or one message exceeded this budget."
  );
}

/** Komunikat zgłaszany, gdy żądanie sterujące nie ma treści. */
const MISSING_REQUEST_MESSAGE = "Error: Missing request on control_request";

/** Komunikat o niepoprawnych wartościach aktualizacji środowiska. */
const ENVIRONMENT_NOT_STRINGS =
  "update_environment_variables: variables must be an object of string values";

// --- Rozbiór wiersza wejścia ---
/** Wynik rozbioru jednego wiersza wejścia. */
type ParsedInput =
  | { kind: "ignored" }
  | { kind: "row"; row: InputRow }
  | { kind: "environment"; variables: Record<string, string>; requestId: string | undefined }
  | { kind: "invalid-environment"; requestId: string | undefined; error: string }
  | { kind: "unknown-type"; description: string }
  | { kind: "dropped"; reason: string }
  | { kind: "fatal"; message: string };

/** Typy wierszy, które rozbiór zwraca jako wiersze protokołu po sprawdzeniu kształtu. */
const ROW_TYPES: readonly string[] = [
  "user",
  "bash_command",
  "control_request",
  "control_cancel_request",
  "assistant",
  "system",
  "queued_notification",
  "session_notice",
];

/** Zdejmuje znacznik kolejności bajtów z początku tekstu. */
function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/** Zwraca, czy wartość jest napisem. */
function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** Zwraca, czy wartość jest zwykłym obiektem: nie `null` i nie tablicą. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Zwraca identyfikator żądania w postaci `request_id`; wariant `late-bind-` jest odrzucany. */
function requestIdOf(row: Record<string, unknown>): unknown {
  if ("request_id" in row) return row.request_id;
  const camel = "requestId" in row ? row.requestId : undefined;
  const late = typeof camel === "string" && camel.toLowerCase().startsWith("late-bind-");
  return late ? undefined : camel;
}

/** Przepisuje pole `requestId` na `request_id` w obiekcie, o ile `request_id` jeszcze nie ma. */
function renameRequestId(row: Record<string, unknown>): void {
  if (!("requestId" in row) || "request_id" in row) return;
  const id = requestIdOf(row);
  delete row.requestId;
  if (id !== undefined) row.request_id = id;
}

/** Ujednolica nazwę pola identyfikatora żądania w wierszu i w jego polu `response`. */
function normalizeRequestIds(row: unknown): unknown {
  if (!isPlainObject(row)) return row;
  renameRequestId(row);
  if (isPlainObject(row.response)) renameRequestId(row.response);
  return row;
}

/** Opisuje typ wiersza do komunikatu o nieznanym typie. */
function describeType(type: unknown, config: ServiceConfig): string {
  return typeof type === "string" ? quote(type, config) : `(a value of JSON type ${typeof type})`;
}

/** Rozbiera aktualizację zmiennych środowiska; błędny kształt daje odmowę z identyfikatorem. */
function parseEnvironment(row: Record<string, unknown>): ParsedInput {
  const requestId =
    typeof row.request_id === "string" && row.request_id !== "" ? row.request_id : undefined;
  const variables = row.variables;
  const valid = isPlainObject(variables) && Object.values(variables).every(isString);
  if (!valid) return { kind: "invalid-environment", requestId, error: ENVIRONMENT_NOT_STRINGS };
  return { kind: "environment", variables: variables as Record<string, string>, requestId };
}

/** Rozbiera odpowiedź sterującą; odpowiedź bez obiektu `response` jest porzucana. */
function parseControlResponse(row: Record<string, unknown>): ParsedInput {
  if (!isPlainObject(row.response)) {
    return { kind: "dropped", reason: "dropped control_response with malformed response payload" };
  }
  return { kind: "row", row: row as unknown as InputRow };
}

/** Rozbiera wiersz użytkownika: rola wiadomości musi być `user`, inaczej błąd krytyczny. */
function parseUser(row: Record<string, unknown>, config: ServiceConfig): ParsedInput {
  const message = isPlainObject(row.message) ? row.message : undefined;
  if (message?.role !== "user") {
    const shown = quote(String(message?.role), config);
    return { kind: "fatal", message: `Error: Expected message role 'user', got '${shown}'` };
  }
  return { kind: "row", row: row as unknown as UserInputRow };
}

/** Rozbiera wiersz o typie z listy wierszy protokołu i sprawdza jego kształt. */
function parseTypedRow(
  type: string,
  row: Record<string, unknown>,
  config: ServiceConfig,
): ParsedInput {
  if (type === "control_request") {
    if (!row.request) return fatal(MISSING_REQUEST_MESSAGE);
    return { kind: "row", row: row as unknown as InputRow };
  }
  if (type === "control_cancel_request") {
    return typeof row.request_id === "string"
      ? { kind: "row", row: row as unknown as InputRow }
      : { kind: "ignored" };
  }
  if (type === "user") return parseUser(row, config);
  return { kind: "row", row: row as unknown as InputRow };
}

/** Tworzy wynik błędu krytycznego z komunikatem. */
function fatal(message: string): ParsedInput {
  return { kind: "fatal", message };
}

/**
 * Rozbiera jeden wiersz wejścia. Pusty wiersz i puls są pomijane, aktualizacja środowiska i
 * odpowiedź sterująca są sprawdzane osobno, nieznany typ jest zgłaszany do pominięcia, a błąd
 * składni, brak treści żądania albo zła rola wiadomości kończą się błędem krytycznym.
 */
function parseInputLine(line: string, config: ServiceConfig): ParsedInput {
  if (!line.trim()) return { kind: "ignored" };
  const text = stripBom(line);
  try {
    const row = normalizeRequestIds(JSON.parse(text)) as Record<string, unknown>;
    const type = row.type;
    if (type === "keep_alive") return { kind: "ignored" };
    if (type === "update_environment_variables") return parseEnvironment(row);
    if (type === "control_response") return parseControlResponse(row);
    if (typeof type !== "string" || !ROW_TYPES.includes(type)) {
      return { kind: "unknown-type", description: describeType(type, config) };
    }
    return parseTypedRow(type, row, config);
  } catch (failure) {
    return fatal(describeInputFailure(text, failure, config));
  }
}

// --- Czytanie wierszy wejścia ---
/** Źródło wejścia: kolejne fragmenty tekstu albo bajtów. */
type InputSource = AsyncIterable<string | Uint8Array>;

/** Oddaje sterowanie pętli zdarzeń na jedną turę. */
function yieldTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Zależności czytnika wierszy: źródło tury pętli zdarzeń, wymieniane w testach. */
interface ReaderOptions {
  yieldTurn?: () => Promise<void>;
}

/** Błąd krytyczny wejścia: komunikat wypisywany na stderr, po czym proces kończy się kodem 1. */
class InputFatalError extends DanacoError {
  constructor(message: string) {
    super("ERR_SERVICE_INPUT", message);
  }
}

/**
 * Czyta wiersze z wejścia. Wiersz kończy znak nowego wiersza; niedokończony ostatni wiersz jest
 * zwracany po zamknięciu wejścia. Wiersz dłuższy niż limit bez znaku nowego wiersza zgłasza błąd
 * krytyczny. Po serii wierszy ponad progi liczby albo długości czytnik oddaje sterowanie.
 */
async function* readInputLines(
  input: InputSource,
  config: ServiceConfig,
  options: ReaderOptions = {},
): AsyncGenerator<string> {
  const turn = options.yieldTurn ?? yieldTurn;
  const decoder = new TextDecoder();
  let buffer = "";
  let burstLines = 0;
  let burstChars = 0;
  for await (const chunk of input) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n")) {
      if (burstLines >= config.READ_BURST_LINES || burstChars >= config.READ_BURST_CHARS) {
        await turn();
        burstLines = 0;
        burstChars = 0;
      }
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      burstLines++;
      burstChars += line.length;
      yield line;
    }
    if (buffer.length > config.MAX_LINE_CHARS) {
      throw new InputFatalError(oversizeLineMessage(config.MAX_LINE_CHARS));
    }
  }
  buffer += decoder.decode();
  if (buffer) yield buffer;
}

export {
  MISSING_REQUEST_MESSAGE,
  ENVIRONMENT_NOT_STRINGS,
  InputFatalError,
  encodeRow,
  createRowWriter,
  quote,
  quoteField,
  describeInputFailure,
  oversizeLineMessage,
  stripBom,
  normalizeRequestIds,
  parseInputLine,
  readInputLines,
};
export type { RowWriter, ParsedInput, InputSource, ReaderOptions };
