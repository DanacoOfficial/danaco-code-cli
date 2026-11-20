// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy wspólne sektora agentów.

type AgentId = string;

type AgentSource = "built-in" | "user" | "plugin" | "project";

type LaunchMode = "session" | "nested" | "fork" | "neighbor";

type IsolationMode = "process" | "thread" | "inherit";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";

type AgentCacheTtl = "5m" | "1h";

type AgentState =
  | "created"
  | "queued"
  | "running"
  | "paused"
  | "stopping"
  | "stopped"
  | "failed"
  | "done";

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

/** Pole modelCode to skrót modelu w bramie gateway albo "inherit" (model rodzica). */
interface AgentSpec {
  role: string;
  modelCode: string;
  modelInheritCap?: string;
  effort?: Effort;
  cacheTtl?: AgentCacheTtl;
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
  AgentCacheTtl,
  AgentState,
  Budget,
  Spent,
  AgentSpec,
  AgentStatus,
};
