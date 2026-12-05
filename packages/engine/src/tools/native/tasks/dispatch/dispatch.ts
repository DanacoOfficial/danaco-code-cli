// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/dispatch/dispatch.ts
// Responsibility:   moduł planuje i wykonuje przekazanie gotowych zadań sesji agentom działającym w tle, prowadzi kolejne fale przekazań, pilnuje limitu agentów i budżetu oraz udostępnia podgląd, uruchomienie, stan i zatrzymanie przekazania.
// Dependencies:     moduł korzysta z warstwy narzędzi natywnych oraz modułów dispatcher, plan, ports, render i store programu przekazywania.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, defineCommandTool, errorText } from "../../core/index.ts";
import type { EnvSource, JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../../core/index.ts";
import { Dispatcher, STOP_REASON } from "./dispatcher.ts";
import type { DispatchRecord, DispatchState, DispatcherDeps, DoneMode } from "./dispatcher.ts";
import { planFingerprint } from "./plan.ts";
import type { DispatchOptions, DispatchPlan } from "./plan.ts";
import { AGENTS_SERVICE, TASKS_SERVICE } from "./ports.ts";
import type { AgentRequest, AgentsPort, TaskPriority, TasksPort } from "./ports.ts";
import { listLine, renderDispatch, renderPlan } from "./render.ts";
import { RecordStore } from "./store.ts";

type Input = Record<string, unknown>;

const TOOL = "TaskDispatch";
const AREA = "tasks/dispatch";
const SETTING_PREFIX = "DANACO_CODE_CLI_TOOLS_TASKS_DISPATCH_";
const READ_ONLY_TYPES = ["rozpoznanie", "weryfikator", "planowanie"];
const AGENT_KEYS = ["type", "role", "model", "effort", "directory", "max_turns", "worktree"] as const;
const CONTROL_KEYS = ["action", "plan_id", "max_chars"];
/** Pula równoległości długich przekazań, wspólna z turami agentów; nie zajmuje limitu wspólnego zadań. */
const POOL = "agent";

/** Kontrolery przekazań działających w tym procesie; klucz łączy katalog sesji z identyfikatorem. */
const active = new Map<string, AbortController>();

function operatorNumber(env: EnvSource, name: string, fallback: number): number {
  const raw = (env[SETTING_PREFIX + name] ?? "").trim();
  const value = Number(raw);
  return raw === "" || !Number.isFinite(value) || value < 0 ? fallback : value;
}

function dispatches(context: ToolContext): RecordStore<DispatchRecord> {
  return new RecordStore<DispatchRecord>(context.session, AREA, "dispatch");
}

function activeKey(context: ToolContext, id: string): string {
  return context.session.dir + "\n" + id;
}

/** Wartość z wywołania przycięta do limitu Operatora; zero po obu stronach oznacza brak limitu. */
function capped(requested: unknown, top: number): number {
  const wanted = typeof requested === "number" ? requested : 0;
  if (top === 0) return wanted;
  return wanted === 0 ? top : Math.min(wanted, top);
}

/** Limit agentów fali: zero oznacza brak limitu, wartość ułamkowa jest zaokrąglana w dół do co najmniej 1. */
function agentLimit(value: number): number {
  return value <= 0 ? Number.POSITIVE_INFINITY : Math.max(1, Math.floor(value));
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function dispatchOptions(params: Input, env: EnvSource): DispatchOptions {
  const type = typeof params["type"] === "string" ? params["type"] : "";
  return {
    tasks: Array.isArray(params["tasks"]) ? texts(params["tasks"]).map((id) => id.replace(/^#/, "")) : null,
    tags: texts(params["tags"]),
    minPriority: (params["min_priority"] as TaskPriority | undefined) ?? "low",
    maxAgents: agentLimit(capped(params["max_agents"], operatorNumber(env, "MAX_AGENTS", 4))),
    budgetPerTask: typeof params["budget_usd"] === "number" ? params["budget_usd"] : 0,
    budgetCap: operatorNumber(env, "BUDGET_USD_MAX", 0),
    budgetTotal: capped(params["budget_total_usd"], operatorNumber(env, "BUDGET_TOTAL_USD", 0)),
    defaultScope: texts(params["default_scope"]),
    readOnly: READ_ONLY_TYPES.includes(type),
  };
}

function agentDefaults(params: Input): Partial<AgentRequest> {
  const defaults: Record<string, unknown> = {};
  for (const key of AGENT_KEYS) if (params[key] !== undefined) defaults[key] = params[key];
  return defaults as Partial<AgentRequest>;
}

function dispatcherDeps(params: Input, context: ToolContext, signal: AbortSignal): DispatcherDeps {
  const store = dispatches(context);
  const onDone = (params["on_done"] as DoneMode | undefined) ?? "review";
  const waves = typeof params["waves"] === "number" ? params["waves"] : 1;
  if (waves > 1 && onDone !== "complete") throw new ToolError("invalid_argument", "Parametr waves powyżej 1 wymaga on_done=complete.", "Kolejna fala obejmuje zadania odblokowane zamknięciem poprzednich.");
  return {
    agents: context.service<AgentsPort>(AGENTS_SERVICE),
    tasks: context.service<TasksPort>(TASKS_SERVICE),
    clock: context.clock,
    signal,
    graceMs: context.settings.stopGraceMs,
    options: dispatchOptions(params, context.env),
    agentDefaults: agentDefaults(params),
    instructions: typeof params["instructions"] === "string" ? params["instructions"] : "",
    onDone,
    maxWaves: Math.min(waves, Math.max(1, Math.floor(operatorNumber(context.env, "MAX_WAVES", 5)))),
    save: (record) => void store.save(record),
    emit: (note) => context.emit(note),
  };
}

function selectionParams(input: Input): Input {
  return Object.fromEntries(Object.entries(input).filter(([name]) => !CONTROL_KEYS.includes(name)));
}

/** Nowy rekord; wywołujący zapisuje go przed pierwszym oddaniem sterowania, aby równoległe wywołanie nie dostało tego samego identyfikatora. */
function newRecord(context: ToolContext, params: Input): DispatchRecord {
  const now = context.clock.now();
  return { id: dispatches(context).nextId(), state: "planned", work: context.call.id, params, fingerprint: "", waves: 0, assignments: [], deferred: [], spent_usd: 0, created_at: now, updated_at: now };
}

function resultData(record: DispatchRecord, store: RecordStore<DispatchRecord>): Record<string, unknown> {
  return { dispatch_id: record.id, state: record.state, spent_usd: record.spent_usd, state_path: store.path(record.id), agents: record.assignments.map((entry) => entry.agent).filter((agent) => agent !== null) };
}

async function planCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = newRecord(context, selectionParams(input));
  const deps = dispatcherDeps(record.params, context, context.signal);
  const plan = new Dispatcher(record, deps).plan();
  record.fingerprint = planFingerprint(plan);
  record.deferred = plan.deferred;
  dispatches(context).save(record);
  return { text: renderPlan(record.id, plan, deps.options), data: { plan_id: record.id, selected: plan.selected.map((item) => item.task.id), deferred: plan.deferred } };
}

/** Rekord wykonania: nowy z parametrów wywołania albo plan z podglądu, o ile nie został już wykonany. */
function recordForRun(input: Input, context: ToolContext): DispatchRecord {
  if (typeof input["plan_id"] !== "string") return newRecord(context, selectionParams(input));
  const extra = Object.keys(selectionParams(input));
  if (extra.length > 0) throw new ToolError("invalid_argument", "Parametr plan_id wyklucza parametry wyboru: " + extra.join(", ") + ".");
  const record = dispatches(context).load(input["plan_id"]);
  if (record === undefined) throw new ToolError("not_found", "Brak planu " + input["plan_id"] + ".");
  if (record.state !== "planned") throw new ToolError("stale_plan", "Plan " + record.id + " został już wykonany (" + record.state + ").", "Polecenie plan tworzy nowy plan.");
  return record;
}

function requireFreshPlan(record: DispatchRecord, plan: DispatchPlan): void {
  if (record.fingerprint === "" || record.fingerprint === planFingerprint(plan)) return;
  const now = plan.selected.map((item) => "#" + item.task.id).join(", ") || "brak";
  throw new ToolError("stale_plan", "Plan " + record.id + " stracił ważność: zbiór gotowych zadań, zakres albo budżet uległy zmianie (teraz: " + now + ").", "Polecenie plan tworzy nowy plan.");
}

async function requirePermission(context: ToolContext, input: Input, target: string): Promise<void> {
  const decision = await context.permission({ tool: TOOL, sideEffects: "exec", input, target });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na przekazanie zadań agentom" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
}

/** Prowadzi przekazanie jako zadanie w tle: rejestruje kontroler zatrzymania, zapisuje stan i składa rozliczenie. */
async function conduct(context: ToolContext, record: DispatchRecord, controller: AbortController, work: () => Promise<DispatchState>): Promise<ToolResult> {
  const store = dispatches(context);
  const onAbort = (): void => controller.abort();
  if (context.signal.aborted) controller.abort();
  else context.signal.addEventListener("abort", onAbort, { once: true });
  const key = activeKey(context, record.id);
  active.set(key, controller);
  record.state = "running";
  record.work = context.call.id;
  record.pid = process.pid;
  store.save(record);
  try {
    const state = await work();
    context.audit({ event: "dispatch_end", dispatch: record.id, state, spent_usd: record.spent_usd });
    return { text: renderDispatch(record), isError: state !== "done", data: resultData(record, store) };
  } finally {
    active.delete(key);
    context.signal.removeEventListener("abort", onAbort);
  }
}

/** Przekazuje zadania i prowadzi je do końca tury agentów; zadanie w tle trwa tyle, co przekazanie, a wynik doręcza rdzeń. */
async function runCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const store = dispatches(context);
  const record = recordForRun(input, context);
  const controller = new AbortController();
  const dispatcher = new Dispatcher(record, dispatcherDeps(record.params, context, controller.signal));
  const plan = dispatcher.plan();
  requireFreshPlan(record, plan);
  record.fingerprint = planFingerprint(plan);
  record.deferred = plan.deferred;
  if (plan.selected.length === 0) {
    record.state = "done";
    store.save(record);
    return { text: renderDispatch(record), data: resultData(record, store) };
  }
  store.save(record);
  await requirePermission(context, input, "zadania " + plan.selected.map((item) => "#" + item.task.id).join(", "));
  if (store.load(record.id)?.state !== "planned") throw new ToolError("stale_plan", "Plan " + record.id + " został już wykonany przez inne wywołanie.", "Polecenie plan tworzy nowy plan.");
  context.audit({ event: "dispatch_run", dispatch: record.id, tasks: plan.selected.map((item) => item.task.id) });
  return conduct(context, record, controller, () => dispatcher.run(plan));
}

function loadDispatch(context: ToolContext, id: string): DispatchRecord {
  const record = dispatches(context).load(id);
  if (record === undefined) throw new ToolError("not_found", "Brak przekazania " + id + ".", "Polecenie status bez dispatch_id podaje wykaz.");
  return record;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Przekazanie zapisane jako działające, którego nie prowadzi ten ani inny żywy proces sesji, jest przerwane. */
function isInterrupted(record: DispatchRecord, context: ToolContext): boolean {
  if (record.state !== "running" || active.has(activeKey(context, record.id))) return false;
  return record.pid === undefined || record.pid === process.pid || !processAlive(record.pid);
}

/** Wznawia przekazanie przerwane końcem procesu: rozlicza agentów według ich stanu i prowadzi dalsze fale. */
async function resumeCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = loadDispatch(context, String(input["dispatch_id"]));
  const refuse = (): never => {
    throw new ToolError("invalid_state", "Przekazanie " + record.id + " nie jest przerwane (" + record.state + ").", "Wznowienie dotyczy przekazania w stanie interrupted z polecenia status.");
  };
  if (!isInterrupted(record, context)) refuse();
  const controller = new AbortController();
  const dispatcher = new Dispatcher(record, dispatcherDeps(record.params, context, controller.signal));
  const open = record.assignments.filter((entry) => entry.state === "running").map((entry) => "#" + entry.task);
  await requirePermission(context, input, "wznowienie " + record.id + ": zadania " + (open.join(", ") || "—"));
  if (!isInterrupted(record, context)) refuse();
  context.audit({ event: "dispatch_resume", dispatch: record.id, tasks: open });
  return conduct(context, record, controller, () => dispatcher.resume());
}

async function listCommand(_input: Input, context: ToolContext): Promise<ToolResult> {
  const records = dispatches(context).list();
  if (records.length === 0) return { text: "brak przekazań w sesji" };
  return { text: records.map((record) => listLine(record, isInterrupted(record, context))).join("\n"), data: { count: records.length } };
}

async function statusCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  if (typeof input["dispatch_id"] !== "string") return listCommand(input, context);
  const record = loadDispatch(context, input["dispatch_id"]);
  return { text: renderDispatch(record, isInterrupted(record, context)), data: resultData(record, dispatches(context)) };
}

async function stopCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const record = loadDispatch(context, String(input["dispatch_id"]));
  const controller = active.get(activeKey(context, record.id));
  context.audit({ event: "dispatch_stop", dispatch: record.id });
  if (controller !== undefined) {
    controller.abort();
    return { text: record.id + ": zatrzymywanie; wynik doręczy zadanie " + record.work };
  }
  if (record.state !== "running") return { text: record.id + " " + record.state + ": przekazanie nie działa" };
  const agents = context.service<AgentsPort>(AGENTS_SERVICE);
  const tasks = context.service<TasksPort>(TASKS_SERVICE);
  const running = record.assignments.filter((entry) => entry.state === "running");
  for (const entry of running) {
    if (entry.agent !== null) agents.stop(entry.agent, STOP_REASON);
    entry.state = "released";
    entry.reason = STOP_REASON;
    try {
      tasks.update({ taskId: entry.task, status: "pending", owner: "", note: record.id + ": released — " + STOP_REASON });
    } catch (failure) {
      entry.reason += "; lista zadań: " + errorText(failure);
    }
  }
  record.state = "stopped";
  record.updated_at = context.clock.now();
  dispatches(context).save(record);
  return { text: record.id + " stopped: zwolniono zadania " + (running.map((entry) => "#" + entry.task).join(", ") || "—") };
}

const DISPATCH_ID: JsonSchemaProperty = { type: "string", pattern: "^dispatch-[0-9]+$", description: "Identyfikator przekazania z wyniku polecenia run albo plan. Domyślnie brak." };

const SELECTION: Record<string, JsonSchemaProperty> = {
  tasks: { type: "array", items: { type: ["string", "integer"], pattern: "^#?[0-9]{1,9}$", minimum: 1 }, minItems: 1, maxItems: 200, description: "Numery zadań do przekazania (liczby albo napisy, także z prefiksem #); zadanie niegotowe trafia do odroczonych z powodem. Domyślnie wszystkie gotowe zadania." },
  tags: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "Przekazuje wyłącznie zadania z co najmniej jednym z tagów. Domyślnie brak filtra." },
  min_priority: { type: "string", enum: ["low", "normal", "high", "urgent"], description: "Najniższy priorytet przekazywanych zadań. Domyślnie low." },
  max_agents: { type: "integer", minimum: 1, maximum: 64, description: "Najwyższa liczba zadań przekazanych w jednej fali, przycinana do limitu Operatora. Domyślnie limit Operatora (4)." },
  budget_usd: { type: "number", minimum: 0, description: "Budżet w USD agenta zadania, które nie ma własnego budżetu, przycinany do limitu Operatora. Domyślnie 0 (bez budżetu)." },
  budget_total_usd: { type: "number", minimum: 0, description: "Budżet łączny przekazania w USD; zadania ponad kwotę są odraczane. Domyślnie 0 (limit Operatora albo brak limitu)." },
  default_scope: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "Zakres zapisu (ścieżki bezwzględne) dla zadań bez własnego write_scope. Domyślnie brak: zadanie bez zakresu jest odraczane, o ile typ agenta nie jest tylko do odczytu." },
  type: { type: "string", enum: ["ogolny", "orkiestrator", "planowanie", "rozpoznanie", "weryfikator", "wykonawca"], description: "Typ agentów; rozpoznanie, weryfikator i planowanie nie wymagają zakresu zapisu. Domyślnie typ z roli albo konta." },
  role: { type: "string", enum: ["researcher", "executor", "controller", "debugger"], description: "Rola ustawiająca wartości domyślne agentów. Domyślnie brak roli." },
  model: { type: "string", minLength: 1, description: "Model agentów. Domyślnie model roli, konta albo typu." },
  effort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"], description: "Wysiłek modelu agentów. Domyślnie wartość z roli albo konta." },
  directory: { type: "string", minLength: 1, description: "Katalog roboczy agentów jako ścieżka bezwzględna. Domyślnie katalog roboczy sesji." },
  max_turns: { type: "integer", minimum: 1, description: "Limit tur każdego agenta. Domyślnie wartość z roli." },
  worktree: { type: "boolean", description: "Przydziela każdemu agentowi własny git worktree. Domyślnie wartość z roli." },
  instructions: { type: "string", maxLength: 4000, description: "Tekst dopisywany do zadania każdego agenta (zakazy, standardy, oczekiwany wynik). Domyślnie brak." },
  on_done: { type: "string", enum: ["review", "complete"], description: "Skutek deklaracji WYKONANE: review zostawia zadanie w toku do przeglądu, complete zamyka zadanie. Domyślnie review." },
  waves: { type: "integer", minimum: 1, maximum: 10, description: "Najwyższa liczba fal; kolejna fala przekazuje zadania odblokowane zamknięciem poprzednich i wymaga on_done=complete. Domyślnie 1." },
};

/** Narzędzie przekazania zadań: plan bez skutków, wykonanie w tle do końca tury agentów, stan i zatrzymanie. */
const taskDispatch: ToolDefinition = defineCommandTool({
  name: TOOL,
  description:
    "Przekazuje gotowe zadania sesji (zależności spełnione) agentom w tle z rozłącznym zakresem zapisu i budżetem, ustawia przypisanie i status zadań. Wynik z rozliczeniem każdego zadania zostaje doręczony samoczynnie po zakończeniu tur agentów. " +
    "Polecenia status, list i stop odpowiadają od razu, także gdy przekazanie trwa; przekazanie przerwane końcem procesu (stan interrupted) wznawia resume.",
  sideEffects: "exec",
  defaultCommand: "plan",
  commands: {
    plan: { description: "pokazuje, które zadania zostaną przekazane i które odroczone, bez uruchamiania agentów", sideEffects: "read", properties: SELECTION, run: planCommand },
    run: {
      description: "przekazuje zadania agentom",
      properties: { ...SELECTION, plan_id: { type: "string", pattern: "^dispatch-[0-9]+$", description: "Identyfikator planu z polecenia plan; wykonuje dokładnie ten plan i wyklucza parametry wyboru. Domyślnie brak (plan z parametrów wywołania)." } },
      pool: POOL,
      run: runCommand,
    },
    resume: { description: "wznawia przekazanie przerwane końcem procesu: rozlicza agentów i prowadzi dalsze fale", properties: { dispatch_id: DISPATCH_ID }, required: ["dispatch_id"], pool: POOL, run: resumeCommand },
    status: { description: "zwraca stan przekazania albo wykaz przekazań sesji", sideEffects: "read", control: true, properties: { dispatch_id: DISPATCH_ID }, run: statusCommand },
    list: { description: "zwraca wykaz przekazań sesji, po wierszu na przekazanie", sideEffects: "read", control: true, run: listCommand },
    stop: { description: "zatrzymuje agentów przekazania i zwalnia ich zadania", control: true, properties: { dispatch_id: DISPATCH_ID }, required: ["dispatch_id"], run: stopCommand },
  },
});

export { taskDispatch };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
