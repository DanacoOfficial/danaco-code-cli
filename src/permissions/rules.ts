// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł reguł uprawnień. Odpowiada za dopasowanie reguł do narzędzia i treści oraz za
// rozstrzygnięcie z precedencją: odmowa, potem pytanie, potem zezwolenie.

// --- Reguła uprawnienia i jej źródło ---
/** Źródło reguły: sesja, projekt, użytkownik albo konfiguracja zarządzana. */
type RuleSource = "session" | "project" | "user" | "managed";

/** Skutek reguły wobec dopasowanego żądania: zezwól, odmów albo zapytaj. */
type RuleEffect = "allow" | "deny" | "ask";

/** Reguła uprawnień: źródło, dopasowanie narzędzia, skutek i opcjonalna treść. */
interface PermissionRule {
  source: RuleSource;
  tool: string;
  effect: RuleEffect;
  content?: string;
}

// --- Dopasowanie wzorca i rozstrzygnięcie zbioru reguł ---
/** Dopasowuje wzorzec do wartości: pełna gwiazdka, przedrostek z gwiazdką albo równość. */
function matchesPattern(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith("*")) return value.startsWith(pattern.slice(0, -1));
  return pattern === value;
}

/** Czy reguła pasuje do narzędzia i treści; brak treści w regule pasuje do każdej treści. */
function ruleMatches(rule: PermissionRule, tool: string, content?: string): boolean {
  if (!matchesPattern(rule.tool, tool)) return false;
  if (rule.content === undefined) return true;
  if (content === undefined) return false;
  return rule.content === content;
}

/** Rozstrzyga zbiór reguł z precedencją: odmowa, potem pytanie, potem zezwolenie. */
function evaluateRules(rules: readonly PermissionRule[], tool: string, content?: string): RuleEffect | undefined {
  let resolved: RuleEffect | undefined;
  for (const rule of rules) {
    if (!ruleMatches(rule, tool, content)) continue;
    if (rule.effect === "deny") return "deny";
    if (rule.effect === "ask") resolved = "ask";
    else if (resolved === undefined) resolved = "allow";
  }
  return resolved;
}

export { matchesPattern, ruleMatches, evaluateRules };
export type { RuleSource, RuleEffect, PermissionRule };
