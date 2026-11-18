// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł normalizacji błędów. Odpowiada za zamianę dowolnej rzuconej wartości na obiekt Error
// z zachowaniem stosu, przyczyny i nazwy, tak jak robi to klient pierwowzoru.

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
 * przez konstruktor Error.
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

/** Zwraca komunikat błędu albo tekstową postać dowolnej wartości. */
function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}

export { normalizeError, errorMessage, hasErrorTag };
