// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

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

/** Wąski interfejs wykonawcy rdzenia (usługa `executor`). */
interface ExecutorPort {
  submit(tool: string, input: Record<string, unknown>): { accepted: boolean; id: string | null; text: string };
}

const AGENTS_SERVICE = "agents";
const EXECUTOR_SERVICE = "executor";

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

export { AGENTS_SERVICE, EXECUTOR_SERVICE, isFinished, agentFinished, scopesOverlap, usd, firstLine };
export type { AgentState, AgentRequest, AgentSnapshot, AgentsPort, ExecutorPort, FinishOptions };
