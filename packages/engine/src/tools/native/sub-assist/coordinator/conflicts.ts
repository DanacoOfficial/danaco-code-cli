// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/coordinator/conflicts.ts
// Responsibility:   Moduł conflicts.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Agreement, LedgerRule } from "../guard/ledger.ts";

/** To sprzeczność dwóch pozycji rejestru ustaleń stwierdzona na ich regułach. */
interface Conflict {
  first: string;
  second: string;
  reason: string;
}

type ScopeRule = Extract<LedgerRule, { type: "write_scope" }>;
type ForbidRule = Extract<LedgerRule, { type: "forbid" }>;
type StepRule = Extract<LedgerRule, { type: "require_before" }>;

/** To część wpisu zakresu przed pierwszą gwiazdką, bez końcowego ukośnika. */
function stem(entry: string): string {
  const star = entry.indexOf("*");
  return (star < 0 ? entry : entry.slice(0, star)).replace(/\/+$/, "");
}

function covers(outer: string, inner: string): boolean {
  const outerStem = stem(outer);
  const innerStem = stem(inner);
  if (outer.includes("*")) return innerStem.startsWith(outerStem);
  return innerStem === outerStem || innerStem.startsWith(outerStem + "/");
}

/** Zakresy rozłączne: żaden wpis jednej reguły nie obejmuje wpisu drugiej. */
function disjoint(left: ScopeRule, right: ScopeRule): boolean {
  return !left.allow.some((one) => right.allow.some((other) => covers(one, other) || covers(other, one)));
}

/** Zakaz bezwarunkowy narzędzia, które inna pozycja wymaga jako krok procedury. */
function forbidsStep(forbid: ForbidRule, step: StepRule): string | null {
  if (forbid.pattern !== undefined) return null;
  const tools = (step.step.tools ?? []).filter((tool) => (forbid.tools ?? []).includes(tool));
  return tools.length === 0 ? null : "krok wymagany procedurą jest zakazany: " + tools.join(", ");
}

function ruleConflict(left: LedgerRule, right: LedgerRule): string | null {
  if (left.type === "write_scope" && right.type === "write_scope") return disjoint(left, right) ? "rozłączne zakresy zapisu: " + left.allow.join(", ") + " oraz " + right.allow.join(", ") : null;
  if (left.type === "forbid" && right.type === "require_before") return forbidsStep(left, right);
  if (left.type === "require_before" && right.type === "forbid") return forbidsStep(right, left);
  return null;
}

function pairConflict(first: Agreement, second: Agreement): Conflict | null {
  if (first.rule === null || second.rule === null) return null;
  const reason = ruleConflict(first.rule, second.rule);
  return reason === null ? null : { first: first.id, second: second.id, reason };
}

function open(agreements: readonly Agreement[]): Agreement[] {
  return agreements.filter((item) => item.state !== "revoked");
}

/** To sprzeczności wszystkich par pozycji nieuchylonych. */
function conflictsOf(agreements: readonly Agreement[]): Conflict[] {
  const items = open(agreements);
  const found: Conflict[] = [];
  items.forEach((first, index) => {
    for (const second of items.slice(index + 1)) {
      const conflict = pairConflict(first, second);
      if (conflict !== null) found.push(conflict);
    }
  });
  return found;
}

/** To sprzeczności jednej pozycji z pozostałymi pozycjami nieuchylonymi. */
function conflictsWith(item: Agreement, agreements: readonly Agreement[]): Conflict[] {
  return open(agreements)
    .filter((other) => other.id !== item.id)
    .map((other) => pairConflict(other, item))
    .filter((conflict): conflict is Conflict => conflict !== null);
}

function conflictLine(conflict: Conflict): string {
  return conflict.first + " ↔ " + conflict.second + ": " + conflict.reason;
}

export { conflictsOf, conflictsWith, conflictLine };
export type { Conflict };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
