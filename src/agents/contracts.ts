// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł portów zależności fabryki agentów. Odpowiada za interfejsy, przez które sektor 5
// korzysta z wykonawcy agenta oraz z modelu widoku, bez wiązania się z innymi sektorami.

import type { AgentId, AgentSpec, Spent } from "./types.ts";

// --- Port wykonawcy agenta i jego zdarzenia zwrotne ---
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

// --- Minimalny model widoku zwracany narzędziom operatora ---
interface ViewModel {
  kind: string;
  title: string;
  payload: unknown;
}

export type { RunnerPort, RunnerHooks, ViewModel };
