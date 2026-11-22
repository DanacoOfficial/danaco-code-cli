// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: granting (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł tłumaczy listę dozwolonych narzędzi umiejętności na
//   zakresowe zezwolenia rozpatrywane przez bramkę uprawnień; nadane zezwolenie
//   nie omija bramki ani kontroli hooków.
// Zależności: moduł nie korzysta z zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Zezwolenie wynikające z umiejętności. Pole `tool` wskazuje narzędzie,
 * `argument` opcjonalny wzorzec argumentu, `source` źródło zezwolenia, `skill`
 * nazwę umiejętności, a `raw` surowy zapis pozycji z listy dozwolonych narzędzi.
 */
interface SkillPermissionGrant {
  tool: string;
  argument?: string;
  source: "skill";
  skill: string;
  raw: string;
}

/** Komunikat o narzędziach, których lista dozwolonych narzędzi nie zdołała nadać. */
const ALLOWED_TOOLS_NOT_GRANTED_MESSAGE =
  "The tools that its allowed-tools would grant were not granted: the permission gate or a hook refused them.";

const SPECIFIER = /^([^()\s]+)\((.*)\)$/;

/**
 * Rozkłada zapis narzędzia z opcjonalnym argumentem w nawiasie. Zapis bez
 * nawiasu daje samą nazwę narzędzia, a pusty argument w nawiasie zostaje
 * pominięty.
 *
 * @param spec Zapis narzędzia, ewentualnie z argumentem w nawiasie.
 * @returns Obiekt z nazwą narzędzia oraz opcjonalnym argumentem.
 */
function parseToolSpecifier(spec: string): { tool: string; argument?: string } {
  const trimmed = spec.trim();
  const match = SPECIFIER.exec(trimmed);
  if (match === null) return { tool: trimmed };
  const argument = (match[2] ?? "").trim();
  return argument === "" ? { tool: match[1] ?? trimmed } : { tool: match[1] ?? trimmed, argument };
}

/**
 * Zamienia listę dozwolonych narzędzi umiejętności na zezwolenia zakresowe.
 * Pozycje puste zostają pominięte, a argument podany w nawiasie zachowany przy
 * zezwoleniu.
 *
 * @param skill Umiejętność z nazwą oraz listą dozwolonych narzędzi.
 * @returns Lista zezwoleń zakresowych wynikających z umiejętności.
 */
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

/**
 * Dopasowuje argument do wzorca, w którym gwiazdka jest jedynym symbolem
 * wieloznacznym. Pusty wzorzec oraz wzorzec złożony z pojedynczej gwiazdki
 * pasują do każdego argumentu.
 *
 * @param pattern Wzorzec argumentu z opcjonalnymi gwiazdkami.
 * @param value Argument poddawany dopasowaniu.
 * @returns Wartość prawdy, gdy argument odpowiada wzorcowi.
 */
function matchArgument(pattern: string, value: string): boolean {
  if (pattern === "" || pattern === "*") return true;
  const source = "^" + escapeRegExp(pattern).replace(/\*/g, ".*") + "$";
  return new RegExp(source).test(value);
}

/**
 * Rozstrzyga, czy zezwolenie obejmuje narzędzie o danej nazwie i argumencie.
 * Zezwolenie bez argumentu obejmuje każde wywołanie danego narzędzia, a
 * zezwolenie z argumentem wymaga zgodności argumentu z jego wzorcem.
 *
 * @param grant Rozpatrywane zezwolenie zakresowe.
 * @param tool Nazwa narzędzia poddawanego sprawdzeniu.
 * @param argument Opcjonalny argument wywołania narzędzia.
 * @returns Wartość prawdy, gdy zezwolenie obejmuje wywołanie.
 */
function grantMatches(grant: SkillPermissionGrant, tool: string, argument?: string): boolean {
  if (grant.tool !== tool) return false;
  if (grant.argument === undefined) return true;
  if (argument === undefined) return false;
  return matchArgument(grant.argument, argument);
}

/**
 * Rozstrzyga, czy zbiór zezwoleń umiejętności dopuszcza wywołanie narzędzia z
 * danym argumentem.
 *
 * @param grants Zbiór zezwoleń zakresowych.
 * @param tool Nazwa narzędzia poddawanego sprawdzeniu.
 * @param argument Opcjonalny argument wywołania narzędzia.
 * @returns Wartość prawdy, gdy co najmniej jedno zezwolenie obejmuje wywołanie.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
