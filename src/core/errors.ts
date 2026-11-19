// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Błędy rdzenia sesji z kodami maszynowymi: naruszenie niezmienników, niezgodność przywracania,
// wycofanie sagi oraz nieznany magazyn.

import { DanacoError } from "../shared/index.ts";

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
