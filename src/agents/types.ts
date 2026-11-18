// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy wspólne dla sektora agentów. Pozostałe pliki sektora opisują agenta przez te definicje,
// co zapewnia jednolite nazwy trybów uruchomienia, izolacji i stanów.

/** Identyfikator ma postać "agent-a" z 16 znakami szesnastkowymi. */
type AgentId = string;

type AgentSource = "built-in" | "user" | "plugin" | "project";

type LaunchMode = "session" | "nested" | "fork" | "neighbor";

type IsolationMode = "process" | "thread" | "inherit";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

type AgentState =
  | "created"
  | "queued"
  | "running"
  | "paused"
  | "stopping"
  | "stopped"
  | "failed"
  | "done";

/** Brak pola oznacza brak limitu danej miary. */
interface Budget {
  tokens?: number;
  costUsd?: number;
  toolCalls?: number;
  wallclockSeconds?: number;
}

interface Spent {
  tokens: number;
  costUsd: number;
  toolCalls: number;
  wallclockSeconds: number;
}

/**
 * Pole modelCode to skrót modelu w bramie gateway albo "inherit", a modelInheritCap ogranicza model
 * dziedziczony do danej rodziny. Pole tools zawęża zestaw narzędzi, a disallowedTools go ogranicza.
 */
interface AgentSpec {
  role: string;
  modelCode: string;
  modelInheritCap?: string;
  effort?: Effort;
  thinking?: number;
  launchMode: LaunchMode;
  isolation: IsolationMode;
  source?: AgentSource;
  tools?: string[];
  disallowedTools?: string[];
  omitDanacoMd?: boolean;
  whenToUse?: string;
  prompt: string;
  parentId?: AgentId;
  budget?: Budget;
}

interface AgentStatus {
  id: AgentId;
  state: AgentState;
  spec: AgentSpec;
  spent: Spent;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  lastHeartbeat?: number;
  error?: string;
}

export type {
  AgentId,
  AgentSource,
  LaunchMode,
  IsolationMode,
  Effort,
  AgentState,
  Budget,
  Spent,
  AgentSpec,
  AgentStatus,
};
