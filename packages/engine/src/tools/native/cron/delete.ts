// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/cron/delete.ts
// Responsibility:   moduł definiuje narzędzie usuwające, wstrzymujące oraz wznawiające zadania harmonogramu sesji, z podglądem oraz planem wykonania dla operacji obejmujących więcej niż jedno zadanie.
// Dependencies:     moduł korzysta z funkcji definiującej narzędzie poleceń oraz typów rdzenia narzędzi, z modułu bezpieczeństwa, a także z modułów render, schedule, scheduler i store programu harmonogramu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { SHARED, present, taskData, taskLine } from "./render.ts";
import { formatMoment } from "./schedule.ts";
import { schedulerFor } from "./scheduler.ts";
import type { Scheduler } from "./scheduler.ts";
import { ID_PATTERN, statusOf } from "./store.ts";
import type { TaskDefinition, TaskRuntime } from "./store.ts";

const TOOL = "CronDelete";

const TARGETS: Record<string, JsonSchemaProperty> = {
  id: { type: "string", pattern: ID_PATTERN, description: "Identyfikator zadania (cron-N). Domyślnie brak." },
  ids: { type: "array", items: { type: "string", pattern: ID_PATTERN }, minItems: 1, maxItems: 1000, description: "Identyfikatory wielu zadań; usunięcie więcej niż jednego wymaga podglądu i plan_id. Domyślnie brak." },
  all: { type: "boolean", description: "Obejmuje wszystkie zadania sesji; usunięcie wymaga podglądu i plan_id. Domyślnie false." },
};

/** Wynik wyboru zadań do operacji: wskazane definicje oraz znacznik operacji obejmującej wiele zadań. */
interface Selection {
  tasks: TaskDefinition[];
  mass: boolean;
}

/** Wybiera zadania na podstawie dokładnie jednego z pól wejściowych (id, ids albo all) i weryfikuje ich istnienie. */
function select(input: Record<string, unknown>, scheduler: Scheduler): Selection {
  const everything = input["all"] === true;
  const many = Array.isArray(input["ids"]) ? [...new Set(input["ids"] as string[])] : null;
  const single = typeof input["id"] === "string" ? input["id"] : null;
  if ([everything, many !== null, single !== null].filter(Boolean).length !== 1)
    throw new ToolError("invalid_argument", "Wymagane jest dokładnie jedno z pól id, ids, all.");
  if (everything) return { tasks: scheduler.tasks.map((task) => task.definition), mass: true };
  const wanted = many ?? [single ?? ""];
  const missing = wanted.filter((id) => scheduler.task(id) === undefined);
  if (missing.length > 0) throw new ToolError("not_found", "Brak zadań: " + missing.join(", ") + ".", "Wykaz zadań zwraca CronList.");
  return { tasks: wanted.flatMap((id) => scheduler.task(id)?.definition ?? []), mass: wanted.length > 1 };
}

/** Buduje dane strukturalne wskazanych zadań na potrzeby wyniku narzędzia. */
function rows(tasks: readonly TaskDefinition[], scheduler: Scheduler, now: number): Record<string, unknown>[] {
  return tasks.map((task) => taskData(task, scheduler.runtimeOf(task.id), now));
}

/** Tworzy plan usunięcia wskazanych zadań i zwraca jego podgląd bez trwałej zmiany; wykonanie wymaga ponownego wywołania z identyfikatorem planu. */
function previewDelete(input: Record<string, unknown>, tasks: TaskDefinition[], scheduler: Scheduler, context: ToolContext): ToolResult {
  const now = context.clock.now();
  if (tasks.length === 0) return { text: "brak zadań", data: [] };
  const ids = tasks.map((task) => task.id);
  const plan = openSafety(context).plans.create({ tool: TOOL, kind: "delete", summary: "usunięcie zadań " + ids.join(", "), files: ids.map((id) => scheduler.store.definitionPath(id)), payload: { ids } });
  const lead = plan.id + ": podgląd usunięcia " + ids.length + " zadań; wykonanie: plan_id=" + plan.id;
  const lines = tasks.map((task) => "  " + taskLine(task, scheduler.runtimeOf(task.id), now));
  return present(input, rows(tasks, scheduler, now).map((row) => ({ ...row, plan_id: plan.id })), lines, lead);
}

/** Anuluje terminy usuwanych zadań i zatrzymuje ich działające uruchomienia; zwraca zatrzymane zadania w tle. */
function release(ids: readonly string[], scheduler: Scheduler, context: ToolContext): string[] {
  const stopped: string[] = [];
  for (const id of ids) {
    const runtime = scheduler.store.runtime(id);
    if (scheduler.isRunning(runtime) && runtime.running !== null && context.work.stop(runtime.running, "usunięcie zadania " + id).found) stopped.push(runtime.running);
    if (runtime.queued) scheduler.store.saveRuntime(id, { ...runtime, queued: false });
    scheduler.disarm(id);
  }
  return stopped;
}

/** Usuwa definicje do kosza sesji jedną transakcją; działające uruchomienia dostają sygnał zatrzymania. */
async function executeDelete(input: Record<string, unknown>, tasks: TaskDefinition[], scheduler: Scheduler, context: ToolContext): Promise<ToolResult> {
  const now = context.clock.now();
  const ids = tasks.map((task) => task.id);
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: ids.join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na usunięcie zadań" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  const data = rows(tasks, scheduler, now);
  const transaction = openSafety(context).changes.begin({ tool: TOOL, summary: "usunięcie zadań " + ids.join(", ") });
  for (const id of ids) transaction.remove(scheduler.store.definitionPath(id));
  const operation = transaction.commit();
  const stopped = release(ids, scheduler, context);
  context.audit({ event: "cron_delete", cron: ids, operation: operation?.id ?? null });
  const subject = ids.length === 1 ? (ids[0] ?? "") : ids.length + ": " + ids.join(", ");
  const undo = operation === null ? "" : " (" + operation.id + ", przywraca Undo)";
  return present(input, data.map((row) => ({ ...row, state: "deleted", operation: operation?.id ?? null })), ["usunięto " + subject + undo + (stopped.length === 0 ? "" : " zatrzymano " + stopped.join(", "))]);
}

/** Usuwa zadania: pojedyncze od razu, a obejmujące wiele zadań przez podgląd z planem, który wykonuje kolejne wywołanie. */
async function deleteTasks(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const scheduler = schedulerFor(context);
  if (typeof input["plan_id"] === "string") {
    const plan = openSafety(context).plans.redeem<{ ids: string[] }>(input["plan_id"], TOOL);
    return executeDelete(input, plan.payload.ids.map((id) => scheduler.store.load(id)), scheduler, context);
  }
  const selection = select(input, scheduler);
  return selection.mass ? previewDelete(input, selection.tasks, scheduler, context) : executeDelete(input, selection.tasks, scheduler, context);
}

/** Liczy termin od chwili wznowienia i ustawia go w rdzeniu; terminy z czasu wstrzymania przepadają. */
function resume(scheduler: Scheduler, definition: TaskDefinition, runtime: TaskRuntime, now: number): void {
  Object.assign(runtime, { queued: false, next_run: scheduler.first(definition, now) });
  scheduler.arm(definition, runtime, now);
  scheduler.store.saveRuntime(definition.id, runtime);
}

/** Wstrzymuje albo wznawia zadania; zadania w innym stanie są pomijane i wymieniane w wyniku. */
function switchTasks(input: Record<string, unknown>, context: ToolContext, pause: boolean): ToolResult {
  const scheduler = schedulerFor(context);
  const now = context.clock.now();
  const changed: TaskDefinition[] = [];
  const untouched: string[] = [];
  for (const task of select(input, scheduler).tasks) {
    const runtime = scheduler.runtimeOf(task.id);
    if (statusOf(task, runtime, now) !== (pause ? "active" : "paused")) {
      untouched.push(task.id);
      continue;
    }
    const switched = { ...task, paused: pause };
    if (pause) scheduler.disarm(task.id);
    else resume(scheduler, switched, runtime, now);
    scheduler.store.save(switched);
    changed.push(switched);
  }
  context.audit({ event: pause ? "cron_pause" : "cron_resume", cron: changed.map((task) => task.id) });
  const described = changed.map((task) => task.id + (pause ? "" : " następne " + formatMoment(scheduler.runtimeOf(task.id).next_run, now)));
  const lines = [
    changed.length === 0 ? "" : (pause ? "wstrzymano " : "wznowiono ") + described.join(", "),
    untouched.length === 0 ? "" : "bez zmian (inny stan): " + untouched.join(", "),
  ];
  return present(input, rows(changed, scheduler, now), [lines.filter((line) => line !== "").join("\n")]);
}

/**
 * Definicja narzędzia CronDelete, które usuwa, wstrzymuje albo wznawia zadania harmonogramu sesji
 * wskazane identyfikatorami. Wynikiem jest zestawienie zadań, których stan został zmieniony, oraz
 * zadań pozostawionych bez zmian. Błędy argumentów są zgłaszane jako `ToolError`, a efektem ubocznym
 * jest modyfikacja magazynu harmonogramu i przestawienie terminów zegara.
 */
const cronDelete = defineCommandTool({
  name: TOOL,
  description:
    "Usuwa, wstrzymuje albo wznawia zadania harmonogramu sesji. Usunięcie jednego zadania (id) wykonuje się od razu; usunięcie wielu (ids) albo wszystkich (all=true) zwraca najpierw podgląd z plan_id, " +
    "a wykonuje je drugie wywołanie z plan_id. Definicja trafia do kosza sesji i wraca przez Undo; działające uruchomienie zadania jest zatrzymywane. " +
    "Do przerwy w działaniu zadania służy action=pause i action=resume zamiast usuwania i ponownego tworzenia.",
  sideEffects: "write",
  defaultCommand: "delete",
  shared: SHARED,
  annotations: { destructiveHint: true },
  commands: {
    delete: {
      description: "usuwa zadania do kosza sesji; kolejne terminy nie są uruchamiane",
      properties: { ...TARGETS, plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu usunięcia wielu zadań; wykonuje plan. Domyślnie brak." } },
      run: deleteTasks,
    },
    pause: { description: "wstrzymuje zadania aktywne bez usuwania; terminy z czasu wstrzymania przepadają", properties: TARGETS, run: async (input, context) => switchTasks(input, context, true) },
    resume: { description: "wznawia zadania wstrzymane; następny termin liczony od chwili wznowienia", properties: TARGETS, run: async (input, context) => switchTasks(input, context, false) },
  },
});

export { cronDelete };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
