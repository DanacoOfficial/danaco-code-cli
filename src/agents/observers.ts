// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Agenci obserwatorzy: opcjonalny, konfigurowalny mechanizm, który co kilka tur uruchamia odczytowego
// agenta oceniającego pracę rodzica. Wyłączony domyślnie; obserwator nie zmienia stanu.

import { READ_ONLY_DISALLOWED } from "./builtins.ts";
import { readAgentDefinitionsConfig } from "./definitions.ts";
import type { EnvSource } from "../config/index.ts";
import type { AgentSpec, IsolationMode, LaunchMode } from "./types.ts";
import type { ObserverConfig } from "./shared-types.ts";

const DEFAULT_OBSERVER_TYPE = "Explore";

function readObserverConfig(env?: EnvSource): ObserverConfig {
  return readAgentDefinitionsConfig(env).observers;
}

function observerAgentType(config: ObserverConfig): string {
  return config.agentType !== "" ? config.agentType : DEFAULT_OBSERVER_TYPE;
}

function shouldObserve(config: ObserverConfig, turn: number): boolean {
  if (!config.enabled || config.everyNTurns <= 0 || turn <= 0) return false;
  return turn % config.everyNTurns === 0;
}

interface ObserverSpecOptions {
  launchMode: LaunchMode;
  isolation: IsolationMode;
  parentId?: string;
}

function buildObserverSpec(config: ObserverConfig, parentModelCode: string, prompt: string, options: ObserverSpecOptions): AgentSpec | undefined {
  if (!config.enabled) return undefined;
  return {
    role: observerAgentType(config),
    modelCode: parentModelCode,
    launchMode: options.launchMode,
    isolation: options.isolation,
    disallowedTools: READ_ONLY_DISALLOWED,
    omitDanacoMd: true,
    whenToUse: "Observes the parent agent and reports risks without changing state.",
    prompt,
    ...(options.parentId !== undefined ? { parentId: options.parentId } : {}),
  };
}

// Liczy tury rodzica i zgłasza, kiedy wypada obserwacja; reset zeruje licznik przy nowym agencie.
class ObserverScheduler {
  private turn = 0;
  private readonly config: ObserverConfig;
  constructor(config: ObserverConfig) {
    this.config = config;
  }
  tick(): boolean {
    this.turn += 1;
    return shouldObserve(this.config, this.turn);
  }
  reset(): void {
    this.turn = 0;
  }
  currentTurn(): number {
    return this.turn;
  }
}

export { DEFAULT_OBSERVER_TYPE, readObserverConfig, observerAgentType, shouldObserve, buildObserverSpec, ObserverScheduler };
export type { ObserverSpecOptions };
