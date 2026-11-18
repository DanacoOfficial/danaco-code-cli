// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Interfejsy zależności fabryki agentów. Sektor agentów korzysta z wykonawcy i modelu widoku
// wyłącznie przez nie, dzięki czemu nie zależy od implementacji innych sektorów.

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

/** Narzędzia operatora otrzymują ten model widoku zamiast surowego tekstu. */
interface ViewModel {
  kind: string;
  title: string;
  payload: unknown;
}

export type { RunnerPort, RunnerHooks, ViewModel };
