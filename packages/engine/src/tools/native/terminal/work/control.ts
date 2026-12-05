// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/control.ts
// Responsibility:   moduł realizuje polecenia narzędzia Work, które zatrzymują, ponawiają, wstrzymują i wznawiają zadania, wypisują sesje terminala oraz ustawiają limity, priorytety i liczniki czasu zadań.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów common, host i records programu zadań w tle.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, isFinished } from "../../core/index.ts";
import type { OperatorLimits, ToolContext, ToolResult, WorkRecord } from "../../core/index.ts";
import { controllable, optionalHost, present, requireControllable, requireHost, requireOperator, requirePermission, signalGroups } from "./common.ts";
import type { Input } from "./common.ts";
import { TERMINAL_SERVICE } from "./host.ts";
import type { TerminalSessions, WorkHost } from "./host.ts";
import { isControl, selectWork, shortDuration, visibleWorks, workFiles } from "./records.ts";

const DEFAULT_GRACE_S = 5;

function activeWorks(context: ToolContext, tool: unknown): WorkRecord[] {
  return visibleWorks(context, workFiles(context)).filter(
    (record) => !isFinished(record) && !isControl(record) && record.id !== context.call.id && (tool === undefined || record.tool === tool) && controllable(context, record),
  );
}

function stopTargets(input: Input, context: ToolContext): WorkRecord[] {
  if (input["all"] === true || (input["tool"] !== undefined && input["work_id"] === undefined && input["work_ids"] === undefined)) return activeWorks(context, input["tool"]);
  const ids = Array.isArray(input["work_ids"]) ? (input["work_ids"] as string[]) : [input["work_id"]];
  if (ids[0] === undefined) throw new ToolError("invalid_argument", "stop wymaga work_id, work_ids, tool albo all=true.");
  const files = workFiles(context);
  const records = ids.map((id) => selectWork(context, files, id));
  for (const record of records) requireControllable(context, record);
  return records;
}

/**
 * Zatrzymuje zadanie. TERM bez własnej zwłoki wykonuje rdzeń (TERM, po karencji KILL); inny sygnał
 * trafia do grup procesów, a zadanie nadal czynne po zwłoce zatrzymuje rdzeń. Funkcja nie czeka na zakończenie zadania.
 */
function stopOne(record: WorkRecord, input: Input, context: ToolContext, host: WorkHost | null): string {
  if (isFinished(record)) return record.id + " już zakończone";
  const signal = typeof input["signal"] === "string" ? input["signal"] : "TERM";
  const reason = "zatrzymane poleceniem Work (" + signal + ")";
  if (host?.suspended.delete(record.id) === true) signalGroups(record.pids, "SIGCONT");
  const direct = signal === "TERM" && input["grace_s"] === undefined;
  if (direct || record.state === "queued" || record.pids.length === 0) {
    context.work.stop(record.id, reason);
    return record.id;
  }
  signalGroups(record.pids, ("SIG" + signal) as NodeJS.Signals);
  const graceMs = signal === "KILL" ? 0 : (typeof input["grace_s"] === "number" ? input["grace_s"] : DEFAULT_GRACE_S) * 1000;
  const settle = (): void => {
    const current = context.work.get(record.id);
    if (current !== undefined && !isFinished(current)) context.work.stop(record.id, reason);
  };
  if (graceMs === 0) settle();
  else context.clock.setTimeout(settle, graceMs, { unref: true });
  return record.id;
}

/**
 * Zatrzymuje wskazane albo wszystkie aktywne zadania w tle, o ile wywołujący może nimi sterować.
 *
 * @param input Dane wejściowe wywołania.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z zestawieniem zatrzymanych zadań.
 */
async function stopCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const targets = stopTargets(input, context);
  if (targets.length === 0) return present(input, "brak zadań do zatrzymania", []);
  await requirePermission(context, input, "stop " + targets.map((record) => record.id).join(","));
  const host = optionalHost(context);
  const done = targets.map((record) => stopOne(record, input, context, host));
  const stopping = done.filter((entry) => !entry.includes(" "));
  const skipped = done.filter((entry) => entry.includes(" "));
  const lines = [...(stopping.length > 0 ? ["zatrzymywane (" + (input["signal"] ?? "TERM") + "): " + stopping.join(" ")] : []), ...skipped];
  return present(input, lines.join("\n"), { stopping, skipped: skipped.length });
}

/** Ponawia wywołanie z zapisanym wejściem jako nowe zadanie; wynik nowego zadania przyjdzie zdarzeniem. */
async function rerunCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const host = requireHost(context, "Ponowienie");
  const record = selectWork(context, workFiles(context), String(input["work_id"]));
  requireControllable(context, record);
  if (isControl(record)) throw new ToolError("rerun_unavailable", "Wywołań narzędzia " + record.tool + " nie ponawia się.");
  const call = host.recorded(record.id);
  if (call === undefined) throw new ToolError("rerun_unavailable", "Brak zapisanego wejścia zadania " + record.id + ".", "Wywołaj narzędzie " + record.tool + " ponownie.");
  await requirePermission(context, input, "rerun " + record.id + " (" + call.tool + ")");
  const receipt = host.submit(call.tool, call.input);
  if (!receipt.accepted || receipt.id === null) throw new ToolError(receipt.error?.code ?? "rejected", receipt.error?.message ?? "Ponowienie odrzucone.");
  return present(input, receipt.text + " (ponowienie " + record.id + ", " + call.tool + ")", { id: receipt.id, source: record.id, tool: call.tool });
}

/**
 * Wypisuje sesje terminala udostępnione przez program terminala.
 *
 * @param input Dane wejściowe wywołania.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z wykazem sesji terminala.
 */
async function sessionsCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  let sessions: TerminalSessions;
  try {
    sessions = context.service<TerminalSessions>(TERMINAL_SERVICE);
  } catch {
    return present(input, "wykaz sesji terminala niedostępny (brak usługi " + TERMINAL_SERVICE + ")", []);
  }
  const rows = typeof sessions.sessions === "function" ? sessions.sessions() : [];
  const lines = rows.map((row) => [row.name, row.pid ?? "-", row.busy ? "BUSY" : "IDLE", row.work_id ?? "", row.cwd].filter((part) => part !== "").join(" "));
  return present(input, lines.length === 0 ? "brak sesji terminala" : lines.join("\n"), rows);
}

function suspendTargets(input: Input, context: ToolContext): WorkRecord[] {
  if (typeof input["work_id"] === "string") return [selectWork(context, workFiles(context), input["work_id"])];
  return input["all"] === true ? activeWorks(context, undefined).filter((record) => record.state === "running") : [];
}

/** Wstrzymuje start zadań z kolejki; z `work_id` albo `all` wstrzymuje także procesy sygnałem STOP. */
async function pauseCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  await requireOperator(context, input, "pause");
  const host = optionalHost(context);
  const parts: string[] = [];
  if (input["work_id"] === undefined) parts.push(requireHost(context, "Wstrzymanie kolejki").pause() ? "kolejka wstrzymana" : "kolejka była już wstrzymana");
  const suspended = suspendTargets(input, context).filter((record) => signalGroups(record.pids, "SIGSTOP") > 0);
  for (const record of suspended) host?.suspended.add(record.id);
  if (suspended.length > 0) parts.push("procesy wstrzymane: " + suspended.map((record) => record.id).join(" "));
  if (parts.length === 0) throw new ToolError("not_running", "Wskazane zadanie nie ma działających procesów.");
  return present(input, parts.join("; "), { paused: host?.paused ?? false, suspended: suspended.map((record) => record.id) });
}

/**
 * Wznawia start zadań z kolejki oraz procesy wstrzymane wcześniej poleceniem wstrzymania. Wymaga roli Operatora.
 *
 * @param input Dane wejściowe wywołania.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z opisem wznowionych zadań.
 */
async function resumeCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  await requireOperator(context, input, "resume");
  const host = optionalHost(context);
  const parts: string[] = [];
  if (input["work_id"] === undefined && host !== null) parts.push(host.resume() ? "kolejka wznowiona" : "kolejka nie była wstrzymana");
  const ids = typeof input["work_id"] === "string" ? [input["work_id"]] : [...(host?.suspended ?? [])];
  const resumed = ids.filter((id) => signalGroups(context.work.get(id)?.pids ?? [], "SIGCONT") > 0);
  for (const id of ids) host?.suspended.delete(id);
  if (resumed.length > 0) parts.push("procesy wznowione: " + resumed.join(" "));
  return present(input, parts.length === 0 ? "nic do wznowienia" : parts.join("; "), { paused: host?.paused ?? false, resumed });
}

function requestedLimits(input: Input, host: WorkHost): OperatorLimits {
  const limits: OperatorLimits = {};
  const current = host.limits();
  if (typeof input["parallel"] === "number") limits.parallel = input["parallel"];
  if (typeof input["queue_max"] === "number") limits.queueMax = input["queue_max"];
  const tool = typeof input["tool"] === "string" ? input["tool"].toUpperCase() : null;
  if (tool !== null && typeof input["tool_parallel"] === "number") limits.parallelPerTool = { ...current.parallelPerTool, [tool]: input["tool_parallel"] };
  if (tool !== null && typeof input["tool_priority"] === "number") limits.priorities = { ...current.priorities, [tool]: input["tool_priority"] };
  return limits;
}

function perToolText(label: string, values: Record<string, number>): string {
  const entries = Object.entries(values);
  return entries.length === 0 ? "" : label + ": " + entries.map(([tool, value]) => tool + " " + value).join(", ");
}

/** Odczyt limitów Operatora; zmiana wymaga zgody Operatora i jest wykonywana przez wykonawcę. */
async function limitsCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const host = optionalHost(context);
  if (host !== null) {
    const limits = requestedLimits(input, host);
    if (Object.keys(limits).length > 0) {
      if (host.paused && limits.parallel !== undefined) throw new ToolError("paused", "Kolejka jest wstrzymana; zmiana równoległości po action=resume.");
      await requireOperator(context, input, "limits");
      host.configure(limits);
    }
  }
  const settings = host?.limits() ?? context.settings;
  const active = activeWorks(context, undefined);
  const running = active.filter((record) => record.state === "running").length;
  const lines = [
    "równoległość " + (host?.paused === true ? "PAUSED" : settings.parallel) + " (działa " + running + ", kolejka " + (active.length - running) + "/" + settings.queueMax + ")",
    "timer po " + shortDuration(settings.timerThresholdMs) + ", stan co " + shortDuration(settings.timerIntervalMs) + "; wynik " + settings.resultLimit + " zn. (najwyżej " + settings.resultLimitMax + ")",
    perToolText("równoległość narzędzi", settings.parallelPerTool),
    perToolText("priorytety narzędzi", settings.priorities),
  ];
  const data = { parallel: settings.parallel, paused: host?.paused ?? false, running, queued: active.length - running, queue_max: settings.queueMax, per_tool: settings.parallelPerTool, priorities: settings.priorities };
  return present(input, lines.filter((line) => line !== "").join("\n"), data);
}

/**
 * Zmienia priorytet wskazanego zadania w kolejce zadań w tle.
 *
 * @param input Dane wejściowe wywołania.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z potwierdzeniem zmiany priorytetu.
 * @throws ToolError z kodem `service_missing`, gdy host zadań nie jest podłączony.
 */
async function priorityCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const host = requireHost(context, "Zmiana priorytetu");
  const id = String(input["work_id"]);
  await requireOperator(context, input, "priority");
  if (!host.prioritize(id, Number(input["priority"]))) throw new ToolError("not_queued", "Zadanie " + id + " nie czeka w kolejce; priorytet dotyczy zadań oczekujących.");
  return present(input, id + " priorytet " + input["priority"], { id, priority: input["priority"] });
}

function timerLine(record: WorkRecord, now: number, thresholdMs: number, intervalMs: number): string {
  const elapsed = now - record.acceptedAt;
  const head = record.id + " " + record.tool + " " + shortDuration(elapsed) + " ";
  if (!record.timer) return head + "timer za " + shortDuration(Math.max(0, thresholdMs - elapsed));
  return head + "timer czynny, stan za " + shortDuration(intervalMs - ((elapsed - thresholdMs) % intervalMs));
}

/** Wykaz timerów długich zadań; zmiana progu i okresu wymaga zgody Operatora. */
async function timersCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const host = optionalHost(context);
  const limits: OperatorLimits = {};
  if (typeof input["threshold_s"] === "number") limits.timerThresholdMs = input["threshold_s"] * 1000;
  if (typeof input["interval_s"] === "number") limits.timerIntervalMs = input["interval_s"] * 1000;
  if (Object.keys(limits).length > 0) {
    await requireOperator(context, input, "timers");
    requireHost(context, "Zmiana timerów").configure(limits);
  }
  const settings = host?.limits() ?? context.settings;
  const now = context.clock.now();
  const active = activeWorks(context, input["tool"]);
  const lines = ["próg " + shortDuration(settings.timerThresholdMs) + ", okres " + shortDuration(settings.timerIntervalMs), ...active.map((record) => timerLine(record, now, settings.timerThresholdMs, settings.timerIntervalMs))];
  const data = { threshold_s: settings.timerThresholdMs / 1000, interval_s: settings.timerIntervalMs / 1000, works: active.map((record) => ({ id: record.id, tool: record.tool, timer: record.timer })) };
  return present(input, lines.join("\n"), data);
}

export { stopCommand, rerunCommand, sessionsCommand, pauseCommand, resumeCommand, limitsCommand, priorityCommand, timersCommand };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
