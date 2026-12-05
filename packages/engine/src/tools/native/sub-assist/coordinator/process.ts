// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/coordinator/process.ts
// Responsibility:   Moduł process.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { TYPE_LABELS } from "../guard/intervention.ts";
import type { Agreement, AgreementKind } from "../guard/ledger.ts";
import type { Intervention } from "../guard/store.ts";
import { conflictLine, conflictsOf } from "./conflicts.ts";
import type { Conflict } from "./conflicts.ts";

/** Interwencje wykonane wobec jednego ustalenia. */
interface ViolationCount {
  agreement_id: string;
  count: number;
  last_id: string;
  last_type: Intervention["type"];
}

/** Stan procesu nadzorowanego przez koordynatora: podstawy oceny, pozycje otwarte i naruszenia. */
interface ProcessOverview {
  scope: string[];
  procedure: string[];
  decisions: string[];
  acceptance: string[];
  pending: string[];
  conflicts: Conflict[];
  violations: ViolationCount[];
  waiting: string[];
}

const GROUPS: ReadonlyArray<[keyof Pick<ProcessOverview, "scope" | "procedure" | "decisions" | "acceptance">, string, readonly AgreementKind[]]> = [
  ["scope", "zakres", ["scope"]],
  ["procedure", "procedura", ["procedure", "obligation"]],
  ["decisions", "decyzje i zakazy", ["decision", "prohibition"]],
  ["acceptance", "kryteria odbioru", ["acceptance"]],
];

function idsOf(agreements: readonly Agreement[], kinds: readonly AgreementKind[]): string[] {
  return agreements.filter((item) => item.state === "active" && kinds.includes(item.kind)).map((item) => item.id);
}

/** Liczba wykonanych interwencji na ustalenie; interwencje Operatora nie są naruszeniami. */
function violationsOf(interventions: readonly Intervention[]): ViolationCount[] {
  const counts = new Map<string, ViolationCount>();
  for (const item of interventions) {
    if (item.agreement_id === null || item.state !== "done" || item.origin === "operator") continue;
    const entry = counts.get(item.agreement_id) ?? { agreement_id: item.agreement_id, count: 0, last_id: item.id, last_type: item.type };
    counts.set(item.agreement_id, { ...entry, count: entry.count + 1, last_id: item.id, last_type: item.type });
  }
  return [...counts.values()];
}

function processOverview(agreements: readonly Agreement[], interventions: readonly Intervention[]): ProcessOverview {
  return {
    scope: idsOf(agreements, ["scope"]),
    procedure: idsOf(agreements, ["procedure", "obligation"]),
    decisions: idsOf(agreements, ["decision", "prohibition"]),
    acceptance: idsOf(agreements, ["acceptance"]),
    pending: agreements.filter((item) => item.state === "pending").map((item) => item.id),
    conflicts: conflictsOf(agreements),
    violations: violationsOf(interventions),
    waiting: interventions.filter((item) => item.state === "pending").map((item) => item.id),
  };
}

function listed(label: string, ids: readonly string[]): string {
  return label + ": " + (ids.length === 0 ? "brak" : ids.join(", "));
}

/** Tekst stanu procesu dla wyniku polecenia. */
function processText(overview: ProcessOverview): string {
  const lines = GROUPS.map(([field, label]) => listed(label, overview[field]));
  lines.push(listed("do potwierdzenia przez Operatora", overview.pending));
  lines.push(listed("interwencje czekające na zgodę", overview.waiting));
  lines.push("sprzeczności: " + (overview.conflicts.length === 0 ? "brak" : overview.conflicts.map(conflictLine).join("; ")));
  const violations = overview.violations.map((item) => item.agreement_id + " ×" + item.count + " (ostatnio " + item.last_id + ", " + TYPE_LABELS[item.last_type] + ")");
  lines.push("naruszenia: " + (violations.length === 0 ? "brak" : violations.join("; ")));
  return lines.join("\n");
}

export { processOverview, processText, violationsOf };
export type { ProcessOverview, ViolationCount };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
