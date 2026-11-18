// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł normalizacji błędów. Odpowiada za zamianę dowolnej rzuconej wartości na obiekt Error
// z zachowaniem stosu, przyczyny i nazwy, rozpoznanie przerwania i anulowania, odczyt kodów
// systemowych, klasyfikację statusów trwałych oraz przeszukiwanie łańcucha przyczyn.

// --- Zamiana wartości nieznanego typu na Error ---
/** Zwraca prawdę dla wartości o znaczniku `[object Error]` albo `[object DOMException]`. */
function hasErrorTag(value: object): boolean {
  const tag = Object.prototype.toString.call(value);
  return tag === "[object Error]" || tag === "[object DOMException]";
}

/**
 * Normalizuje rzuconą wartość do Error. Instancja Error wraca bez zmian; obiekt o znaczniku
 * Error/DOMException jest kopiowany z komunikatem, przyczyną, stosem i nazwą; inny obiekt staje
 * się komunikatem JSON (gdy serializacja się nie uda — koercją do tekstu); prymitywy przechodzą
 * przez konstruktor Error. Dla Symbol i obiektów bez toString konstruktor rzuca TypeError.
 */
function normalizeError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === "object" && value !== null) {
    try {
      if (hasErrorTag(value)) {
        const source = value as { message?: string; cause?: unknown; stack?: string; name?: string };
        const copy = new Error(source.message, source.cause ? { cause: source.cause } : {});
        if (source.stack) copy.stack = source.stack;
        if (source.cause && !copy.cause) copy.cause = source.cause;
        if (source.name) copy.name = source.name;
        return copy;
      }
    } catch {}
    try {
      return new Error(JSON.stringify(value));
    } catch {}
  }
  return new Error(value as string);
}

/** Zwraca Error bez serializacji: instancja Error bez zmian, inna wartość przez `String`. */
function toErrorStrict(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** Zwraca komunikat błędu albo tekstową postać dowolnej wartości. */
function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}

// --- Przerwanie i anulowanie ---
/**
 * Rozpoznaje przerwanie jak klient pierwowzoru: obiekt (także zwykły) o nazwie `AbortError` albo
 * z komunikatem zawierającym `FetchRequestCanceledException`.
 */
function isAbortLike(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as { name?: unknown; message?: unknown };
  return record.name === "AbortError" || String(record.message ?? "").includes("FetchRequestCanceledException");
}

/**
 * Rozpoznaje anulowanie w konwencji aplikacji: instancja Error o nazwie `AbortError` albo z
 * prawdziwą flagą `__CANCEL__`; zwykłe obiekty nie są anulowaniem; każdy wyjątek daje fałsz.
 */
function isCancellation(value: unknown): boolean {
  try {
    return value instanceof Error && (value.name === "AbortError" || ("__CANCEL__" in value && Boolean((value as { __CANCEL__?: unknown }).__CANCEL__)));
  } catch {
    return false;
  }
}

// --- Kody błędów i statusy ---
/** Zwraca pole `code` błędu, gdy jest napisem; inaczej `undefined`. */
function errorCode(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const code = (value as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

/**
 * Zwraca kod systemowy w postaci `E[A-Z0-9]+` albo napis `UNKNOWN` / `Unknown system error…`;
 * inne wartości dają `undefined`.
 */
function systemErrorCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return /^E[A-Z0-9]+$/.test(value) || value === "UNKNOWN" || value.startsWith("Unknown system error") ? value : undefined;
}

/** Kody oznaczające brak miejsca na dysku albo wyczerpany limit. */
const DISK_FULL_CODES: ReadonlySet<string> = new Set(["ENOSPC", "EDQUOT"]);

/** Zwraca prawdę dla błędu braku miejsca na dysku. */
function isDiskFull(value: unknown): boolean {
  const code = errorCode(value);
  return code !== undefined && DISK_FULL_CODES.has(code);
}

/** Zwraca prawdę dla statusu trwałego błędu klienta: 400–499 poza 408, 409 i 429. */
function isPermanentClientStatus(status: number | undefined): boolean {
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429;
}

/**
 * Przeszukuje łańcuch przyczyn (najwyżej `depth` kroków, domyślnie 5): zwraca pierwszy błąd
 * spełniający predykat; element niebędący Error przerywa szukanie.
 */
function findCause(error: unknown, predicate: (candidate: Error) => boolean, depth = 5): Error | undefined {
  let current: unknown = error;
  for (let step = 0; step < depth; step += 1) {
    if (!(current instanceof Error)) return undefined;
    if (predicate(current)) return current;
    current = current.cause;
  }
  return undefined;
}

/**
 * Składa tekst błędu ze stosem: nagłówek `nazwa: komunikat` (sam `nazwa` przy pustym
 * komunikacie); stos zaczynający się od nagłówka wraca bez zmian; w przeciwnym razie pierwszy
 * wiersz stosu jest odrzucany tylko, gdy to sama nazwa albo nazwa z dwukropkiem.
 */
function formatErrorWithStack(error: Error): string {
  const header = error.message ? `${error.name}: ${error.message}` : error.name;
  if (!error.stack) return header;
  if (error.stack.startsWith(header)) return error.stack;
  const lines = error.stack.split("\n");
  const first = lines[0] ?? "";
  const rest = first === error.name || first.startsWith(`${error.name}:`) ? lines.slice(1) : lines;
  return [header, ...rest].join("\n");
}

export {
  hasErrorTag,
  normalizeError,
  toErrorStrict,
  errorMessage,
  isAbortLike,
  isCancellation,
  errorCode,
  systemErrorCode,
  isDiskFull,
  isPermanentClientStatus,
  findCause,
  formatErrorWithStack,
  DISK_FULL_CODES,
};
