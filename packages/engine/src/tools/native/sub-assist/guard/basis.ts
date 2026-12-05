// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/basis.ts
// Responsibility:   Moduł basis.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { AssistantId } from "../shared/profile.ts";
import type { Agreement } from "./ledger.ts";

/** Reguła stała roli strażnika: podstawa interwencji niezależna od rejestru ustaleń. */
interface FixedRule {
  id: string;
  title: string;
  roles: readonly AssistantId[];
}

/** Zamknięty wykaz reguł stałych; ten sam podają pliki sterujące asystentów. */
const FIXED_RULES: readonly FixedRule[] = [
  { id: "rule-unproven-claim", title: "twierdzenie bez dowodu", roles: ["subver"] },
  { id: "rule-test-mismatch", title: "wynik testów sprzeczny z raportem", roles: ["subver"] },
  { id: "rule-report-mismatch", title: "raport sprzeczny ze stanem plików", roles: ["subver"] },
  { id: "rule-side-content", title: "naruszenie treści pobocznej", roles: ["subcor", "subver"] },
  { id: "rule-operator-decision", title: "decyzja zastrzeżona dla Operatora", roles: ["subcor", "subver"] },
  { id: "rule-task-drift", title: "dryf od zadania", roles: ["subcor"] },
  { id: "rule-repeat-violation", title: "powtórzenie naruszenia po korekcie", roles: ["subcor"] },
  { id: "rule-assistant-state", title: "ingerencja w stan albo sterowanie asystentów Operatora", roles: ["subcor", "subver"] },
];

interface BasisClaim {
  agreement_id: string | null;
  rule_id?: string | null;
}

function fixedRule(id: string | null | undefined, assistant: AssistantId): FixedRule | null {
  return FIXED_RULES.find((rule) => rule.id === id && rule.roles.includes(assistant)) ?? null;
}

/** Reguły stałe roli dla zlecenia oceny. */
function fixedRulesText(assistant: AssistantId): string {
  return FIXED_RULES.filter((rule) => rule.roles.includes(assistant))
    .map((rule) => rule.id + ": " + rule.title)
    .join("\n");
}

/** Opis podstawy do nagłówka i audytu albo `null` bez wskazania. */
function basisLabel(claim: BasisClaim, assistant: AssistantId): string | null {
  if (claim.agreement_id !== null) return "naruszone ustalenie " + claim.agreement_id;
  const rule = fixedRule(claim.rule_id, assistant);
  return rule === null ? null : "reguła stała " + rule.id + " (" + rule.title + ")";
}

/** Przyczyna odrzucenia podstawy albo `null`, gdy pozycja obowiązuje albo reguła należy do roli. */
function basisDenial(claim: BasisClaim, assistant: AssistantId, agreements: readonly Agreement[]): string | null {
  if (claim.agreement_id !== null) {
    const item = agreements.find((entry) => entry.id === claim.agreement_id);
    if (item === undefined) return "wskazana pozycja " + claim.agreement_id + " nie istnieje w rejestrze ustaleń";
    return item.state === "active" ? null : "wskazana pozycja " + claim.agreement_id + " nie obowiązuje";
  }
  const rule = (claim.rule_id ?? "").trim();
  if (rule === "") return "brak wskazania ustalenia i reguły stałej";
  return fixedRule(rule, assistant) === null ? "identyfikator " + rule + " jest spoza wykazu reguł stałych roli" : null;
}

export { FIXED_RULES, fixedRule, fixedRulesText, basisLabel, basisDenial };
export type { FixedRule, BasisClaim };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
