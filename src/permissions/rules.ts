// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Warstwa zgodności dotychczasowego interfejsu reguł; dopasowanie wykonuje rule-match.ts.

import { ok } from "../shared/index.ts";
import { matchRules } from "./rule-match.ts";
import type { MatchEnvironment, PermissionRule, RuleEffect, RuleSource, RuleSubject } from "./types.ts";

const CONTENT_ENVIRONMENT: MatchEnvironment = {
  cwd: "/",
  home: "/",
  resolver: { normalize: String, canonicalize: ok },
};

function subjectOf(tool: string, content?: string): RuleSubject {
  return content === undefined ? { tool } : { tool, content };
}

function matchesPattern(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith("*")) return value.startsWith(pattern.slice(0, -1));
  return pattern === value;
}

function ruleMatches(rule: PermissionRule, tool: string, content?: string): boolean {
  return matchRules([rule], subjectOf(tool, content), CONTENT_ENVIRONMENT) !== undefined;
}

/** Precedencja: odmowa, pytanie, zezwolenie. */
function evaluateRules(rules: readonly PermissionRule[], tool: string, content?: string): RuleEffect | undefined {
  return matchRules(rules, subjectOf(tool, content), CONTENT_ENVIRONMENT)?.effect;
}

export { matchesPattern, ruleMatches, evaluateRules };
export type { RuleSource, RuleEffect, PermissionRule };
