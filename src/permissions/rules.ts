// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł reguł uprawnień. Odpowiada za dopasowanie reguł do narzędzia i treści oraz za
// rozstrzygnięcie z precedencją: deny ma pierwszeństwo przed ask, a ask przed allow.

// --- Reguła uprawnienia i jej źródło ---
type RuleSource = "session" | "project" | "user" | "managed";

type RuleEffect = "allow" | "deny" | "ask";

interface PermissionRule {
  source: RuleSource;
  tool: string;
  effect: RuleEffect;
  content?: string;
}

// --- Dopasowanie wzorca i rozstrzygnięcie zbioru reguł ---
function matchesPattern(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith("*")) return value.startsWith(pattern.slice(0, -1));
  return pattern === value;
}

function ruleMatches(rule: PermissionRule, tool: string, content?: string): boolean {
  if (!matchesPattern(rule.tool, tool)) return false;
  if (rule.content === undefined) return true;
  if (content === undefined) return false;
  return rule.content === content;
}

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
