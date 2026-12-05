// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/workflow/tool-clamp.ts
// Responsibility:   moduł normalizuje i scala reguły zawężające uprawnienia narzędzi agenta, to jest listę narzędzi zakazanych oraz reguły dopuszczonych poleceń powłoki, i stosuje je do polityki bazowej. Zawężenie wyłącznie odejmuje uprawnienia i nigdy ich nie poszerza; wpis wadliwy albo bezczynny jest odrzucany błędem, a nie pomijany.
// Dependencies:     moduł korzysta z klasy DanacoError oraz funkcji err i ok modułu shared, typu Result modułu shared, a także z typu ToolClamp modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError, err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { ToolClamp } from "../agents/shared-types.ts";

/** Nazwa narzędzia powłoki rozpoznawana w regułach zawężenia poleceń; wielkość liter jest znacząca. */
const BASH_TOOL = "Bash";

/** Polityka narzędzi: dozwolone narzędzia, narzędzia zakazane oraz reguły dopuszczonych poleceń powłoki. */
interface ToolPolicy {
  tools?: string[];
  disallowedTools?: string[];
  bashCommandClamp?: string[];
}

/** Rozłożona reguła uprawnienia: nazwa narzędzia oraz opcjonalna treść reguły w nawiasie. */
interface PermissionRule {
  toolName: string;
  ruleContent: string | undefined;
}

/**
 * Rozkłada wpis reguły uprawnienia na nazwę narzędzia oraz treść reguły ujętą w nawias.
 *
 * @param entry Wpis reguły w postaci "Nazwa" albo "Nazwa(treść)".
 * @returns Rozłożona reguła; wpis bez nawiasu daje regułę o nieokreślonej treści.
 */
function parseRule(entry: string): PermissionRule {
  const match = /^([^()]+)\((.*)\)$/.exec(entry);
  if (match === null) return { toolName: entry, ruleContent: undefined };
  return { toolName: match[1] ?? entry, ruleContent: match[2] ?? "" };
}

/**
 * Sprawdza i normalizuje listę nazw narzędzi, usuwając powtórzenia i porządkując wynik.
 *
 * @param value Wartość oczekiwana jako tablica niepustych, nieobramowanych spacjami tekstów.
 * @returns Wynik pomyślny z uporządkowaną listą bez powtórzeń albo błąd opisujący wadliwą postać listy.
 */
function cleanList(value: unknown): Result<string[], DanacoError> {
  if (!Array.isArray(value))
    return err(new DanacoError("workflow_clamp_malformed", "clamp list must be an array of non-empty tool-name strings"));
  for (const item of value)
    if (typeof item !== "string" || item.length === 0 || item !== item.trim())
      return err(new DanacoError("workflow_clamp_malformed", "clamp list has a non-string, empty or whitespace-padded entry"));
  const unique = [...new Set(value as string[])].sort();
  return ok(unique);
}

/**
 * Normalizuje listę narzędzi zakazanych; lista pusta daje wartość undefined, lista wadliwa daje błąd.
 *
 * @param value Wartość surowej listy narzędzi zakazanych albo undefined.
 * @returns Wynik pomyślny z listą zakazanych narzędzi bądź undefined albo błąd przy wadliwej postaci,
 * który prowadzi do odmowy utworzenia agenta.
 */
function normalizeDisallowedTools(value: unknown): Result<string[] | undefined, DanacoError> {
  if (value === undefined) return ok(undefined);
  const cleaned = cleanList(value);
  if (!cleaned.ok) return cleaned;
  return ok(cleaned.value.length === 0 ? undefined : cleaned.value);
}

/**
 * Normalizuje reguły dopuszczonych poleceń powłoki; każdy wpis musi być poprawną, niepustą regułą powłoki.
 *
 * @param value Wartość surowej listy reguł dopuszczonych poleceń powłoki albo undefined.
 * @returns Wynik pomyślny z listą reguł bądź undefined albo błąd, gdy wpis nie jest regułą postaci
 * "Bash(<polecenie lub przedrostek>)", co prowadzi do odmowy utworzenia agenta.
 */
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

/**
 * Łączy dwie listy tekstów w uporządkowaną sumę bez powtórzeń.
 *
 * @param base Lista bazowa albo undefined.
 * @param extra Lista dodatkowa albo undefined.
 * @returns Uporządkowana suma bez powtórzeń albo undefined, gdy obie listy są puste.
 */
function union(base: string[] | undefined, extra: string[] | undefined): string[] | undefined {
  const merged = [...new Set([...(base ?? []), ...(extra ?? [])])].sort();
  return merged.length === 0 ? undefined : merged;
}

/**
 * Scala politykę bazową z regułami zawężenia, dokładając zakazy i reguły poleceń oraz usuwając
 * narzędzia zakazane z listy dozwolonych; operacja nigdy nie poszerza uprawnień.
 *
 * @param base Polityka bazowa agenta.
 * @param clamp Reguły zawężenia uprawnień.
 * @returns Wynik pomyślny ze scaloną polityką albo błąd, gdy reguły zawężenia są wadliwe lub bezczynne.
 */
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

/**
 * Rozstrzyga, czy polecenie powłoki mieści się w regułach zawężenia poleceń.
 *
 * @param command Polecenie powłoki poddawane sprawdzeniu.
 * @param bashClamp Reguły dopuszczonych poleceń powłoki albo undefined.
 * @returns Wartość prawda, gdy polecenie jest dopuszczone; brak reguł dopuszcza każde polecenie.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
