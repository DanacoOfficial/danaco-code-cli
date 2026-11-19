// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zawężenie zestawu narzędzi agenta workflow: disallowedTools i bashCommandClamp. Clamp tylko
// zawęża i nigdy nie poszerza uprawnień; wpis wadliwy albo bezczynny jest odrzucany, nie ignorowany.

import { DanacoError, err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { ToolClamp } from "../agents/shared-types.ts";

/** Nazwa narzędzia powłoki rozpoznawana w regułach bashCommandClamp (wielkość liter znacząca). */
const BASH_TOOL = "Bash";

interface ToolPolicy {
  tools?: string[];
  disallowedTools?: string[];
  bashCommandClamp?: string[];
}

interface PermissionRule {
  toolName: string;
  ruleContent: string | undefined;
}

function parseRule(entry: string): PermissionRule {
  const match = /^([^()]+)\((.*)\)$/.exec(entry);
  if (match === null) return { toolName: entry, ruleContent: undefined };
  return { toolName: match[1] ?? entry, ruleContent: match[2] ?? "" };
}

function cleanList(value: unknown): Result<string[], DanacoError> {
  if (!Array.isArray(value))
    return err(new DanacoError("workflow_clamp_malformed", "clamp list must be an array of non-empty tool-name strings"));
  for (const item of value)
    if (typeof item !== "string" || item.length === 0 || item !== item.trim())
      return err(new DanacoError("workflow_clamp_malformed", "clamp list has a non-string, empty or whitespace-padded entry"));
  const unique = [...new Set(value as string[])].sort();
  return ok(unique);
}

/** Lista narzędzi zakazanych; pusta daje undefined, wadliwa daje błąd (odmowa spawnu). */
function normalizeDisallowedTools(value: unknown): Result<string[] | undefined, DanacoError> {
  if (value === undefined) return ok(undefined);
  const cleaned = cleanList(value);
  if (!cleaned.ok) return cleaned;
  return ok(cleaned.value.length === 0 ? undefined : cleaned.value);
}

/** Lista reguł Bash(<prefix>); każdy wpis musi być poprawną, niepustą regułą, inaczej odmowa. */
function normalizeBashCommandClamp(value: unknown): Result<string[] | undefined, DanacoError> {
  if (value === undefined) return ok(undefined);
  const cleaned = cleanList(value);
  if (!cleaned.ok) return cleaned;
  for (const entry of cleaned.value) {
    const rule = parseRule(entry);
    if (rule.toolName !== BASH_TOOL || rule.ruleContent === undefined || rule.ruleContent.length === 0 || rule.ruleContent !== rule.ruleContent.trim())
      return err(new DanacoError("workflow_clamp_inert", "bashCommandClamp entry " + JSON.stringify(entry) + " must be a '" + BASH_TOOL + "(<command or prefix>)' rule"));
  }
  return ok(cleaned.value.length === 0 ? undefined : cleaned.value);
}

function union(base: string[] | undefined, extra: string[] | undefined): string[] | undefined {
  const merged = [...new Set([...(base ?? []), ...(extra ?? [])])].sort();
  return merged.length === 0 ? undefined : merged;
}

/** Scala politykę bazową z clampem: dokłada zakazy, usuwa zakazane z listy narzędzi, nigdy nie dodaje. */
function clampTools(base: ToolPolicy, clamp: ToolClamp): Result<ToolPolicy, DanacoError> {
  const disallowed = normalizeDisallowedTools(clamp.disallowedTools);
  if (!disallowed.ok) return disallowed;
  const bash = normalizeBashCommandClamp(clamp.bashCommandClamp);
  if (!bash.ok) return bash;
  const mergedDisallowed = union(base.disallowedTools, disallowed.value);
  const blocked = new Set(mergedDisallowed ?? []);
  const policy: ToolPolicy = {};
  if (base.tools !== undefined) policy.tools = base.tools.filter((tool) => !blocked.has(tool));
  if (mergedDisallowed !== undefined) policy.disallowedTools = mergedDisallowed;
  const mergedBash = union(base.bashCommandClamp, bash.value);
  if (mergedBash !== undefined) policy.bashCommandClamp = mergedBash;
  return ok(policy);
}

/** Czy polecenie powłoki mieści się w clampie; brak clampu dopuszcza wszystko. */
function commandAllowed(command: string, bashClamp: string[] | undefined): boolean {
  if (bashClamp === undefined || bashClamp.length === 0) return true;
  const trimmed = command.trim();
  for (const entry of bashClamp) {
    const prefix = parseRule(entry).ruleContent;
    if (prefix !== undefined && (trimmed === prefix || trimmed.startsWith(prefix))) return true;
  }
  return false;
}

export { BASH_TOOL, clampTools, commandAllowed, normalizeBashCommandClamp, normalizeDisallowedTools, parseRule };
export type { PermissionRule, ToolPolicy };
