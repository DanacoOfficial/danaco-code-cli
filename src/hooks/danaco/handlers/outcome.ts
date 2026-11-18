// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wspólny kształt rozstrzygnięcia handlera hooka Danaco (zezwól, odmów, zapytaj, wstrzyknij
// kontekst) wraz z komunikatem i powodem oraz konstruktory tych rozstrzygnięć.

/** Rozstrzygnięcie handlera: zezwolenie, odmowa, pytanie albo wstrzyknięcie kontekstu. */
type DanacoHookAction = "allow" | "deny" | "ask" | "context";

/** Wynik handlera: rozstrzygnięcie, opcjonalny komunikat, zmienione wejście i powód. */
interface DanacoHookOutcome {
  action: DanacoHookAction;
  notice?: string;
  mutatedInput?: unknown;
  reason?: string;
}

function allow(): DanacoHookOutcome {
  return { action: "allow" };
}

function deny(notice: string, reason?: string): DanacoHookOutcome {
  return reason === undefined ? { action: "deny", notice } : { action: "deny", notice, reason };
}

function ask(notice: string): DanacoHookOutcome {
  return { action: "ask", notice };
}

function context(notice: string): DanacoHookOutcome {
  return { action: "context", notice };
}

export { allow, deny, ask, context };
export type { DanacoHookAction, DanacoHookOutcome };
