// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: rules (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł udostępnia warstwę zgodności zachowującą wcześniejszy interfejs oceny
//   reguł uprawnień, delegując właściwe dopasowanie do modułu rule-match i przyjmując stałe,
//   neutralne środowisko dopasowania przeznaczone do porównań opartych wyłącznie na treści.
// Zależności: moduł korzysta z funkcji matchRules modułu rule-match, z funkcji ok sektora
//   współdzielonego oraz z typów uprawnień modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Sprawdza, czy wartość odpowiada wzorcowi dopasowania narzędzia w uproszczonej składni warstwy
 * zgodności. Wzorzec „*” dopasowuje każdą wartość, wzorzec zakończony znakiem „*” dopasowuje
 * wartości rozpoczynające się od jego części przed gwiazdką, a pozostałe wzorce wymagają równości.
 *
 * @param pattern Wzorzec dopasowania nazwy narzędzia.
 * @param value Wartość porównywana ze wzorcem.
 * @returns Wartość logiczna „prawda”, gdy wartość odpowiada wzorcowi.
 */
function matchesPattern(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith("*")) return value.startsWith(pattern.slice(0, -1));
  return pattern === value;
}

/**
 * Ocenia, czy pojedyncza reguła uprawnień dopasowuje się do wskazanego narzędzia i opcjonalnej
 * treści, stosując neutralne środowisko dopasowania warstwy zgodności.
 *
 * @param rule Reguła uprawnień poddawana ocenie.
 * @param tool Nazwa narzędzia będącego przedmiotem dopasowania.
 * @param content Opcjonalna treść wejścia narzędzia uwzględniana w dopasowaniu.
 * @returns Wartość logiczna „prawda”, gdy reguła dopasowuje się do podanego podmiotu.
 */
function ruleMatches(rule: PermissionRule, tool: string, content?: string): boolean {
  return matchRules([rule], subjectOf(tool, content), CONTENT_ENVIRONMENT) !== undefined;
}

/**
 * Wyznacza wynikowy efekt pierwszej dopasowanej reguły dla danego narzędzia i opcjonalnej treści.
 * Precedencja efektów odpowiada kolejności: odmowa, pytanie, zezwolenie.
 *
 * @param rules Lista reguł uprawnień poddawanych ocenie.
 * @param tool Nazwa narzędzia będącego przedmiotem dopasowania.
 * @param content Opcjonalna treść wejścia narzędzia uwzględniana w dopasowaniu.
 * @returns Efekt dopasowanej reguły albo wartość undefined, gdy żadna reguła nie pasuje.
 */
function evaluateRules(rules: readonly PermissionRule[], tool: string, content?: string): RuleEffect | undefined {
  return matchRules(rules, subjectOf(tool, content), CONTENT_ENVIRONMENT)?.effect;
}

export { matchesPattern, ruleMatches, evaluateRules };
export type { RuleSource, RuleEffect, PermissionRule };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
