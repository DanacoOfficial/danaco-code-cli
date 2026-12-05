// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/tasks/dispatch/ports.ts
// Responsibility:   moduł definiuje wąskie interfejsy usług agentów i zadań używane przy przekazywaniu, obserwację zakończenia tury agenta sterowaną sygnałem zatrzymania oraz funkcje pomocnicze porównania zakresów zapisu i formatowania kwot i wierszy wyniku.
// Dependencies:     moduł korzysta z typu Clock warstwy narzędzi natywnych.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Clock } from "../../core/index.ts";

/** To stan agenta: w toku, zakończony, zakończony błędem, zatrzymany albo utracony. */
type AgentState = "running" | "done" | "error" | "stopped" | "lost";

/** To żądanie uruchomienia agenta: zadanie, opis, typ, rola, model, wysiłek i pozostałe parametry uruchomienia. */
interface AgentRequest {
  task: string;
  description?: string;
  type?: string;
  role?: string;
  model?: string;
  effort?: string;
  directory?: string;
  max_turns?: number;
  budget_usd?: number;
  write_scope?: string[];
  worktree?: boolean;
  tasks?: string[];
}

/** To migawka stanu agenta: numer, stan, opis, koszt w dolarach, liczba tur i wynik. */
interface AgentSnapshot {
  number: number;
  state: AgentState;
  description: string;
  cost_usd: number;
  turns: number;
  result: string;
  result_path: string;
  write_scope: string[];
}

/** Wąski interfejs agentów w tle (usługa `agents`); `subscribe` zgłasza każdą zmianę stanu agenta. */
interface AgentsPort {
  start(request: AgentRequest): Promise<AgentSnapshot>;
  get(number: number): AgentSnapshot | undefined;
  list(): AgentSnapshot[];
  stop(number: number, reason: string): void;
  subscribe(listener: (snapshot: AgentSnapshot) => void): () => void;
}

/** To priorytet zadania widziany przez przekazywanie zadań, od niskiego do pilnego. */
type TaskPriority = "low" | "normal" | "high" | "urgent";

/** To karta zadania udostępniana przez program zadań: identyfikator, temat, opis, status, priorytet, znaczniki i pozostałe pola. */
interface TaskCard {
  id: string;
  subject: string;
  description: string;
  status: string;
  priority: TaskPriority;
  tags: string[];
  owner: string;
  done_when: string;
  write_scope: string[];
  budget_usd: number;
}

/** To zmiana zadania zgłaszana programowi zadań: status, przypisanie i uwaga. */
interface TaskChange {
  status?: string;
  owner?: string;
  note?: string;
}

/** To zmiana zadania w kształcie wspólnym z programem `agents`: numer zadania w polu `taskId`. */
interface TaskUpdate extends TaskChange {
  taskId: string;
}

/** Wąski interfejs listy zadań (usługa `tasks`); `ready` zwraca zadania oczekujące bez otwartych blokad. */
interface TasksPort {
  ready(): TaskCard[];
  get(id: string): TaskCard | undefined;
  update(change: TaskUpdate): void;
}

/** To nazwa usługi programu agentów wyszukiwanej w kontekście narzędzia. */
const AGENTS_SERVICE = "agents";
/** To nazwa usługi programu zadań wyszukiwanej w kontekście narzędzia. */
const TASKS_SERVICE = "tasks";

/**
 * Rozstrzyga, czy agent zakończył pracę.
 *
 * @param snapshot Migawka stanu agenta.
 * @returns `true`, gdy stan agenta jest inny niż „running”.
 */
function isFinished(snapshot: AgentSnapshot): boolean {
  return snapshot.state !== "running";
}

/** To opcje oczekiwania na zakończenie agenta: sygnał przerwania, zegar, czas na zatrzymanie i powód zatrzymania. */
interface FinishOptions {
  signal: AbortSignal;
  clock: Clock;
  graceMs: number;
  reason: string;
}

/** Spełnia się po zakończeniu tury agenta zgłoszonym przez `subscribe`; sygnał zatrzymuje agenta. */
function agentFinished(port: AgentsPort, number: number, options: FinishOptions): Promise<AgentSnapshot | undefined> {
  return new Promise((resolve) => {
    let cancelGrace = (): void => undefined;
    let settled = false;
    const settle = (snapshot: AgentSnapshot | undefined): void => {
      if (settled) return;
      settled = true;
      unsubscribe();
      cancelGrace();
      options.signal.removeEventListener("abort", onAbort);
      resolve(snapshot);
    };
    const onAbort = (): void => {
      port.stop(number, options.reason);
      const current = port.get(number);
      if (current === undefined || isFinished(current)) settle(current);
      else cancelGrace = options.clock.setTimeout(() => settle(port.get(number)), options.graceMs, { unref: true });
    };
    const unsubscribe = port.subscribe((snapshot) => {
      if (snapshot.number === number && isFinished(snapshot)) settle(snapshot);
    });
    const current = port.get(number);
    if (current === undefined || isFinished(current)) settle(current);
    else if (options.signal.aborted) onAbort();
    else options.signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Czy dwie ścieżki zakresu zapisu nachodzą na siebie: równe albo jedna zawiera drugą. */
function scopesOverlap(left: string, right: string): boolean {
  const first = left.replace(/\/+$/, "");
  const second = right.replace(/\/+$/, "");
  return first === second || first.startsWith(second + "/") || second.startsWith(first + "/");
}

/**
 * Formatuje kwotę w dolarach z dwoma miejscami po przecinku.
 *
 * @param amount Kwota.
 * @returns Tekst w postaci „12.50 USD”.
 */
function usd(amount: number): string {
  return amount.toFixed(2) + " USD";
}

/**
 * Zwraca pierwszy niepusty wiersz tekstu po obcięciu białych znaków i ograniczeniu długości.
 *
 * @param text Tekst wejściowy.
 * @param limit Największa liczba znaków wyniku.
 * @returns Pierwszy niepusty wiersz albo pusty tekst, gdy takiego wiersza brak.
 */
function firstLine(text: string, limit: number): string {
  const line = text.split("\n").find((item) => item.trim() !== "") ?? "";
  return line.trim().slice(0, limit);
}

export { AGENTS_SERVICE, TASKS_SERVICE, isFinished, agentFinished, scopesOverlap, usd, firstLine };
export type { AgentState, AgentRequest, AgentSnapshot, AgentsPort, TaskPriority, TaskCard, TaskChange, TaskUpdate, TasksPort, FinishOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
