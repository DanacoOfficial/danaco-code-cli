// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł logowania potoku API. Odpowiada za poziomy logów, wybór poziomu z opcji albo zmiennej
// środowiska, maskowanie nagłówków sekretnych oraz identyfikatory żądań w dzienniku. Token nigdy
// nie trafia do logu.

// --- Kontrakt loggera i poziomy ---
/** Cztery metody dziennika; każda przyjmuje komunikat i opcjonalne pola dodatkowe. */
interface Logger {
  error(message: string, ...rest: unknown[]): void;
  warn(message: string, ...rest: unknown[]): void;
  info(message: string, ...rest: unknown[]): void;
  debug(message: string, ...rest: unknown[]): void;
}

/** Poziomy dziennika; `off` wyłącza wszystko, wyższa liczba oznacza więcej szczegółów. */
const LOG_LEVELS = { off: 0, error: 200, warn: 300, info: 400, debug: 500 } as const;

/** Nazwa poziomu dziennika. */
type LogLevel = keyof typeof LOG_LEVELS;

/** Poziom przyjmowany, gdy nie ustawiono żadnego. */
const DEFAULT_LOG_LEVEL: LogLevel = "warn";

// --- Wybór poziomu i filtrowanie metod ---
/**
 * Sprawdza nazwę poziomu. Pusta wartość daje `undefined`, znana wraca bez zmian, nieznana zostaje
 * zgłoszona ostrzeżeniem (jeśli jest logger) i również daje `undefined`.
 */
function resolveLogLevel(value: string | undefined, source: string, logger: Logger | undefined): LogLevel | undefined {
  if (!value) return undefined;
  if (value in LOG_LEVELS) return value as LogLevel;
  logger?.warn(`${source} was set to ${JSON.stringify(value)}, expected one of ${JSON.stringify(Object.keys(LOG_LEVELS))}`);
  return undefined;
}

/** Logger pomijający wszystko; używany, gdy wybrany poziom nie obejmuje danej metody. */
const noopLogger: Logger = { error() {}, warn() {}, info() {}, debug() {} };

/**
 * Zwraca logger, którego metody poniżej progu są puste, a pozostałe związane z oryginałem.
 * Brak loggera albo poziom `off` daje logger pusty.
 */
function leveledLogger(logger: Logger | undefined, level: LogLevel): Logger {
  if (!logger || level === "off") return noopLogger;
  const threshold = LOG_LEVELS[level];
  const pick = (name: LogLevel): Logger["debug"] =>
    LOG_LEVELS[name] > threshold ? () => {} : logger[name as Exclude<LogLevel, "off">].bind(logger);
  return { error: pick("error"), warn: pick("warn"), info: pick("info"), debug: pick("debug") };
}

// --- Maskowanie i identyfikatory żądań ---
/** Nazwy nagłówków, których wartości w dzienniku są zastępowane trzema gwiazdkami. */
const SECRET_HEADER_NAMES: ReadonlySet<string> = new Set(["authorization", "api-key", "x-api-key", "cookie", "set-cookie"]);

/**
 * Zwraca kopię nagłówków z zamaskowanymi wartościami sekretnymi; nazwy porównywane bez
 * rozróżniania wielkości liter.
 */
function maskHeaders(headers: Record<string, string> | Headers | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  const entries = headers instanceof Headers ? [...headers.entries()] : Object.entries(headers);
  for (const [name, value] of entries) result[name] = SECRET_HEADER_NAMES.has(name.toLowerCase()) ? "***" : value;
  return result;
}

/**
 * Buduje identyfikator wpisu dziennika: przedrostek `log_` i sześć szesnastkowych cyfr z losowej
 * liczby poniżej 16777216, dopełnionych zerami.
 */
function requestLogId(random: () => number = Math.random): string {
  return "log_" + ((random() * 16777216) | 0).toString(16).padStart(6, "0");
}

/** Składa dopisek `, retryOf: <id>` dla ponowienia albo pusty napis dla pierwszej próby. */
function retryOfSuffix(retryOfRequestLogId: string | undefined): string {
  return retryOfRequestLogId ? `, retryOf: ${retryOfRequestLogId}` : "";
}

/**
 * Dokleja do prefiksu dziennika nagłówki `request-id` i `anthropic-workspace-id` w kolejności
 * iteracji obiektu Headers (alfabetycznej), każdy jako `, nazwa: "wartość"`.
 */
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
