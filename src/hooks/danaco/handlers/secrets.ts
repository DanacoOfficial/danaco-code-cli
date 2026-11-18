// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanego handlera sekretów Danaco (odpowiednik `danaco-secrets-hook`). Odpowiada za
// wykaz dostępnych kluczy bez wartości oraz za redakcję wartości sekretów w tekście. Zachowanie
// odtworzone z dokumentacji i z obserwowanego kontraktu, nie z kodu usługi.

// --- Wykaz kluczy i redakcja wartości ---
import { context } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/** Składa wykaz dostępnych kluczy (same nazwy, posortowane), bez ujawniania wartości. */
function secretsListing(keyNames: readonly string[]): DanacoHookOutcome {
  const names = [...keyNames].sort();
  const notice =
    names.length === 0
      ? "[DANACO_SECRETS_NOTICE] No keys are available in this session."
      : `[DANACO_SECRETS_NOTICE] Available keys (names only, no values): ${names.join(", ")}.`;
  return context(notice);
}

/** Zastępuje wartość sekretu znacznikiem długości; token nigdy nie trafia do wyjścia. */
function redactSecrets(text: string, secretValues: readonly string[]): string {
  let output = text;
  for (const value of secretValues) {
    if (value.length === 0) continue;
    output = output.split(value).join(`[REDACTED:${value.length}]`);
  }
  return output;
}

export { secretsListing, redactSecrets };
