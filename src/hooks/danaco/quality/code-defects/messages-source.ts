// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł źródła komunikatów wykrywacza wad kodowania. Odpowiada za katalog komunikatów zbudowany
// z danych wbudowanych w silnik; osobny moduł danych rozdziela te treści od kopii `messages.json`
// serwera.

import { HookMessages } from "../../messages.ts";
import { CODE_DEFECTS_MESSAGES } from "./messages-data.ts";

// --- Katalog komunikatów ---
/** Zwraca katalog komunikatów wykrywacza zbudowany z danych wbudowanych w silnik. */
function codeDefectsMessages(): HookMessages {
  return new HookMessages(CODE_DEFECTS_MESSAGES);
}

export { codeDefectsMessages };
