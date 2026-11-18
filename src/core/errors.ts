// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł błędów rdzenia. Odpowiada za hierarchię błędów sektora: błąd bazowy z kodem, naruszenie
// inwariantu store'a, niezgodność przy odtwarzaniu migawki, wycofanie sagi i nieznany store.
import { DanacoError } from "../shared/index.ts";

// --- Błąd bazowy rdzenia i błędy szczegółowe ---
/**
 * Błąd bazowy sektora rdzenia. Nosi kod `ERR_CORE_*` i opcjonalną przyczynę; wszystkie błędy
 * rdzenia dziedziczą po nim, dzięki czemu da się je odróżnić od błędów innych sektorów.
 */
class CoreError extends DanacoError {
  /**
   * Ustawia kod, komunikat i przyczynę; nazwa błędu to `CoreError`.
   */
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(code, message, options);
    this.name = "CoreError";
  }
}

/**
 * Naruszenie inwariantu store'a wykryte po wykonaniu komendy. Pole `storeId` wskazuje store,
 * którego kontrola się nie powiodła; komunikat zbiera wszystkie złamane warunki.
 */
class InvariantViolation extends CoreError {
  readonly storeId: string;
  /**
   * Zapisuje identyfikator store'a i komunikat z listą naruszeń pod kodem `ERR_CORE_INVARIANT`.
   */
  constructor(storeId: string, message: string) {
    super("ERR_CORE_INVARIANT", message);
    this.name = "InvariantViolation";
    this.storeId = storeId;
  }
}

/**
 * Niezgodność przy odtwarzaniu migawki: wersja schematu lub zawartość nie pasuje do store'a.
 * Przyczyna zachowana w `cause`.
 */
class RestoreMismatch extends CoreError {
  /**
   * Zapisuje komunikat i przyczynę pod kodem `ERR_CORE_RESTORE`.
   */
  constructor(message: string, options?: { cause?: unknown }) {
    super("ERR_CORE_RESTORE", message, options);
    this.name = "RestoreMismatch";
  }
}

/**
 * Wycofanie transakcji wielostorowej. Pole `sagaId` identyfikuje sagę, której zdarzenia zostały
 * cofnięte do bariery sprzed komendy.
 */
class SagaRolledBack extends CoreError {
  readonly sagaId: string;
  /**
   * Zapisuje identyfikator sagi, komunikat i przyczynę pod kodem `ERR_CORE_SAGA_ROLLBACK`.
   */
  constructor(sagaId: string, message: string, options?: { cause?: unknown }) {
    super("ERR_CORE_SAGA_ROLLBACK", message, options);
    this.name = "SagaRolledBack";
    this.sagaId = sagaId;
  }
}

/**
 * Odwołanie do store'a, który nie został zarejestrowany w rdzeniu; komunikat podaje żądany
 * identyfikator.
 */
class UnknownStore extends CoreError {
  /**
   * Buduje komunikat z żądanym identyfikatorem store'a pod kodem `ERR_CORE_UNKNOWN_STORE`.
   */
  constructor(storeId: string) {
    super("ERR_CORE_UNKNOWN_STORE", `Unknown store: ${storeId}`);
    this.name = "UnknownStore";
  }
}

export { CoreError, InvariantViolation, RestoreMismatch, SagaRolledBack, UnknownStore };
