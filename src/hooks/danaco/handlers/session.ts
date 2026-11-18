// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wbudowanego handlera sesji Danaco (odpowiednik `danaco-session-hook`). Odpowiada za
// wstrzyknięcie kontekstu sesji: katalog sesji, tytuł i różnicę katalogu roboczego. Zachowanie
// odtworzone z dokumentacji i z obserwowanego kontraktu, nie z kodu usługi.

// --- Zmienne środowiska sesji i budowa kontekstu ---
import { context } from "./outcome.ts";
import type { DanacoHookOutcome } from "./outcome.ts";

/** Nazwy zmiennych środowiska zapisywanych przez handler sesji (start i wysłanie promptu). */
const SESSION_ENV_VARIABLES: readonly string[] = ["DANACO_CODE_CLI_SESSION_ID", "DANACO_SESSION_TITLE"];

/** Dane sesji: identyfikator, katalog sesji oraz opcjonalny tytuł i katalog roboczy. */
interface SessionContextInput {
  sessionId: string;
  sessionDir: string;
  title?: string;
  workDir?: string;
}

/**
 * Składa komunikat kontekstu sesji: katalog sesji oraz, gdy podane, tytuł i różnicę katalogu
 * roboczego względem katalogu sesji. Zawsze zwraca wynik wstrzyknięcia kontekstu.
 */
function sessionContext(input: SessionContextInput): DanacoHookOutcome {
  const parts = [`[DANACO_SESSION_NOTICE] Session ${input.sessionId} directory ${input.sessionDir}.`];
  if (input.title !== undefined) parts.push(`Session title: ${input.title}.`);
  if (input.workDir !== undefined && input.workDir !== input.sessionDir)
    parts.push(`Working directory ${input.workDir} differs from the session directory.`);
  return context(parts.join(" "));
}

export { SESSION_ENV_VARIABLES, sessionContext };
export type { SessionContextInput };
