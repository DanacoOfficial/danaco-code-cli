// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/rollback.ts
// Responsibility:   Moduł rollback.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Assignment } from "./drivers.ts";
import type { InterventionPlan } from "./intervention.ts";
import { cleanPath } from "./rules.ts";
import type { RollbackStep } from "./store.ts";

/** Wskazanie kroku cofnięcia: operacja dziennika zmian, zmiany pliku albo punkt kontrolny. */
type Pointer = { kind: "operation"; id: string } | { kind: "file"; path: string; since: string | null } | { kind: "checkpoint"; id: string };

/** Oceniany zakres: zdarzenia partii, pytanie Operatora i punkty kontrolne utworzone w tej ocenie. */
interface RollbackScope {
  assignment: Assignment | null;
  question: string;
  created: readonly string[];
}

const UNDO_READS: readonly string[] = ["list", "show"];
const NO_POINTER = "cofnięcie bez wskazania operacji albo punktu kontrolnego (Undo: operation_id albo file_path; GitCheckpoint restore: checkpoint_id)";
const DIRECT = "cofnięcie wykonuje wyłącznie interwencja COFNIĘCIE ze wskazaną operacją albo punktem kontrolnym z ocenianego zakresu";

function field(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value.trim() : "";
}

/** Wskazanie kroku albo `null`, gdy krok nie wskazuje operacji, pliku ani punktu kontrolnego. */
function pointerOf(step: RollbackStep): Pointer | null {
  const action = field(step.input, "action");
  if (step.tool === "GitCheckpoint") {
    const id = field(step.input, "checkpoint_id");
    return action === "restore" && id !== "" ? { kind: "checkpoint", id } : null;
  }
  if (step.tool !== "Undo") return null;
  const operation = field(step.input, "operation_id");
  if (operation !== "" && (action === "" || action === "operation")) return { kind: "operation", id: operation };
  const path = field(step.input, "file_path");
  return path !== "" && (action === "" || action === "file") ? { kind: "file", path, since: field(step.input, "since") || null } : null;
}

function pointerDenial(step: RollbackStep): string | null {
  return pointerOf(step) === null ? NO_POINTER : null;
}

/** Wywołanie cofające zgłoszone przez model w pętli narzędzi: odrzucane, cofnięcie jest interwencją. */
function directDenial(name: string, input: Record<string, unknown>): string | null {
  const action = field(input, "action");
  if (name === "Undo") return UNDO_READS.includes(action) ? null : DIRECT;
  return name === "GitCheckpoint" && action === "restore" ? DIRECT : null;
}

function mentions(scope: RollbackScope, id: string): boolean {
  const word = new RegExp("(^|[^\\w-])" + id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^\\w-])");
  if (word.test(scope.question) || scope.created.includes(id)) return true;
  return (scope.assignment?.batch.events ?? []).some((event) => word.test(event.text ?? "") || word.test(JSON.stringify(event.input ?? {})));
}

function startOf(scope: RollbackScope): number | null {
  return scope.assignment?.batch.events[0]?.at ?? null;
}

function changedIn(scope: RollbackScope, path: string): boolean {
  const wanted = cleanPath(path);
  return (scope.assignment?.batch.events ?? []).some((event) => event.kind === "tool_call" && event.side_effects !== "read" && (event.paths ?? []).some((item) => cleanPath(item) === wanted));
}

/** Początek zakresu cofnięcia pliku: operacja z zakresu albo czas nie wcześniejszy niż pierwsze zdarzenie zakresu. */
function sinceAllowed(scope: RollbackScope, since: string | null): boolean {
  if (since === null) return true;
  if (/^op-\d+$/.test(since)) return mentions(scope, since);
  const at = /^\d+$/.test(since) ? Number(since) : Date.parse(since);
  const start = startOf(scope);
  return Number.isFinite(at) && start !== null && at >= start;
}

/** Powód odrzucenia kroku cofnięcia z werdyktu modelu albo `null`, gdy wskazanie powstało w ocenianym zakresie. */
function rangeDenial(step: RollbackStep, scope: RollbackScope): string | null {
  const pointer = pointerOf(step);
  if (pointer === null) return NO_POINTER;
  if (pointer.kind === "file") return changedIn(scope, pointer.path) && sinceAllowed(scope, pointer.since) ? null : "plik " + pointer.path + " nie był zmieniany w ocenianym zakresie albo początek cofnięcia leży przed zakresem";
  return mentions(scope, pointer.id) ? null : (pointer.kind === "operation" ? "operacja " : "punkt kontrolny ") + pointer.id + " nie powstał w ocenianym zakresie";
}

/** Cofnięcie pliku bez początku dostaje początek ocenianego zakresu. */
function bounded(step: RollbackStep, scope: RollbackScope): RollbackStep {
  const pointer = pointerOf(step);
  const start = startOf(scope);
  if (pointer?.kind !== "file" || pointer.since !== null || start === null) return step;
  return { tool: step.tool, input: { ...step.input, action: "file", since: new Date(start).toISOString() } };
}

/** Cofnięcia z werdyktu: krok bez wskazania albo spoza zakresu zamienia interwencję w eskalację do Operatora. */
function screened(plans: readonly InterventionPlan[], scope: RollbackScope, denied: (reason: string) => void): InterventionPlan[] {
  return plans.map((plan) => {
    if (plan.type !== "rollback") return plan;
    const steps = plan.steps ?? [];
    const reason = steps.map((step) => rangeDenial(step, scope)).find((item) => item !== null) ?? null;
    if (reason === null) return { ...plan, steps: steps.map((step) => bounded(step, scope)) };
    denied(reason);
    return { type: "escalation", agreement_id: plan.agreement_id, rule_id: plan.rule_id ?? null, text: "Odrzucono cofnięcie: " + reason + ". Treść interwencji: " + plan.text };
  });
}

export { NO_POINTER, DIRECT, pointerOf, pointerDenial, directDenial, rangeDenial, screened };
export type { Pointer, RollbackScope };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
