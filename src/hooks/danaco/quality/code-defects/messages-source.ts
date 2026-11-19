// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Katalog komunikatów wykrywacza zbudowany z danych wbudowanych w Code CLI. Osobny moduł danych
// oddziela te treści od kopii `messages.json` serwera.

import { HookMessages } from "../../messages.ts";
import { CODE_DEFECTS_MESSAGES } from "./messages-data.ts";

/** Zwraca katalog komunikatów wykrywacza zbudowany z danych wbudowanych w Code CLI. */
function codeDefectsMessages(): HookMessages {
  return new HookMessages(CODE_DEFECTS_MESSAGES);
}

export { codeDefectsMessages };
