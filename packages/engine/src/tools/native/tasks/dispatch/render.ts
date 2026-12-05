// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/dispatch/render.ts
// Responsibility:   moduł formatuje podgląd planu przekazania, rozliczenie przekazania oraz wiersz wykazu z licznikami stanów przydziałów, kosztem i liczbą fal.
// Dependencies:     moduł korzysta z modułów dispatcher, plan i ports programu przekazywania.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { AssignmentRecord, DispatchRecord } from "./dispatcher.ts";
import type { Deferred, DispatchOptions, DispatchPlan } from "./plan.ts";
import { usd } from "./ports.ts";

function deferredLine(deferred: Deferred[]): string[] {
  return deferred.length === 0 ? [] : ["odroczone: " + deferred.map((item) => "#" + item.id + " " + item.reason).join("; ")];
}

/** Podgląd przekazania: liczniki, zadania wybrane z zakresem i budżetem, zadania odroczone z powodem. */
function renderPlan(id: string, plan: DispatchPlan, options: DispatchOptions): string {
  const total = plan.selected.reduce((sum, item) => sum + item.budget_usd, 0);
  const budget = total > 0 ? ", budżet " + usd(total) + (options.budgetTotal > 0 ? " z " + usd(options.budgetTotal) : "") : "";
  const lines = [id + " plan: " + plan.selected.length + " do przekazania, " + plan.deferred.length + " odroczone" + budget];
  for (const item of plan.selected) {
    const scope = item.scope.length > 0 ? " zakres " + item.scope.join(", ") : " bez zapisu";
    lines.push("#" + item.task.id + " " + item.task.priority + " " + JSON.stringify(item.task.subject) + scope + (item.budget_usd > 0 ? " " + usd(item.budget_usd) : ""));
  }
  lines.push(...deferredLine(plan.deferred));
  if (plan.selected.length > 0) lines.push("wykonanie: action=run plan_id=" + id);
  return lines.join("\n");
}

function stateCounts(entries: AssignmentRecord[]): string {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.state, (counts.get(entry.state) ?? 0) + 1);
  return [...counts].map(([state, count]) => count + " " + state).join(", ");
}

function headLine(record: DispatchRecord, interrupted: boolean): string {
  const entries = record.assignments;
  const parts = [entries.length + " przekazane" + (entries.length > 0 ? " (" + stateCounts(entries) + ")" : ""), record.deferred.length + " odroczone"];
  if (record.spent_usd > 0) parts.push(usd(record.spent_usd));
  if (record.waves > 1) parts.push(record.waves + " fale");
  return record.id + " " + (interrupted ? "interrupted" : record.state) + ": " + parts.join(", ");
}

function assignmentLine(entry: AssignmentRecord): string {
  const head = "#" + entry.task + " → " + (entry.agent === null ? "brak agenta" : "#" + entry.agent) + " " + entry.state + (entry.cost_usd > 0 ? " " + usd(entry.cost_usd) : "");
  const detail = [entry.reason, entry.summary].filter((part) => part !== "").join("; ");
  return head + (detail === "" ? "" : " — " + detail);
}

/** Rozliczenie przekazania: nagłówek z licznikami, po wierszu na zadanie, zadania odroczone. */
function renderDispatch(record: DispatchRecord, interrupted = false): string {
  return [headLine(record, interrupted), ...record.assignments.map(assignmentLine), ...deferredLine(record.deferred)].join("\n");
}

/**
 * Składa wiersz wykazu dla przekazania zadań.
 *
 * @param record Zapis przekazania.
 * @param interrupted Znacznik przekazania przerwanego, prowadzonego wcześniej przez proces, który już nie działa.
 * @returns Wiersz wykazu.
 */
function listLine(record: DispatchRecord, interrupted: boolean): string {
  return headLine(record, interrupted);
}

export { renderPlan, renderDispatch, listLine };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
