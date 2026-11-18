// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł błędów rdzenia. Odpowiada za hierarchię błędów sektora: błąd bazowy z kodem, naruszenie
// inwariantu store'a, niezgodność przy odtwarzaniu migawki, wycofanie sagi i nieznany store.
import { DanacoError } from "../shared/index.ts";

// --- Błąd bazowy rdzenia i błędy szczegółowe ---
class CoreError extends DanacoError {
  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(code, message, options);
    this.name = "CoreError";
  }
}

class InvariantViolation extends CoreError {
  readonly storeId: string;
  constructor(storeId: string, message: string) {
    super("ERR_CORE_INVARIANT", message);
    this.name = "InvariantViolation";
    this.storeId = storeId;
  }
}

class RestoreMismatch extends CoreError {
  constructor(message: string, options?: { cause?: unknown }) {
    super("ERR_CORE_RESTORE", message, options);
    this.name = "RestoreMismatch";
  }
}

class SagaRolledBack extends CoreError {
  readonly sagaId: string;
  constructor(sagaId: string, message: string, options?: { cause?: unknown }) {
    super("ERR_CORE_SAGA_ROLLBACK", message, options);
    this.name = "SagaRolledBack";
    this.sagaId = sagaId;
  }
}

class UnknownStore extends CoreError {
  constructor(storeId: string) {
    super("ERR_CORE_UNKNOWN_STORE", `Unknown store: ${storeId}`);
    this.name = "UnknownStore";
  }
}

export { CoreError, InvariantViolation, RestoreMismatch, SagaRolledBack, UnknownStore };
