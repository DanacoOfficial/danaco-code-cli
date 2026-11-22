// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: update/errors.
// Odpowiedzialność: definiuje jednolitą taksonomię błędów samoaktualizacji pliku wykonywalnego,
//   aby każda warstwa sektora zgłaszała awarię w stałym kształcie z kodem maszynowym.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

/** Stałe kody maszynowe błędów sektora aktualizacji. */
type UpdateErrorCode =
  | "ERR_UPDATE_NO_SOURCE"
  | "ERR_UPDATE_INSECURE_SOURCE"
  | "ERR_UPDATE_INVALID_URL"
  | "ERR_UPDATE_FETCH_FAILED"
  | "ERR_UPDATE_MANIFEST_INVALID"
  | "ERR_UPDATE_NO_TRUSTED_KEY"
  | "ERR_UPDATE_KEY_MISMATCH"
  | "ERR_UPDATE_SIGNATURE_INVALID"
  | "ERR_UPDATE_NO_ARTIFACT"
  | "ERR_UPDATE_DOWNLOAD_FAILED"
  | "ERR_UPDATE_SIZE_MISMATCH"
  | "ERR_UPDATE_CHECKSUM_MISMATCH"
  | "ERR_UPDATE_NOT_STANDALONE"
  | "ERR_UPDATE_REPLACE_FAILED"
  | "ERR_UPDATE_HEALTH_CHECK_FAILED";

/**
 * Bazowy błąd sektora aktualizacji. Każdy błąd niesie stabilny kod maszynowy w polu `code`,
 * dzięki czemu warstwa wywołująca rozpoznaje rodzaj awarii bez analizy treści komunikatu.
 */
class UpdateError extends Error {
  readonly code: UpdateErrorCode;
  /**
   * @param code Stabilny identyfikator rodzaju błędu w formacie `ERR_UPDATE_*`.
   * @param message Pełny komunikat opisujący przyczynę w rejestrze formalnym.
   * @param options Opcjonalna przyczyna źródłowa zachowywana w polu `cause`.
   */
  constructor(code: UpdateErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UpdateError";
    this.code = code;
  }
}

/**
 * Błąd podmiany pliku wykonywalnego, który niesie informację o wyniku próby wycofania.
 * Pole `rolledBack` ma wartość prawdziwą, gdy poprzednia wersja pliku została przywrócona.
 */
class ReplaceError extends UpdateError {
  readonly rolledBack: boolean;
  /**
   * @param code Kod błędu: podmiana albo kontrola działania nowej wersji.
   * @param message Pełny komunikat opisujący przyczynę.
   * @param rolledBack Informacja, czy poprzednia wersja została przywrócona.
   * @param options Opcjonalna przyczyna źródłowa.
   */
  constructor(
    code: "ERR_UPDATE_REPLACE_FAILED" | "ERR_UPDATE_HEALTH_CHECK_FAILED",
    message: string,
    rolledBack: boolean,
    options?: { cause?: unknown },
  ) {
    super(code, message, options);
    this.name = "ReplaceError";
    this.rolledBack = rolledBack;
  }
}

/**
 * Rozstrzyga, czy podana wartość jest błędem sektora aktualizacji.
 *
 * @param value Dowolna wartość, najczęściej przechwycony wyjątek.
 * @returns Prawda, gdy wartość jest instancją klasy {@link UpdateError}.
 */
function isUpdateError(value: unknown): value is UpdateError {
  return value instanceof UpdateError;
}

export { UpdateError, ReplaceError, isUpdateError };
export type { UpdateErrorCode };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
