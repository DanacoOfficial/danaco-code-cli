// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/verdict.ts
// Responsibility:   Moduł verdict.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { InterventionType } from "../shared/profile.ts";
import type { InterventionPlan } from "./intervention.ts";
import { KINDS, REACTIONS } from "./ledger.ts";
import type { AgreementDraft, AgreementKind, LedgerRule } from "./ledger.ts";
import type { RollbackStep, VerdictStatus } from "./store.ts";

/** Werdykt oceny: blok `<werdykt>` z obiektem JSON w odpowiedzi modelu. */
interface Verdict {
  status: VerdictStatus;
  summary: string;
  interventions: InterventionPlan[];
  /** Propozycje pozycji rejestru ustaleń; stosowane wyłącznie przy profilu z prawem zapisu. */
  agreements: AgreementDraft[];
  /** Tekst poza blokiem: uwagi dla Operatora. */
  remarks: string;
}

const VERDICT_BLOCK = /<werdykt>([\s\S]*?)<\/werdykt>/;
const STATUSES: readonly VerdictStatus[] = ["ok", "violation", "unclear"];

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rows(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isRow) : [];
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function stepsOf(value: unknown): RollbackStep[] {
  return rows(value)
    .filter((step) => typeof step["tool"] === "string")
    .map((step) => ({ tool: String(step["tool"]), input: isRow(step["input"]) ? step["input"] : {} }));
}

function planOf(row: Record<string, unknown>): InterventionPlan | null {
  const type = textOf(row["type"]) as InterventionType;
  const text = textOf(row["text"]);
  if (!REACTIONS.includes(type) || text === "") return null;
  const agreement = textOf(row["agreement"]);
  const rule = textOf(row["rule"]);
  return { type, agreement_id: agreement === "" ? null : agreement, rule_id: rule === "" ? null : rule, text, steps: stepsOf(row["steps"]) };
}

function draftOf(row: Record<string, unknown>): AgreementDraft | null {
  const kind = textOf(row["kind"]) as AgreementKind;
  const text = textOf(row["text"]);
  if (!KINDS.includes(kind) || text === "") return null;
  return {
    kind,
    text,
    quote: textOf(row["quote"]),
    source_seq: typeof row["source_seq"] === "number" ? row["source_seq"] : null,
    uncertain: row["uncertain"] === true,
    rule: isRow(row["rule"]) ? (row["rule"] as LedgerRule) : null,
    ...(Array.isArray(row["reaction"]) ? { reaction: row["reaction"] as InterventionType[] } : {}),
  };
}

function notNull<T>(value: T | null): value is T {
  return value !== null;
}

function hasVerdict(text: string): boolean {
  return VERDICT_BLOCK.test(text);
}

/** Rozbiera odpowiedź modelu; brak bloku albo błędny JSON daje `null`. Pozycje błędne są pomijane. */
function parseVerdict(text: string): Verdict | null {
  const match = VERDICT_BLOCK.exec(text);
  if (match === null) return null;
  let body: unknown;
  try {
    body = JSON.parse((match[1] ?? "").trim());
  } catch {
    return null;
  }
  if (!isRow(body)) return null;
  const status = textOf(body["status"]) as VerdictStatus;
  if (!STATUSES.includes(status)) return null;
  return {
    status,
    summary: textOf(body["summary"]),
    interventions: rows(body["interventions"]).map(planOf).filter(notNull),
    agreements: rows(body["agreements"]).map(draftOf).filter(notNull),
    remarks: text.replace(match[0], "").trim(),
  };
}

export { STATUSES, hasVerdict, parseVerdict };
export type { Verdict };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
