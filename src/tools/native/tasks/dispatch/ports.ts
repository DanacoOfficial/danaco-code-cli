// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: porty usług agentów i zadań programu przekazywania.
// Odpowiedzialność: moduł definiuje wąskie interfejsy usług agentów i zadań używane przy przekazywaniu,
// obserwację zakończenia tury agenta sterowaną sygnałem zatrzymania oraz funkcje pomocnicze
// porównania zakresów zapisu i formatowania kwot i wierszy wyniku.
// Zależności: moduł korzysta z typu Clock warstwy narzędzi natywnych.

import type { Clock } from "../../core/index.ts";

type AgentState = "running" | "done" | "error" | "stopped" | "lost";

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

type TaskPriority = "low" | "normal" | "high" | "urgent";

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

interface TaskChange {
  status?: string;
  owner?: string;
  note?: string;
}

/** Zmiana zadania w kształcie wspólnym z programem `agents`: numer zadania w polu `taskId`. */
interface TaskUpdate extends TaskChange {
  taskId: string;
}

/** Wąski interfejs listy zadań (usługa `tasks`); `ready` zwraca zadania oczekujące bez otwartych blokad. */
interface TasksPort {
  ready(): TaskCard[];
  get(id: string): TaskCard | undefined;
  update(change: TaskUpdate): void;
}

const AGENTS_SERVICE = "agents";
const TASKS_SERVICE = "tasks";

function isFinished(snapshot: AgentSnapshot): boolean {
  return snapshot.state !== "running";
}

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

function usd(amount: number): string {
  return amount.toFixed(2) + " USD";
}

function firstLine(text: string, limit: number): string {
  const line = text.split("\n").find((item) => item.trim() !== "") ?? "";
  return line.trim().slice(0, limit);
}

export { AGENTS_SERVICE, TASKS_SERVICE, isFinished, agentFinished, scopesOverlap, usd, firstLine };
export type { AgentState, AgentRequest, AgentSnapshot, AgentsPort, TaskPriority, TaskCard, TaskChange, TaskUpdate, TasksPort, FinishOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
