// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zdarzenia zespołu: bezczynność współpracownika i zakończenie zadania. Szyna rozsyła je do
// obserwatorów i opcjonalnie mostkuje do zdarzeń hooków (TaskCompleted istnieje w typach hooków).

import type { TeamEvent, TeamEventKind } from "./shared-types.ts";

function teammateIdle(agent: string, at: number): TeamEvent {
  return { kind: "TeammateIdle", agent, at };
}

function taskCompleted(agent: string, taskId: string, at: number): TeamEvent {
  return { kind: "TaskCompleted", agent, taskId, at };
}

type TeamEventListener = (event: TeamEvent) => void;

class TeamEventBus {
  readonly #byKind = new Map<TeamEventKind, Set<TeamEventListener>>();
  readonly #any = new Set<TeamEventListener>();
  readonly #log: TeamEvent[] = [];
  readonly #logLimit: number;

  constructor(options: { logLimit?: number } = {}) {
    this.#logLimit = options.logLimit ?? 200;
  }

  on(kind: TeamEventKind, listener: TeamEventListener): () => void {
    const set = this.#byKind.get(kind) ?? new Set<TeamEventListener>();
    set.add(listener);
    this.#byKind.set(kind, set);
    return () => set.delete(listener);
  }

  onAny(listener: TeamEventListener): () => void {
    this.#any.add(listener);
    return () => this.#any.delete(listener);
  }

  emit(event: TeamEvent): void {
    this.#log.push(event);
    if (this.#log.length > this.#logLimit) this.#log.splice(0, this.#log.length - this.#logLimit);
    for (const listener of this.#byKind.get(event.kind) ?? []) listener(event);
    for (const listener of this.#any) listener(event);
  }

  recent(limit?: number): TeamEvent[] {
    if (limit === undefined) return [...this.#log];
    return limit > 0 ? this.#log.slice(-limit) : [];
  }
}

/** TeammateIdle nie ma typu hooka, więc tylko TaskCompleted jest przekazywany. */
interface HookEventPort {
  emitTaskEvent(kind: "TaskCompleted", payload: { agent: string; taskId: string; at: number }): void;
}

function forwardToHook(bus: TeamEventBus, port: HookEventPort): () => void {
  return bus.on("TaskCompleted", (event) => {
    if (event.taskId !== undefined) port.emitTaskEvent("TaskCompleted", { agent: event.agent, taskId: event.taskId, at: event.at });
  });
}

export { teammateIdle, taskCompleted, TeamEventBus, forwardToHook };
export type { TeamEventListener, HookEventPort };
