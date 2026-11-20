// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

/** Lista dozwolonych narzędzi agenta debugowania; stała w kodzie, nie konfiguracja. */
const ALLOWED_TOOLS = ["SearchFile", "SearchContent", "Read", "Edit"] as const;

type AllowedTool = (typeof ALLOWED_TOOLS)[number];

const MODEL_SERVICE = "agent_debug_model";

interface ModelCall {
  id: string;
  name: string;
  input: unknown;
}

type DebugMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; calls: ModelCall[] }
  | { role: "tool"; callId: string; name: string; text: string; isError: boolean };

interface ToolSpec {
  name: AllowedTool;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface ModelRequest {
  run: string;
  model: string | null;
  messages: readonly DebugMessage[];
  tools: readonly ToolSpec[];
  signal: AbortSignal;
}

/** Brak wywołań oznacza próbę zakończenia tury. */
interface ModelReply {
  text: string;
  calls: ModelCall[];
  inputTokens?: number;
  outputTokens?: number;
}

/** Model agenta: przekazuje wyniki narzędzi w całości i nie udostępnia narzędzi spoza `tools`. */
interface DebugModel {
  step(request: ModelRequest): Promise<ModelReply>;
}

interface CallResult {
  text: string;
  isError: boolean;
}

interface TurnVerdict {
  allowed: boolean;
  text: string;
}

/** Blokada końca tury: jedyna droga agenta do narzędzi i do zakończenia pracy. */
interface TurnEndLock {
  tools(): ToolSpec[];
  call(name: string, input: unknown): Promise<CallResult>;
  endTurn(text: string): TurnVerdict;
}

/** Ustalenie agenta: miejsce (`ścieżka:wiersz`), opis, dowód, identyfikator edycji albo `null`. */
interface Finding {
  place: string;
  description: string;
  evidence: string;
  edit: string | null;
}

interface EditEntry {
  operation: string;
  path: string;
  fromLine: number;
  toLine: number;
  added: number;
  removed: number;
}

type RunState = "working" | "complete" | "unfinished" | "stopped" | "failed";

/** Wartość 0 oznacza brak limitu. */
interface RunLimit {
  seconds: number;
  tokens: number;
}

interface CoverageTotals {
  files: number;
  filesRead: number;
  lines: number;
  linesRead: number;
}

interface SkippedFiles {
  binary: number;
  protected: number;
  missing: number;
  links: number;
}

interface RunRecord {
  id: string;
  state: RunState;
  repository: string;
  patterns: string[];
  goal: string;
  model: string | null;
  launcher: string;
  work: string;
  startedAt: number;
  endedAt: number | null;
  elapsedMs: number;
  limit: RunLimit;
  totals: CoverageTotals;
  steps: number;
  tokens: number;
  tokensEstimated: boolean;
  rejectedEnds: number;
  blockedCalls: number;
  edits: EditEntry[];
  findings: number;
  findingsConfirmed: boolean;
  reason: string;
  skipped: SkippedFiles;
}

export { ALLOWED_TOOLS, MODEL_SERVICE };
export type { AllowedTool, ModelCall, DebugMessage, ToolSpec, ModelRequest, ModelReply, DebugModel, CallResult, TurnVerdict, TurnEndLock, Finding, EditEntry, RunState, RunLimit, CoverageTotals, SkippedFiles, RunRecord };
