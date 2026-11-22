// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: error-normalize (sektor SDK Danaco Code).
// Odpowiedzialność: moduł normalizuje rzuconą wartość do obiektu Error, rozpoznaje przerwania oraz
//   kody systemowe i przeszukuje łańcuch przyczyn błędu.
// Zależności: brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.

/**
 * Sprawdza, czy obiekt ma znacznik błędu lub wyjątku środowiska, także gdy pochodzi z innego
 * obszaru wykonania.
 */
function hasErrorTag(value: object): boolean {
  const tag = Object.prototype.toString.call(value);
  return tag === "[object Error]" || tag === "[object DOMException]";
}

/** Normalizuje rzuconą wartość do Error; inny obiekt staje się komunikatem JSON. */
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

/**
 * Zwraca wartość, jeżeli jest błędem, a w przeciwnym razie tworzy błąd z jej tekstowej postaci.
 */
function toErrorStrict(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** Zwraca komunikat błędu albo tekstową postać wartości niebędącej błędem. */
function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}

/** Rozpoznaje przerwanie: obiekt o nazwie `AbortError` albo z komunikatem `FetchRequestCanceledException`. */
function isAbortLike(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as { name?: unknown; message?: unknown };
  return record.name === "AbortError" || String(record.message ?? "").includes("FetchRequestCanceledException");
}

/** Rozpoznaje anulowanie: Error o nazwie `AbortError` albo z flagą `__CANCEL__`; wyjątek daje fałsz. */
function isCancellation(value: unknown): boolean {
  try {
    return value instanceof Error && (value.name === "AbortError" || ("__CANCEL__" in value && Boolean((value as { __CANCEL__?: unknown }).__CANCEL__)));
  } catch {
    return false;
  }
}

/** Zwraca tekstowy kod błędu systemowego albo `undefined`, gdy wartość go nie zawiera. */
function errorCode(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const code = (value as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

/** Zwraca kod systemowy (`E…`, `UNKNOWN`, `Unknown system error…`) albo `undefined`. */
function systemErrorCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return /^E[A-Z0-9]+$/.test(value) || value === "UNKNOWN" || value.startsWith("Unknown system error") ? value : undefined;
}

/** Kody błędów oznaczające brak miejsca na dysku albo przekroczenie przydziału. */
const DISK_FULL_CODES: ReadonlySet<string> = new Set(["ENOSPC", "EDQUOT"]);

/** Sprawdza, czy błąd oznacza brak miejsca na dysku albo przekroczenie przydziału. */
function isDiskFull(value: unknown): boolean {
  const code = errorCode(value);
  return code !== undefined && DISK_FULL_CODES.has(code);
}

/**
 * Sprawdza, czy status odpowiedzi jest trwałym błędem klienta, którego ponowienie nie ma sensu;
 * statusy 408, 409 i 429 są wyłączone.
 */
function isPermanentClientStatus(status: number | undefined): boolean {
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429;
}

/** Zwraca pierwszy błąd łańcucha przyczyn spełniający predykat; nie-Error przerywa szukanie. */
function findCause(error: unknown, predicate: (candidate: Error) => boolean, depth = 5): Error | undefined {
  let current: unknown = error;
  for (let step = 0; step < depth; step += 1) {
    if (!(current instanceof Error)) return undefined;
    if (predicate(current)) return current;
    current = current.cause;
  }
  return undefined;
}

/** Składa tekst błędu ze stosem; pierwszy wiersz stosu będący samą nazwą jest zastępowany nagłówkiem. */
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
