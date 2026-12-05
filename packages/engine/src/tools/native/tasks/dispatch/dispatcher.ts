// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/dispatch/dispatcher.ts
// Responsibility:   moduł przekazuje wybrane zadania agentom, prowadzi każdego do końca tury, rozlicza koszt i wynik na podstawie deklaracji agenta, obsługuje kolejne fale przekazań oraz wznawia przekazanie przerwane zakończeniem procesu.
// Dependencies:     moduł korzysta z warstwy narzędzi natywnych oraz modułów plan i ports programu przekazywania.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { errorText } from "../../core/index.ts";
import type { Clock } from "../../core/index.ts";
import { planDispatch } from "./plan.ts";
import type { Assignment, Deferred, DispatchOptions, DispatchPlan } from "./plan.ts";
import { agentFinished, firstLine, usd } from "./ports.ts";
import type { AgentRequest, AgentSnapshot, AgentsPort, TaskUpdate, TasksPort } from "./ports.ts";

/** To stan przydziału zadania agentowi: w toku, ukończony, do przeglądu, zablokowany, zwolniony albo nieudany. */
type AssignmentState = "running" | "completed" | "review" | "blocked" | "released" | "failed";
/** To stan przekazania zadań: zaplanowane, w toku, zakończone, nieudane albo zatrzymane. */
type DispatchState = "planned" | "running" | "done" | "failed" | "stopped";
/** To sposób zamykania zadania po pracy agenta: skierowanie do przeglądu albo oznaczenie jako ukończone. */
type DoneMode = "review" | "complete";

/** Trwały zapis przydziału jednego zadania agentowi: zadanie, fala, agent, zakres zapisu, budżet, koszt i stan. */
interface AssignmentRecord {
  task: string;
  subject: string;
  wave: number;
  agent: number | null;
  scope: string[];
  budget_usd: number;
  cost_usd: number;
  state: AssignmentState;
  reason: string;
  summary: string;
  result_path: string;
}

/** Trwały zapis przekazania zadań: identyfikator, stan, zadanie w tle, parametry, odcisk parametrów i przydziały. */
interface DispatchRecord {
  id: string;
  state: DispatchState;
  work: string;
  /** Proces prowadzący przekazanie; pozwala odróżnić przekazanie przerwane od prowadzonego przez inny proces sesji. */
  pid?: number;
  params: Record<string, unknown>;
  fingerprint: string;
  waves: number;
  assignments: AssignmentRecord[];
  deferred: Deferred[];
  spent_usd: number;
  created_at: number;
  updated_at: number;
}

/** To zależności dyspozytora: porty agentów i zadań, zegar, sygnał przerwania, czas na zatrzymanie, opcje i domyślne parametry agenta. */
interface DispatcherDeps {
  agents: AgentsPort;
  tasks: TasksPort;
  clock: Clock;
  signal: AbortSignal;
  graceMs: number;
  options: DispatchOptions;
  agentDefaults: Partial<AgentRequest>;
  instructions: string;
  onDone: DoneMode;
  maxWaves: number;
  save(record: DispatchRecord): void;
  emit(note: string): void;
}

/** To powód zatrzymania przekazania zadań zapisywany w rekordach przerwanych przydziałów. */
const STOP_REASON = "zatrzymanie przekazania zadań";
const DECLARATION_PATTERN = /^\s*WYNIK\s*:\s*(WYKONANE|NIEWYKONANE)\b/gim;
const DECLARATION_REQUEST = "Zakończ odpowiedź wierszem „WYNIK: WYKONANE” albo „WYNIK: NIEWYKONANE” i jednym zdaniem uzasadnienia.";

/** Ostatnia deklaracja wyniku w odpowiedzi agenta; `null` oznacza brak deklaracji. */
function readDeclaration(text: string): boolean | null {
  const last = [...text.matchAll(DECLARATION_PATTERN)].at(-1)?.[1]?.toUpperCase();
  return last === undefined ? null : last === "WYKONANE";
}

/** To samowystarczalne zadanie agenta: temat, opis, kryterium ukończenia, zakres zapisu, budżet i wymagana deklaracja. */
function composeTask(item: Assignment, instructions: string): string {
  const { task } = item;
  const parts = ["Zadanie #" + task.id + ": " + task.subject];
  if (task.description !== "") parts.push(task.description);
  if (task.done_when !== "") parts.push("Kryterium ukończenia: " + task.done_when);
  parts.push(item.scope.length > 0 ? "Zakres zapisu (jedyne katalogi zmian): " + item.scope.join(", ") : "Zadanie bez zmian w plikach.");
  if (item.budget_usd > 0) parts.push("Budżet: " + usd(item.budget_usd));
  if (instructions !== "") parts.push(instructions);
  parts.push(DECLARATION_REQUEST);
  return parts.join("\n");
}

/** Przekazuje wybrane zadania agentom i prowadzi je do końca tury; kolejne fale obejmują zadania odblokowane. */
class Dispatcher {
  readonly #record: DispatchRecord;
  readonly #deps: DispatcherDeps;

  constructor(record: DispatchRecord, deps: DispatcherDeps) {
    this.#record = record;
    this.#deps = deps;
  }

  /** Plan na bieżącym stanie: zakresy pracujących agentów są zajęte, a budżet łączny pomniejszają koszty i rezerwy. */
  plan(): DispatchPlan {
    const { agents, tasks, options } = this.#deps;
    const occupied = agents
      .list()
      .filter((snapshot) => snapshot.state === "running" && snapshot.write_scope.length > 0)
      .map((snapshot) => ({ label: "agentem #" + snapshot.number, scope: snapshot.write_scope }));
    const committedUsd = this.#record.assignments.reduce((sum, entry) => sum + (entry.state === "running" ? entry.budget_usd : entry.cost_usd), 0);
    const plan = planDispatch({ ready: tasks.ready(), lookup: (id) => tasks.get(id), occupied, committedUsd, options });
    const handled = new Set(this.#record.assignments.map((entry) => entry.task));
    return { selected: plan.selected, deferred: plan.deferred.filter((item) => !handled.has(item.id)) };
  }

  async run(first: DispatchPlan): Promise<DispatchState> {
    let plan = first;
    while (plan.selected.length > 0) {
      this.#record.waves += 1;
      this.#record.deferred = plan.deferred;
      await this.#wave(plan);
      if (this.#lastWave()) break;
      plan = this.plan();
      this.#record.deferred = plan.deferred;
    }
    return this.#finish();
  }

  /** Wznawia przekazanie przerwane końcem procesu: rozlicza agentów zapisanych jako pracujący, potem prowadzi dalsze fale. */
  async resume(): Promise<DispatchState> {
    const open = this.#record.assignments.filter((entry) => entry.state === "running");
    for (const entry of open.filter((item) => item.agent === null)) {
      entry.state = "failed";
      entry.reason = "agent nie został uruchomiony przed przerwaniem";
    }
    await Promise.all(open.filter((entry) => entry.agent !== null).map((entry) => this.#follow(entry)));
    if (this.#lastWave()) return this.#finish();
    const plan = this.plan();
    this.#record.deferred = plan.deferred;
    return this.run(plan);
  }

  #lastWave(): boolean {
    return this.#deps.signal.aborted || this.#record.waves >= this.#deps.maxWaves || this.#deps.onDone !== "complete";
  }

  #finish(): DispatchState {
    const accepted = this.#record.assignments.every((entry) => entry.state === "completed" || entry.state === "review");
    this.#record.state = this.#deps.signal.aborted ? "stopped" : accepted ? "done" : "failed";
    this.#save();
    return this.#record.state;
  }

  #save(): void {
    this.#record.spent_usd = this.#record.assignments.reduce((sum, entry) => sum + entry.cost_usd, 0);
    this.#record.updated_at = this.#deps.clock.now();
    this.#deps.save(this.#record);
  }

  #progress(): void {
    const entries = this.#record.assignments;
    const running = entries.filter((entry) => entry.state === "running").map((entry) => "#" + entry.task + "→#" + entry.agent);
    this.#deps.emit(this.#record.id + ": " + (entries.length - running.length) + "/" + entries.length + " zakończone, działa: " + (running.join(", ") || "—"));
  }

  /** Zmienia zadanie na liście; błąd listy nie przerywa przekazania i wraca jako tekst. */
  #update(change: TaskUpdate): string {
    try {
      this.#deps.tasks.update(change);
      return "";
    } catch (failure) {
      return errorText(failure);
    }
  }

  async #wave(plan: DispatchPlan): Promise<void> {
    const started: AssignmentRecord[] = [];
    for (const item of plan.selected) {
      if (this.#deps.signal.aborted) break;
      started.push(await this.#start(item));
    }
    await Promise.all(started.filter((entry) => entry.agent !== null).map((entry) => this.#follow(entry)));
  }

  #request(item: Assignment): AgentRequest {
    const request: AgentRequest = { ...this.#deps.agentDefaults, task: composeTask(item, this.#deps.instructions), description: ("zadanie #" + item.task.id + ": " + item.task.subject).slice(0, 80), tasks: [item.task.id] };
    if (item.scope.length > 0) request.write_scope = item.scope;
    if (item.budget_usd > 0) request.budget_usd = item.budget_usd;
    return request;
  }

  async #start(item: Assignment): Promise<AssignmentRecord> {
    const entry: AssignmentRecord = { task: item.task.id, subject: item.task.subject, wave: this.#record.waves, agent: null, scope: item.scope, budget_usd: item.budget_usd, cost_usd: 0, state: "running", reason: "", summary: "", result_path: "" };
    this.#record.assignments.push(entry);
    try {
      entry.agent = (await this.#deps.agents.start(this.#request(item))).number;
    } catch (failure) {
      entry.state = "failed";
      entry.reason = errorText(failure);
    }
    if (entry.agent !== null) {
      const problem = this.#update({ taskId: entry.task, status: "in_progress", owner: String(entry.agent), note: "przekazane agentowi #" + entry.agent + " (" + this.#record.id + ")" });
      if (problem !== "") entry.reason = "przypisanie nieudane: " + problem;
    }
    this.#save();
    this.#progress();
    return entry;
  }

  async #follow(entry: AssignmentRecord): Promise<void> {
    const { signal, clock, graceMs } = this.#deps;
    const snapshot = await agentFinished(this.#deps.agents, entry.agent ?? 0, { signal, clock, graceMs, reason: STOP_REASON });
    if (snapshot !== undefined) {
      entry.cost_usd = snapshot.cost_usd;
      entry.result_path = snapshot.result_path;
      entry.summary = firstLine(snapshot.result, 160);
    }
    this.#settle(entry, snapshot);
    this.#save();
    this.#progress();
  }

  #close(entry: AssignmentRecord, state: AssignmentState, reason: string, status: string | null): void {
    entry.state = state;
    entry.reason = reason;
    const note = this.#record.id + ": " + state + (reason === "" ? "" : " — " + reason);
    const taskId = entry.task;
    const problem = this.#update(state === "released" ? { taskId, status: "pending", owner: "", note } : status === null ? { taskId, note } : { taskId, status, note });
    if (problem === "") return;
    if (state !== "completed") {
      entry.reason = [reason, "lista zadań: " + problem].filter((part) => part !== "").join("; ");
      return;
    }
    entry.state = "review";
    entry.reason = "zamknięcie odrzucone: " + problem;
    this.#update({ taskId, note: this.#record.id + ": review — " + entry.reason });
  }

  #settle(entry: AssignmentRecord, snapshot: AgentSnapshot | undefined): void {
    if (this.#deps.signal.aborted) return this.#close(entry, "released", STOP_REASON, null);
    if (snapshot === undefined) return this.#close(entry, "blocked", "agent nieznany usłudze agentów", "blocked");
    if (snapshot.state !== "done") return this.#close(entry, "blocked", "agent: " + snapshot.state, "blocked");
    const declared = readDeclaration(snapshot.result);
    if (declared === false) return this.#close(entry, "blocked", "agent zgłosił NIEWYKONANE", "blocked");
    if (declared === null) return this.#close(entry, "review", "brak deklaracji wyniku", null);
    if (this.#deps.onDone === "complete") return this.#close(entry, "completed", "", "completed");
    return this.#close(entry, "review", "", null);
  }
}

export { Dispatcher, composeTask, readDeclaration, STOP_REASON };
export type { AssignmentState, DispatchState, DoneMode, AssignmentRecord, DispatchRecord, DispatcherDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
