// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kształt rozstrzygnięcia handlera hooka Danaco oraz konstruktory rozstrzygnięć.

type DanacoHookAction = "allow" | "deny" | "ask" | "context";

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
