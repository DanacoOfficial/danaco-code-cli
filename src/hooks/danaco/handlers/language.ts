// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanego handlera języka Danaco (odpowiednik `danaco-language-hook`). Odpowiada za
// wymóg języka polskiego oraz listę określeń zakazanych. Zachowanie odtworzone z dokumentacji
// i z obserwowanego kontraktu, nie z kodu usługi.

// --- Wykrycie określeń zakazanych ---
import { allow, deny } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/**
 * Odmawia, gdy tekst zawiera którekolwiek z określeń zakazanych (bez względu na wielkość).
 * Zwraca w komunikacie pierwsze trafione określenie. Pusta lista przepuszcza każdy tekst.
 */
function languagePolicy(text: string, forbidden: readonly string[]): DanacoHookOutcome {
  const lower = text.toLowerCase();
  const hit = forbidden.find((term) => term.length > 0 && lower.includes(term.toLowerCase()));
  if (hit === undefined) return allow();
  const notice = `[DANACO_LANG_NOTICE] Forbidden term detected: "${hit}". Respond in Polish and drop forbidden terms.`;
  return deny(notice, "forbidden term");
}

export { languagePolicy };
