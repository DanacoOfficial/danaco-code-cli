// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kształt decyzji bramki uprawnień (zezwól, zapytaj, odmów, przepuść) wraz z powodem i opcjami
// oraz konstruktory decyzji.

/** Zachowanie bramki wobec żądania: zezwól, zapytaj, odmów albo przepuść. */
type PermissionBehavior = "allow" | "ask" | "deny" | "passthrough";

/** Źródło decyzji: tryb, reguła, hook, kontrola bezpieczeństwa albo rozstrzygnięcie domyślne. */
type PermissionReasonType = "mode" | "rule" | "hook" | "safetyCheck" | "default";

/** Powód decyzji: źródło i opcjonalny szczegół opisowy. */
interface PermissionReason {
  type: PermissionReasonType;
  detail?: string;
}

/**
 * Decyzja bramki: zachowanie, powód oraz opcjonalne zmienione wejście, podpowiedzi i znaczniki.
 */
interface PermissionDecision {
  behavior: PermissionBehavior;
  reason: PermissionReason;
  updatedInput?: unknown;
  suggestions?: string[];
  suppressAlwaysAllowRule?: boolean;
  checkIncomplete?: boolean;
}

function reason(type: PermissionReasonType, detail?: string): PermissionReason {
  return detail === undefined ? { type } : { type, detail };
}

function allow(why: PermissionReason, updatedInput?: unknown): PermissionDecision {
  return updatedInput === undefined ? { behavior: "allow", reason: why } : { behavior: "allow", reason: why, updatedInput };
}

function ask(why: PermissionReason, options: { suggestions?: string[]; checkIncomplete?: boolean } = {}): PermissionDecision {
  return {
    behavior: "ask",
    reason: why,
    ...(options.suggestions !== undefined ? { suggestions: options.suggestions } : {}),
    ...(options.checkIncomplete !== undefined ? { checkIncomplete: options.checkIncomplete } : {}),
  };
}

function deny(why: PermissionReason, options: { suggestions?: string[] } = {}): PermissionDecision {
  return {
    behavior: "deny",
    reason: why,
    ...(options.suggestions !== undefined ? { suggestions: options.suggestions } : {}),
  };
}

function passthrough(why: PermissionReason): PermissionDecision {
  return { behavior: "passthrough", reason: why };
}

export { reason, allow, ask, deny, passthrough };
export type { PermissionBehavior, PermissionReasonType, PermissionReason, PermissionDecision };
