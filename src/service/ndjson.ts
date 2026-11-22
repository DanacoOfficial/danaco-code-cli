// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/ndjson (sektor service Danaco Code).
// Odpowiedzialność: moduł obsługuje wiersze strumienia trybu usługi w formacie jednego obiektu JSON
//   na wiersz. Koduje wyjście, czyta wejście z limitem długości wiersza i oddawaniem sterowania przy
//   długich seriach oraz rozbiera wiersz wejścia na wynik: wiersz pominięty, wiersz protokołu,
//   aktualizację konfiguracji zmiennych środowiskowych, wiersz porzucony albo błąd krytyczny kończący
//   proces.
// Zależności: klasa `DanacoError` z sektora współdzielonego; typ `ServiceConfig` z modułu progów usługi;
//   typy `InputRow`, `OutputRow` i `UserInputRow` z modułu protokołu sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { DanacoError } from "../shared/index.ts";
import type { ServiceConfig } from "./keys.ts";
import type { InputRow, OutputRow, UserInputRow } from "./protocol.ts";

const LINE_SEPARATORS = /\u2028|\u2029/g;

/**
 * Zamienia separator wiersza Unicode na jego postać ucieczkową w łańcuchu JSON.
 *
 * @param separator Dopasowany separator wiersza Unicode.
 * @returns Postać ucieczkowa separatora.
 */
function escapeSeparator(separator: string): string {
  return separator === "\u2028" ? "\\u2028" : "\\u2029";
}

/**
 * Koduje wiersz wyjścia jako jeden obiekt JSON zakończony znakiem nowego wiersza.
 *
 * Separatory wierszy Unicode są zamieniane na postać ucieczkową, aby zachować format jednego obiektu
 * na wiersz.
 *
 * @param row Wiersz wyjścia protokołu albo rekord pól.
 * @returns Łańcuch JSON wiersza zakończony znakiem nowego wiersza.
 */
function encodeRow(row: OutputRow | Record<string, unknown>): string {
  return JSON.stringify(row).replace(LINE_SEPARATORS, escapeSeparator) + "\n";
}

/** Zapisywacz wierszy wyjścia. Metoda `write` koduje i wysyła wiersz do ujścia strumienia. */
interface RowWriter {
  write(row: OutputRow | Record<string, unknown>): void;
}

/**
 * Tworzy zapisywacz wierszy wyjścia kierujący zakodowane wiersze do zadanego ujścia.
 *
 * @param sink Funkcja przyjmująca zakodowany łańcuch wiersza.
 * @returns Zapisywacz wierszy wyjścia.
 */
function createRowWriter(sink: (text: string) => void): RowWriter {
  return { write: (row) => sink(encodeRow(row)) };
}

const UNSAFE_CHARS = /[\u007F-\u009F\u2028\u2029\p{Cf}]/gu;

/**
 * Zamienia znak na ciąg jego jednostek kodowych w postaci ucieczkowej.
 *
 * @param char Dopasowany znak.
 * @returns Postać ucieczkowa znaku.
 */
function escapeChar(char: string): string {
  return char
    .split("")
    .map((unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"))
    .join("");
}

/**
 * Oczyszcza tekst do postaci bezpiecznej w komunikacie błędu i ogranicza jego długość.
 *
 * @param text Tekst wejściowy.
 * @param maxUnits Maksymalna liczba jednostek kodowych wyniku.
 * @param readLimit Maksymalna liczba znaków odczytywanych z tekstu wejściowego.
 * @returns Oczyszczony i ograniczony tekst.
 */
function sanitize(text: string, maxUnits: number, readLimit: number): string {
  const escaped = text.slice(0, readLimit).replace(UNSAFE_CHARS, escapeChar);
  return escaped.length > maxUnits ? escaped.slice(0, maxUnits) : escaped;
}

/**
 * Przygotowuje skrócony, oczyszczony cytat tekstu na potrzeby komunikatu błędu.
 *
 * Tekst dłuższy od progu jest przycinany i uzupełniany informacją o całkowitej liczbie znaków.
 *
 * @param text Tekst do zacytowania.
 * @param config Progi trybu usługi wyznaczające długość cytatu.
 * @returns Oczyszczony cytat tekstu.
 */
function quote(text: string, config: ServiceConfig): string {
  const clipped = sanitize(text, config.ERROR_SNIPPET_CHARS, 4096);
  if (text.length <= config.ERROR_SNIPPET_CHARS) return clipped;
  return `${clipped}… [${text.length} chars total]`;
}

/**
 * Przygotowuje oczyszczony cytat wartości pola błędu.
 *
 * @param value Wartość pola; wartość nietękstowa jest opisywana zastępczo.
 * @param config Progi trybu usługi wyznaczające długość cytatu.
 * @returns Oczyszczony cytat wartości pola albo opis zastępczy.
 */
function quoteField(value: unknown, config: ServiceConfig): string {
  return typeof value === "string"
    ? sanitize(value, config.ERROR_FIELD_CHARS, 4096)
    : "a non-string error field";
}

/**
 * Buduje komunikat błędu rozbioru wiersza wejścia strumienia.
 *
 * Komunikat zawiera rozpoznany typ wiersza, jego długość oraz nazwę błędu rozbioru.
 *
 * @param line Wiersz wejścia, którego rozbiór się nie powiódł.
 * @param failure Przyczyna niepowodzenia rozbioru.
 * @param config Progi trybu usługi wyznaczające długość rozpoznawanego typu.
 * @returns Komunikat błędu rozbioru.
 */
function describeInputFailure(line: string, failure: unknown, config: ServiceConfig): string {
  const limit = config.ERROR_TYPE_CHARS;
  const pattern = new RegExp(`"type"\\s*:\\s*"([\\w-]{1,${limit}})"`);
  const type = pattern.exec(line)?.[1] ?? "unknown";
  const name = failure instanceof Error ? failure.name : typeof failure;
  return `Error parsing streaming input line (type=${type}, ${line.length} chars): ${name}`;
}

/**
 * Buduje komunikat błędu dla wiersza wejścia przekraczającego limit długości bez znaku nowego wiersza.
 *
 * @param maxChars Limit długości wiersza w znakach.
 * @returns Komunikat błędu o przekroczeniu limitu długości wiersza.
 */
function oversizeLineMessage(maxChars: number): string {
  const megabytes = Math.round(maxChars / 1024 / 1024);
  return (
    `Error: stream-json input carried over ${megabytes}M characters with no newline. Each ` +
    "stream-json message must be a single newline-terminated JSON line: either the producer is " +
    "not newline-terminating its messages, or one message exceeded this budget."
  );
}

/** Komunikat błędu krytycznego dla wiersza żądania sterującego pozbawionego treści żądania. */
const MISSING_REQUEST_MESSAGE = "Error: Missing request on control_request";

/** Komunikat błędu dla aktualizacji konfiguracji zmiennych środowiskowych o niepoprawnych wartościach. */
const ENVIRONMENT_NOT_STRINGS =
  "update_environment_variables: variables must be an object of string values";

/**
 * Wynik rozbioru wiersza wejścia. Warianty opisują wiersz pominięty, wiersz protokołu, aktualizację
 * konfiguracji zmiennych środowiskowych, niepoprawną aktualizację, nieznany typ, wiersz porzucony
 * oraz błąd krytyczny.
 */
type ParsedInput =
  | { kind: "ignored" }
  | { kind: "row"; row: InputRow }
  | { kind: "environment"; variables: Record<string, string>; requestId: string | undefined }
  | { kind: "invalid-environment"; requestId: string | undefined; error: string }
  | { kind: "unknown-type"; description: string }
  | { kind: "dropped"; reason: string }
  | { kind: "fatal"; message: string };

/** Lista rozpoznawanych typów wierszy protokołu przyjmowanych z wejścia. */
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

/**
 * Usuwa znak kolejności bajtów z początku tekstu, gdy występuje.
 *
 * @param text Tekst wejściowy.
 * @returns Tekst pozbawiony początkowego znaku kolejności bajtów.
 */
function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/**
 * Sprawdza, czy wartość jest łańcuchem znaków.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość jest łańcuchem znaków.
 */
function isString(value: unknown): value is string {
  return typeof value === "string";
}

/**
 * Sprawdza, czy wartość jest zwykłym obiektem pól o nazwach łańcuchowych.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość jest obiektem niepustym i nie jest tablicą.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Wyznacza identyfikator żądania wiersza, uwzględniając postać z podkreśleniem oraz postać
 * wielbłądzią. Postać wielbłądzia o wartości późnego powiązania jest pomijana.
 *
 * @param row Wiersz w postaci rekordu pól.
 * @returns Identyfikator żądania albo wartość niezdefiniowana.
 */
function requestIdOf(row: Record<string, unknown>): unknown {
  if ("request_id" in row) return row.request_id;
  const camel = "requestId" in row ? row.requestId : undefined;
  const late = typeof camel === "string" && camel.toLowerCase().startsWith("late-bind-");
  return late ? undefined : camel;
}

/**
 * Ujednolica nazwę pola identyfikatora żądania do postaci z podkreśleniem, gdy występuje wyłącznie
 * postać wielbłądzia.
 *
 * @param row Wiersz w postaci rekordu pól modyfikowany w miejscu.
 */
function renameRequestId(row: Record<string, unknown>): void {
  if (!("requestId" in row) || "request_id" in row) return;
  const id = requestIdOf(row);
  delete row.requestId;
  if (id !== undefined) row.request_id = id;
}

/**
 * Ujednolica nazwy pól identyfikatora żądania w wierszu oraz w jego zagnieżdżonej odpowiedzi.
 *
 * @param row Wiersz wejścia; wartość niebędąca obiektem jest zwracana bez zmian.
 * @returns Wiersz z ujednoliconymi nazwami pól identyfikatora żądania.
 */
function normalizeRequestIds(row: unknown): unknown {
  if (!isPlainObject(row)) return row;
  renameRequestId(row);
  if (isPlainObject(row.response)) renameRequestId(row.response);
  return row;
}

/**
 * Opisuje wartość pola typu wiersza na potrzeby komunikatu o nieznanym typie.
 *
 * @param type Wartość pola typu wiersza.
 * @param config Progi trybu usługi wyznaczające długość cytatu.
 * @returns Opis wartości pola typu wiersza.
 */
function describeType(type: unknown, config: ServiceConfig): string {
  return typeof type === "string" ? quote(type, config) : `(a value of JSON type ${typeof type})`;
}

/**
 * Rozbiera wiersz aktualizacji konfiguracji zmiennych środowiskowych.
 *
 * Aktualizacja jest poprawna wyłącznie wtedy, gdy pole zmiennych jest obiektem o wartościach
 * łańcuchowych; w przeciwnym razie zwracany jest wariant niepoprawnej aktualizacji.
 *
 * @param row Wiersz wejścia w postaci rekordu pól.
 * @returns Wynik rozbioru aktualizacji konfiguracji zmiennych środowiskowych.
 */
function parseEnvironment(row: Record<string, unknown>): ParsedInput {
  const requestId =
    typeof row.request_id === "string" && row.request_id !== "" ? row.request_id : undefined;
  const variables = row.variables;
  const valid = isPlainObject(variables) && Object.values(variables).every(isString);
  if (!valid) return { kind: "invalid-environment", requestId, error: ENVIRONMENT_NOT_STRINGS };
  return { kind: "environment", variables: variables as Record<string, string>, requestId };
}

/**
 * Rozbiera wiersz odpowiedzi sterującej.
 *
 * Wiersz z niepoprawną treścią odpowiedzi jest porzucany.
 *
 * @param row Wiersz wejścia w postaci rekordu pól.
 * @returns Wynik rozbioru odpowiedzi sterującej.
 */
function parseControlResponse(row: Record<string, unknown>): ParsedInput {
  if (!isPlainObject(row.response)) {
    return { kind: "dropped", reason: "dropped control_response with malformed response payload" };
  }
  return { kind: "row", row: row as unknown as InputRow };
}

/**
 * Rozbiera wiersz wiadomości użytkownika.
 *
 * Wiadomość o roli innej niż użytkownik skutkuje błędem krytycznym.
 *
 * @param row Wiersz wejścia w postaci rekordu pól.
 * @param config Progi trybu usługi wyznaczające długość cytatu.
 * @returns Wynik rozbioru wiersza wiadomości użytkownika.
 */
function parseUser(row: Record<string, unknown>, config: ServiceConfig): ParsedInput {
  const message = isPlainObject(row.message) ? row.message : undefined;
  if (message?.role !== "user") {
    const shown = quote(String(message?.role), config);
    return { kind: "fatal", message: `Error: Expected message role 'user', got '${shown}'` };
  }
  return { kind: "row", row: row as unknown as UserInputRow };
}

/**
 * Rozbiera wiersz o rozpoznanym typie protokołu.
 *
 * Żądanie sterujące bez treści skutkuje błędem krytycznym, a żądanie anulowania bez identyfikatora
 * jest pomijane.
 *
 * @param type Rozpoznany typ wiersza.
 * @param row Wiersz wejścia w postaci rekordu pól.
 * @param config Progi trybu usługi wyznaczające długość cytatu.
 * @returns Wynik rozbioru wiersza o rozpoznanym typie.
 */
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

/**
 * Buduje wynik rozbioru oznaczający błąd krytyczny kończący proces.
 *
 * @param message Komunikat błędu krytycznego.
 * @returns Wynik rozbioru o wariancie błędu krytycznego.
 */
function fatal(message: string): ParsedInput {
  return { kind: "fatal", message };
}

/**
 * Rozbiera pojedynczy wiersz wejścia strumienia na wynik rozbioru.
 *
 * Wiersz pusty oraz wiersz podtrzymania połączenia są pomijane; aktualizacja konfiguracji zmiennych
 * środowiskowych i odpowiedź sterująca mają osobny rozbiór; typ nierozpoznany skutkuje wariantem
 * nieznanego typu, a błąd rozbioru JSON błędem krytycznym.
 *
 * @param line Wiersz wejścia strumienia.
 * @param config Progi trybu usługi wyznaczające długości cytatów i typów.
 * @returns Wynik rozbioru wiersza wejścia.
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

/** Źródło wejścia strumienia dostarczające fragmenty tekstu albo bajtów. */
type InputSource = AsyncIterable<string | Uint8Array>;

/**
 * Oddaje sterowanie pętli zdarzeń na jeden cykl.
 *
 * @returns Obietnica spełniana po oddaniu sterowania.
 */
function yieldTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** Opcje czytnika wejścia. Pole `yieldTurn` pozwala zastąpić sposób oddawania sterowania. */
interface ReaderOptions {
  yieldTurn?: () => Promise<void>;
}

/** Błąd krytyczny czytnika wejścia strumienia trybu usługi kończący odczyt. */
class InputFatalError extends DanacoError {
  constructor(message: string) {
    super("ERR_SERVICE_INPUT", message);
  }
}

/**
 * Czyta wejście strumienia i udostępnia kolejne wiersze zakończone znakiem nowego wiersza.
 *
 * Przy długich seriach wierszy sterowanie jest oddawane pętli zdarzeń zgodnie z progami serii.
 * Przekroczenie limitu długości wiersza bez znaku nowego wiersza kończy odczyt błędem krytycznym.
 * Po wyczerpaniu źródła pozostała zawartość bufora jest udostępniana jako ostatni wiersz.
 *
 * @param input Źródło wejścia strumienia.
 * @param config Progi trybu usługi wyznaczające granice serii i długości wiersza.
 * @param options Opcje czytnika, w tym sposób oddawania sterowania.
 * @returns Generator asynchroniczny kolejnych wierszy wejścia.
 * @throws InputFatalError, gdy wiersz przekroczy limit długości bez znaku nowego wiersza.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
