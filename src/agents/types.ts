// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów fabryki agentów. Odpowiada za wspólne pojęcia agenta: identyfikator,
// tryb uruchomienia i izolację, stan cyklu życia, budżet, zużycie oraz specyfikację i status agenta.

// --- Identyfikatory i wyliczenia opisujące agenta ---
type AgentId = string;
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

// --- Budżet agenta (wszystkie pola opcjonalne, brak pola oznacza brak limitu) ---
interface Budget {
  tokens?: number;
  costUsd?: number;
  toolCalls?: number;
  wallclockSeconds?: number;
}

// --- Zużycie agenta liczone narastająco ---
interface Spent {
  tokens: number;
  costUsd: number;
  toolCalls: number;
  wallclockSeconds: number;
}

// --- Specyfikacja agenta podawana przy tworzeniu ---
interface AgentSpec {
  role: string;
  modelCode: string;
  effort?: Effort;
  thinking?: number;
  launchMode: LaunchMode;
  isolation: IsolationMode;
  tools?: string[];
  prompt: string;
  parentId?: AgentId;
  budget?: Budget;
}

// --- Bieżący status agenta w rejestrze ---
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

export type { AgentId, LaunchMode, IsolationMode, Effort, AgentState, Budget, Spent, AgentSpec, AgentStatus };
