// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów fabryki agentów. Odpowiada za wspólne pojęcia agenta: identyfikator, pochodzenie,
// tryb uruchomienia i izolację, model, budżet, zużycie oraz specyfikację i status agenta.

// --- Identyfikatory i wyliczenia opisujące agenta ---
/** Identyfikator agenta w postaci "agent-a" i 16 znaków szesnastkowych. */
type AgentId = string;

/** Pochodzenie definicji agenta: wbudowany, od użytkownika, z wtyczki albo z projektu. */
type AgentSource = "built-in" | "user" | "plugin" | "project";

/** Tryb uruchomienia agenta: osobna sesja, zagnieżdżona, fork sesji lub sąsiedni tor. */
type LaunchMode = "session" | "nested" | "fork" | "neighbor";

/** Stopień izolacji wykonania agenta: osobny proces, wątek albo dziedziczenie po sesji. */
type IsolationMode = "process" | "thread" | "inherit";

/** Poziom wysiłku modelu przekazywany na bramę przy wywołaniu. */
type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Stan agenta w cyklu życia, od utworzenia do zakończenia lub błędu. */
type AgentState =
  | "created"
  | "queued"
  | "running"
  | "paused"
  | "stopping"
  | "stopped"
  | "failed"
  | "done";

// --- Budżet i zużycie ---
/** Budżet agenta; każde pole jest opcjonalne, a brak pola oznacza brak limitu danej miary. */
interface Budget {
  tokens?: number;
  costUsd?: number;
  toolCalls?: number;
  wallclockSeconds?: number;
}

/** Zużycie agenta liczone narastająco dla każdej miary budżetu. */
interface Spent {
  tokens: number;
  costUsd: number;
  toolCalls: number;
  wallclockSeconds: number;
}

// --- Specyfikacja i status agenta ---
/**
 * Specyfikacja agenta podawana przy tworzeniu. Pole modelCode to skrót na bramie albo "inherit",
 * a modelInheritCap obniża model dziedziczony do rodziny-pułapu. Pole tools zawęża zestaw narzędzi,
 * a disallowedTools je odbiera.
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

/** Bieżący status agenta w rejestrze wraz z zużyciem i znacznikami czasu. */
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
