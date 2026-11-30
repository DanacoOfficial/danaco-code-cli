// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: log (sektor SDK Danaco Code).
// Odpowiedzialność: moduł definiuje interfejs dziennika potoku API, poziomy logowania, maskowanie
//   nagłówków zawierających sekrety oraz identyfikatory wpisów dziennika.
// Zależności: brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.

/** Interfejs dziennika z metodami poziomów błędu, ostrzeżenia, informacji i diagnostyki. */
interface Logger {
  error(message: string, ...rest: unknown[]): void;
  warn(message: string, ...rest: unknown[]): void;
  info(message: string, ...rest: unknown[]): void;
  debug(message: string, ...rest: unknown[]): void;
}

/** Poziomy dziennika; `off` wyłącza wszystko. */
const LOG_LEVELS = { off: 0, error: 200, warn: 300, info: 400, debug: 500 } as const;

/** Nazwa poziomu dziennika. */
type LogLevel = keyof typeof LOG_LEVELS;

/** Domyślny poziom dziennika klienta. */
const DEFAULT_LOG_LEVEL: LogLevel = "warn";

/** Sprawdza nazwę poziomu; nieznana wartość jest zgłaszana ostrzeżeniem i daje `undefined`. */
function resolveLogLevel(value: string | undefined, source: string, logger: Logger | undefined): LogLevel | undefined {
  if (!value) return undefined;
  if (Object.hasOwn(LOG_LEVELS, value)) return value as LogLevel;
  logger?.warn(`${source} was set to ${JSON.stringify(value)}, expected one of ${JSON.stringify(Object.keys(LOG_LEVELS))}`);
  return undefined;
}

/** Dziennik o pustych metodach, stosowany przy braku dziennika skonfigurowanego. */
const noopLogger: Logger = { error() {}, warn() {}, info() {}, debug() {} };

/** Zwraca logger z pustymi metodami poniżej progu; brak loggera albo poziom `off` daje logger pusty. */
function leveledLogger(logger: Logger | undefined, level: LogLevel): Logger {
  if (!logger || level === "off") return noopLogger;
  const threshold = LOG_LEVELS[level];
  const pick = (name: LogLevel): Logger["debug"] =>
    LOG_LEVELS[name] > threshold ? () => {} : logger[name as Exclude<LogLevel, "off">].bind(logger);
  return { error: pick("error"), warn: pick("warn"), info: pick("info"), debug: pick("debug") };
}

/** Nazwy nagłówków zawierających dane poufne, których wartości są maskowane w dziennikach. */
const SECRET_HEADER_NAMES: ReadonlySet<string> = new Set(["authorization", "api-key", "x-api-key", "cookie", "set-cookie"]);

/** Zwraca kopię nagłówków, w której wartości nagłówków poufnych są zamaskowane. */
function maskHeaders(headers: Record<string, string> | Headers | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  const entries = headers instanceof Headers ? [...headers.entries()] : Object.entries(headers);
  for (const [name, value] of entries) result[name] = SECRET_HEADER_NAMES.has(name.toLowerCase()) ? "***" : value;
  return result;
}

/** Identyfikator wpisu: `log_` i sześć cyfr szesnastkowych z liczby losowej. */
function requestLogId(random: () => number = Math.random): string {
  return "log_" + ((random() * 16777216) | 0).toString(16).padStart(6, "0");
}

/**
 * Zwraca przyrostek komunikatu dziennika wskazujący identyfikator żądania ponawianego albo pusty
 * tekst.
 */
function retryOfSuffix(retryOfRequestLogId: string | undefined): string {
  return retryOfRequestLogId ? `, retryOf: ${retryOfRequestLogId}` : "";
}

/** Dokleja do prefiksu dziennika nagłówki `request-id` i `anthropic-workspace-id` w kolejności alfabetycznej. */
function correlationSuffix(headers: Headers): string {
  let suffix = "";
  for (const [name, value] of headers.entries())
    if (name === "request-id" || name === "anthropic-workspace-id") suffix += `, ${name}: ${JSON.stringify(value)}`;
  return suffix;
}

export type { Logger, LogLevel };
export {
  LOG_LEVELS,
  DEFAULT_LOG_LEVEL,
  SECRET_HEADER_NAMES,
  noopLogger,
  resolveLogLevel,
  leveledLogger,
  maskHeaders,
  requestLogId,
  retryOfSuffix,
  correlationSuffix,
};

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
