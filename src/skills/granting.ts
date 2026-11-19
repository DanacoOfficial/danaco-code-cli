// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tłumaczy allowed-tools na zakresowe zezwolenia rozpatrywane przez bramkę uprawnień; grant jej nie omija.

interface SkillPermissionGrant {
  tool: string;
  argument?: string;
  source: "skill";
  skill: string;
  raw: string;
}

const ALLOWED_TOOLS_NOT_GRANTED_MESSAGE =
  "The tools that its allowed-tools would grant were not granted: the permission gate or a hook refused them.";

const SPECIFIER = /^([^()\s]+)\((.*)\)$/;

function parseToolSpecifier(spec: string): { tool: string; argument?: string } {
  const trimmed = spec.trim();
  const match = SPECIFIER.exec(trimmed);
  if (match === null) return { tool: trimmed };
  const argument = (match[2] ?? "").trim();
  return argument === "" ? { tool: match[1] ?? trimmed } : { tool: match[1] ?? trimmed, argument };
}

/** Zamienia listę allowed-tools na granty; puste pozycje pomija, argument w nawiasie zachowuje. */
function grantsForSkill(skill: { name: string; allowedTools: readonly string[] }): SkillPermissionGrant[] {
  const grants: SkillPermissionGrant[] = [];
  for (const raw of skill.allowedTools) {
    const spec = raw.trim();
    if (spec === "") continue;
    const parsed = parseToolSpecifier(spec);
    grants.push({
      source: "skill",
      skill: skill.name,
      raw: spec,
      tool: parsed.tool,
      ...(parsed.argument !== undefined ? { argument: parsed.argument } : {}),
    });
  }
  return grants;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

/** Dopasowanie argumentu z gwiazdką jako jedynym wieloznacznikiem; pusty wzorzec i `*` pasują zawsze. */
function matchArgument(pattern: string, value: string): boolean {
  if (pattern === "" || pattern === "*") return true;
  const source = "^" + escapeRegExp(pattern).replace(/\*/g, ".*") + "$";
  return new RegExp(source).test(value);
}

function grantMatches(grant: SkillPermissionGrant, tool: string, argument?: string): boolean {
  if (grant.tool !== tool) return false;
  if (grant.argument === undefined) return true;
  if (argument === undefined) return false;
  return matchArgument(grant.argument, argument);
}

/** Czy granty umiejętności dopuszczają wywołanie narzędzia z danym argumentem. */
function isToolAllowedByGrants(grants: readonly SkillPermissionGrant[], tool: string, argument?: string): boolean {
  return grants.some((grant) => grantMatches(grant, tool, argument));
}

export {
  grantsForSkill,
  parseToolSpecifier,
  matchArgument,
  grantMatches,
  isToolAllowedByGrants,
  ALLOWED_TOOLS_NOT_GRANTED_MESSAGE,
};
export type { SkillPermissionGrant };
