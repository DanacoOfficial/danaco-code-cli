// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: errors (sektor core Danaco Code).
// Odpowiedzialność: moduł definiuje hierarchię klas błędów rdzenia sesji opatrzonych kodami
//   maszynowymi. Reprezentuje naruszenie niezmienników magazynu, niezgodność wykrytą przy
//   przywracaniu obrazu, wycofanie transakcji typu saga oraz odwołanie do nieznanego magazynu.
// Zależności: klasa bazowa `DanacoError` z sektora współdzielonego, która przechowuje kod błędu
//   oraz opcjonalną przyczynę.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { DanacoError } from "../shared/index.ts";

/**
 * Klasa bazowa wszystkich błędów sektora core. Przypisuje kod maszynowy oraz komunikat i ustala
 * nazwę błędu na potrzeby diagnostyki.
 *
 * @param code Kod maszynowy błędu.
 * @param message Komunikat opisujący przyczynę błędu.
 * @param options Opcje dodatkowe; pole `cause` przenosi błąd źródłowy.
 */
class CoreError extends DanacoError {
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(code, message, options);
    this.name = "CoreError";
  }
}

/**
 * Błąd zgłaszany, gdy stan magazynu narusza zadeklarowany niezmiennik. Niesie identyfikator
 * magazynu, w którym naruszenie wykryto, oraz ustala kod maszynowy `ERR_CORE_INVARIANT`.
 *
 * @param storeId Identyfikator magazynu, którego niezmiennik został naruszony.
 * @param message Komunikat opisujący naruszony niezmiennik.
 */
class InvariantViolation extends CoreError {
  readonly storeId: string;
  constructor(storeId: string, message: string) {
    super("ERR_CORE_INVARIANT", message);
    this.name = "InvariantViolation";
    this.storeId = storeId;
  }
}

/**
 * Błąd zgłaszany, gdy dane odczytane przy przywracaniu obrazu nie zgadzają się z oczekiwanym
 * skrótem lub strukturą. Ustala kod maszynowy `ERR_CORE_RESTORE`.
 *
 * @param message Komunikat opisujący wykrytą niezgodność.
 * @param options Opcje dodatkowe; pole `cause` przenosi błąd źródłowy.
 */
class RestoreMismatch extends CoreError {
  constructor(message: string, options?: { cause?: unknown }) {
    super("ERR_CORE_RESTORE", message, options);
    this.name = "RestoreMismatch";
  }
}

/**
 * Błąd zgłaszany po wycofaniu transakcji typu saga. Niesie identyfikator sagi oraz ustala kod
 * maszynowy `ERR_CORE_SAGA_ROLLBACK`.
 *
 * @param sagaId Identyfikator wycofanej sagi.
 * @param message Komunikat opisujący przyczynę wycofania.
 * @param options Opcje dodatkowe; pole `cause` przenosi błąd źródłowy.
 */
class SagaRolledBack extends CoreError {
  readonly sagaId: string;
  constructor(sagaId: string, message: string, options?: { cause?: unknown }) {
    super("ERR_CORE_SAGA_ROLLBACK", message, options);
    this.name = "SagaRolledBack";
    this.sagaId = sagaId;
  }
}

/**
 * Błąd zgłaszany przy odwołaniu do magazynu, który nie jest zarejestrowany. Ustala kod maszynowy
 * `ERR_CORE_UNKNOWN_STORE` oraz komunikat wskazujący nieznany identyfikator.
 *
 * @param storeId Identyfikator nieznanego magazynu.
 */
class UnknownStore extends CoreError {
  constructor(storeId: string) {
    super("ERR_CORE_UNKNOWN_STORE", `Unknown store: ${storeId}`);
    this.name = "UnknownStore";
  }
}

export { CoreError, InvariantViolation, RestoreMismatch, SagaRolledBack, UnknownStore };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
