// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontrakty portu wykonawczego agentów.

import type { AgentId, AgentSpec, Spent } from "./types.ts";

interface RunnerHooks {
  onSpent(delta: Partial<Spent>): void;
  onHeartbeat(): void;
  onDone(): void;
  onFailed(error: string): void;
}

interface RunnerPort {
  start(id: AgentId, spec: AgentSpec, hooks: RunnerHooks): void;
  pause(id: AgentId): void;
  resume(id: AgentId): void;
  stop(id: AgentId): void;
}

interface ViewModel {
  kind: string;
  title: string;
  payload: unknown;
}

export type { RunnerPort, RunnerHooks, ViewModel };
