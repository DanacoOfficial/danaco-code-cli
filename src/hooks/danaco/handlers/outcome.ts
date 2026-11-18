// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyniku wbudowanego handlera hooka Danaco. Odpowiada za wspólny kształt rozstrzygnięcia
// (zezwól, odmów, zapytaj, wstrzyknij kontekst) wraz z komunikatem i powodem oraz za konstruktory.

// --- Wynik handlera i jego konstruktory ---
/** Rozstrzygnięcie handlera: zezwolenie, odmowa, pytanie albo wstrzyknięcie kontekstu. */
type DanacoHookAction = "allow" | "deny" | "ask" | "context";

/** Wynik handlera: rozstrzygnięcie, opcjonalny komunikat, zmienione wejście i powód. */
interface DanacoHookOutcome {
  action: DanacoHookAction;
  notice?: string;
  mutatedInput?: unknown;
  reason?: string;
}

/** Tworzy wynik zezwolenia bez komunikatu. */
function allow(): DanacoHookOutcome {
  return { action: "allow" };
}

/** Tworzy wynik odmowy z komunikatem i opcjonalnym powodem. */
function deny(notice: string, reason?: string): DanacoHookOutcome {
  return reason === undefined ? { action: "deny", notice } : { action: "deny", notice, reason };
}

/** Tworzy wynik pytania z komunikatem. */
function ask(notice: string): DanacoHookOutcome {
  return { action: "ask", notice };
}

/** Tworzy wynik wstrzyknięcia kontekstu z komunikatem dołączanym do rozmowy. */
function context(notice: string): DanacoHookOutcome {
  return { action: "context", notice };
}

export { allow, deny, ask, context };
export type { DanacoHookAction, DanacoHookOutcome };
