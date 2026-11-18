// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanego handlera katalogu Danaco (odpowiednik `danaco-directory-hook`). Odpowiada za
// reakcję na zmianę katalogu roboczego. Podstawa: rejestracja pod `CwdChanged`; komunikat własny.

// --- Reakcja na zmianę katalogu roboczego ---
import { allow, context } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/**
 * Bez zmiany katalogu przepuszcza; przy zmianie zwraca kontekst z poprzednim i nowym katalogiem.
 */
function directoryChange(previous: string, current: string): DanacoHookOutcome {
  if (previous === current) return allow();
  return context(`[DANACO_SESSION_NOTICE] Working directory changed from ${previous} to ${current}.`);
}

export { directoryChange };
