// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł portów zależności fabryki agentów. Odpowiada za interfejsy, przez które sektor korzysta
// z wykonawcy agenta oraz z modelu widoku, nie wiążąc się z innymi sektorami.

import type { AgentId, AgentSpec, Spent } from "./types.ts";

// --- Port wykonawcy agenta ---
/** Zdarzenia zwrotne wykonawcy: zużycie, puls, zakończenie i błąd agenta. */
interface RunnerHooks {
  onSpent(delta: Partial<Spent>): void;
  onHeartbeat(): void;
  onDone(): void;
  onFailed(error: string): void;
}

/** Port wykonawcy agenta: uruchamia, wstrzymuje, wznawia i zatrzymuje pracę agenta. */
interface RunnerPort {
  start(id: AgentId, spec: AgentSpec, hooks: RunnerHooks): void;
  pause(id: AgentId): void;
  resume(id: AgentId): void;
  stop(id: AgentId): void;
}

// --- Model widoku ---
/** Minimalny model widoku zwracany narzędziom operatora zamiast surowego tekstu. */
interface ViewModel {
  kind: string;
  title: string;
  payload: unknown;
}

export type { RunnerPort, RunnerHooks, ViewModel };
