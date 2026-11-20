// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy i porty wspólne dla narzędzia Agent, zespołu i workflow. Moduły A1-A6 oraz integrator
// wymieniają się wyłącznie tymi kształtami, aby pracować bez kolizji. Plik jest dodatkowy wobec
// modułu typów agentów i go nie zmienia.

import type { AgentCacheTtl, AgentId, AgentSource, AgentSpec, Budget, Effort, Spent } from "./types.ts";
import type { Address } from "./addressing.ts";
import type { SpawnDecision } from "./spawn.ts";

// --- A1: narzędzie Agent (subagent synchroniczny i w tle, fork, izolacja, budżet) ---

type RunMode = "sync" | "background";

type AgentToolIsolation = "stdio" | "worktree" | "remote";

type AgentChildKind = "agent" | "fork";

type EffortSetting = Effort | "lower" | "higher";

interface AgentToolInput {
  subagentType?: string;
  prompt: string;
  name?: string;
  description?: string;
  runMode: RunMode;
  fork: boolean;
  isolation: AgentToolIsolation;
  cwd?: string;
  model?: string;
  effort?: EffortSetting;
  budget?: Budget;
  maxTurns?: number;
  outputSchema?: OutputSchema;
  writeScope?: string[];
}

interface UsageBreakdown {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  thinkingTokens: number;
}

interface ToolStat {
  tool: string;
  calls: number;
  failures: number;
  durationMs: number;
}

interface AgentAccounting {
  spent: Spent;
  usage: UsageBreakdown;
  toolStats: ToolStat[];
}

type AgentFinalStatus = "completed" | "failed" | "stopped";

/** `structured` wypełnia się tylko przy podanym outputSchema. */
interface AgentCompletion {
  status: AgentFinalStatus;
  childKind: AgentChildKind;
  text: string;
  structured?: unknown;
  accounting: AgentAccounting;
  canContinueAgent: boolean;
  worktreePath?: string;
  error?: string;
}

/** Raport zwrotu pracy do rodzica (SubagentHandback). */
interface HandbackReport {
  summary: string;
  details?: string;
  artifacts?: string[];
  nextSteps?: string[];
}

type HandbackOutcome = { accepted: true; report: HandbackReport } | { accepted: false; reason: string };

/** Wartość 0 danej miary oznacza brak jej limitu. */
interface SpawnLimits {
  maxDepth: number;
  maxConcurrent: number;
  maxPerSession: number;
}

interface SpawnUsage {
  depth: number;
  concurrent: number;
  perSession: number;
}

type LimitCheck = { allowed: true } | { allowed: false; limit: keyof SpawnLimits; message: string };

/** Port, którym A1 korzysta z demona (A3) bez powielania jego logiki. */
interface AgentLauncher {
  launchBackground(spec: AgentSpec, input: AgentToolInput): Promise<{ agentId: AgentId; number: number }>;
  runSynchronous(spec: AgentSpec, input: AgentToolInput, signal: AbortSignal): Promise<AgentCompletion>;
}

// --- A2: definicje agentów, builtins, pamięć, hooki spawnu, obserwatorzy, postęp ---

type DefinitionPermissionMode = "default" | "plan" | "acceptEdits" | "bypassPermissions" | "dontAsk";

/** Odkrywana w katalogach `.danaco/agents/**` (odpowiednik `.claude/agents/**`). */
interface AgentDefinition {
  name: string;
  description: string;
  source: AgentSource;
  filePath?: string;
  tools?: string[];
  disallowedTools?: string[];
  model?: string;
  modelInheritCap?: string;
  effort?: Effort;
  cacheTtl?: AgentCacheTtl;
  permissionMode?: DefinitionPermissionMode;
  memory?: AgentMemoryRef;
  hooks?: string[];
  omitDanacoMd?: boolean;
  prompt: string;
}

interface AgentMemoryRef {
  store: string;
  path: string;
}

interface DefinitionRegistry {
  resolve(agentType: string): AgentDefinition | undefined;
  list(): AgentDefinition[];
  builtinsEnabled(): boolean;
}

/** Hook spawnu może odmówić albo przepisać spec (wpięcie resolveSpawn dla A1 i integratora). */
interface SpawnGate {
  evaluate(spec: AgentSpec): SpawnDecision;
}

interface AgentProgress {
  number: number;
  summary: string;
  updatedAt: number;
}

interface ObserverConfig {
  enabled: boolean;
  agentType: string;
  everyNTurns: number;
}

// --- A3: demon i worker, auto-tło, role, koordynator, widok agentów ---

type DaemonVerb = "logs" | "attach" | "stop" | "kill" | "respawn" | "rm";

/** `targets` z wieloma pozycjami realizuje operację wsadową. */
interface VerbRequest {
  verb: DaemonVerb;
  targets: string[];
  tailLines?: number;
  signal?: "TERM" | "INT" | "HUP" | "KILL";
}

interface VerbResult {
  target: string;
  ok: boolean;
  detail: string;
}

interface AutoBackgroundConfig {
  enabled: boolean;
  timeoutMs: number;
  classifierModel: string;
}

/** Kontrola presji powłoki: zbiórka procesów osieroconych i limit ich liczby. */
interface ShellPressureConfig {
  enabled: boolean;
  maxProcesses: number;
  reapIdleMs: number;
}

interface CoordinatorConfig {
  enabled: boolean;
  extraTools: string[];
  inheritModel: boolean;
  nestedMemory: boolean;
}

interface RoleResolver {
  get(name: string): { name: string; description: string; defaultModelCode?: string; defaultTools?: string[] } | undefined;
  names(): string[];
}

interface AgentsViewRow {
  number: number;
  name: string;
  state: string;
  costUsd: number;
  relaunchable: boolean;
}

// --- A4: komunikacja między agentami, zespół, skrzynka, zdarzenia, konteksty ---

type ReservedAgentName = "main" | "team-lead" | "user" | "system";

type MessageDirection = "main-to-agent" | "agent-to-main" | "agent-to-agent" | "agent-to-lead";

/** `broadcast` kieruje wiadomość do wielu adresatów jednym wywołaniem. */
interface OutboundMessage {
  to: Address;
  from: string;
  text: string;
  broadcast?: boolean;
}

interface InboxMessage {
  id: string;
  from: string;
  to: string;
  text: string;
  ts: number;
  direction: MessageDirection;
}

interface MailboxPort {
  append(message: InboxMessage): void;
  poll(to: string): InboxMessage[];
  ack(to: string, id: string): void;
}

/** Format pliku `zespol.json` ustala hook /team; narzędzia zespołu czytają ten sam stan. */
interface TeamMember {
  name: string;
  role: string;
  agentNumber?: number;
  state: string;
}

interface TeamState {
  version: number;
  name: string;
  members: TeamMember[];
  budgetUsd: number;
  createdAt: string;
}

type TeamEventKind = "TeammateIdle" | "TaskCompleted";

interface TeamEvent {
  kind: TeamEventKind;
  agent: string;
  taskId?: string;
  at: number;
}

/** Programowy odpowiednik narzędzi Agent/SendMessage (team.async.d.ts). */
interface ContextHandle {
  name: string;
  status: "ready" | "stepping" | "idle" | "failed" | "released";
  tail(lines: number): Promise<string>;
  result(): Promise<AgentCompletion>;
  log(text: string): Promise<void>;
}

interface ContextApi {
  spawnContext(options: { name: string; role: string; initialPrompt: string; fork?: boolean }): Promise<ContextHandle>;
  releaseContext(name: string): Promise<void>;
  listContexts(): Promise<ContextHandle[]>;
}

interface TaskAgentLink {
  taskId: string;
  agentNumber?: number;
  role?: string;
  teamName?: string;
}

// --- A5: narzędzie Workflow, fan-out, pipeline, limity, journal, schemat wyjścia ---

interface OutputSchema {
  schema: Record<string, unknown>;
  strict?: boolean;
}

/** Zawęża zestaw narzędzi agenta workflow; nigdy go nie poszerza. */
interface ToolClamp {
  disallowedTools?: string[];
  bashCommandClamp?: string[];
}

interface WorkflowAgentOptions {
  model?: string;
  effort?: EffortSetting;
  budget?: Budget;
  tools?: string[];
  clamp?: ToolClamp;
  outputSchema?: OutputSchema;
}

interface WorkflowScriptApi {
  agent(prompt: string, options?: WorkflowAgentOptions): Promise<AgentCompletion>;
  parallel<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]>;
  pipeline<T, R>(items: readonly T[], run: (item: T, previous: R | undefined) => Promise<R>): Promise<R[]>;
  phase(name: string, run: () => Promise<void>): Promise<void>;
  log(text: string): void;
}

/** `staggerMs` rozsuwa starty slotów (PREFIX_STAGGER_MS). */
interface ConcurrencyConfig {
  maxConcurrent: number;
  staggerMs: number;
}

interface ConcurrencyGate {
  inSlot<T>(run: () => Promise<T>): Promise<T>;
  join(): Promise<void>;
}

interface WorkflowBudget {
  totalTokens?: number;
  totalCostUsd?: number;
  agentCount?: number;
}

interface JournalEntry {
  call: number;
  agentId?: AgentId;
  status: "started" | "completed" | "failed";
  result?: unknown;
}

/** Wznowienie rusza od pierwszego wywołania bez zapisanego wyniku. */
interface JournalPort {
  appendStarted(call: number): Promise<void>;
  appendResult(call: number, agentId: AgentId, result: unknown): Promise<void>;
  appendFailed(call: number, reason: string): Promise<void>;
  completed(): Promise<JournalEntry[]>;
}

interface StallSignal {
  kind: "stalled" | "reply-lost";
  restarts: number;
}

interface WorkflowRunHandle {
  workflowId: string;
  status: "running" | "done" | "failed" | "stopped";
  progress: number;
}

// --- A6: planowanie wieloagentowe, ScheduleWakeup, spięcie zadań z harmonogramem ---

type MultiAgentPlanTemplate = "three_subagents_with_critique" | "simple_plan" | "visual_plan";

interface PlanBranch {
  role: string;
  prompt: string;
  model?: string;
  stopAfterTurns?: number;
}

interface MultiAgentPlan {
  template: MultiAgentPlanTemplate;
  branches: PlanBranch[];
  critic?: PlanBranch;
  maxTurns: number;
}

/** Teleport rozkłada cel na równoległe konteksty planujące. */
interface UltraplanRequest {
  goal: string;
  parallelContexts: number;
  teleport: boolean;
}

type WakeTrigger = { kind: "time"; atMs: number } | { kind: "event"; event: string };

/** Narzędzie zleca wybudzenie, a wykonuje je podsystem cron bez dublowania. */
interface ScheduleRequest {
  trigger: WakeTrigger;
  prompt?: string;
  routine?: string;
}

interface ScheduleHandle {
  id: string;
  trigger: WakeTrigger;
  createdAt: number;
}

interface TaskScheduleLink {
  taskId: string;
  trigger?: WakeTrigger;
  cronId?: string;
}

/** Niezmienna lista protokołu; nazwy chronione przed użyciem jako adres agenta. */
const RESERVED_AGENT_NAMES: readonly ReservedAgentName[] = ["main", "team-lead", "user", "system"];

export { RESERVED_AGENT_NAMES };
export type {
  RunMode,
  AgentToolIsolation,
  AgentChildKind,
  EffortSetting,
  AgentToolInput,
  UsageBreakdown,
  ToolStat,
  AgentAccounting,
  AgentFinalStatus,
  AgentCompletion,
  HandbackReport,
  HandbackOutcome,
  SpawnLimits,
  SpawnUsage,
  LimitCheck,
  AgentLauncher,
  DefinitionPermissionMode,
  AgentDefinition,
  AgentMemoryRef,
  DefinitionRegistry,
  SpawnGate,
  AgentProgress,
  ObserverConfig,
  DaemonVerb,
  VerbRequest,
  VerbResult,
  AutoBackgroundConfig,
  ShellPressureConfig,
  CoordinatorConfig,
  RoleResolver,
  AgentsViewRow,
  ReservedAgentName,
  MessageDirection,
  OutboundMessage,
  InboxMessage,
  MailboxPort,
  TeamMember,
  TeamState,
  TeamEventKind,
  TeamEvent,
  ContextHandle,
  ContextApi,
  TaskAgentLink,
  OutputSchema,
  ToolClamp,
  WorkflowAgentOptions,
  WorkflowScriptApi,
  ConcurrencyConfig,
  ConcurrencyGate,
  WorkflowBudget,
  JournalEntry,
  JournalPort,
  StallSignal,
  WorkflowRunHandle,
  MultiAgentPlanTemplate,
  PlanBranch,
  MultiAgentPlan,
  UltraplanRequest,
  WakeTrigger,
  ScheduleRequest,
  ScheduleHandle,
  TaskScheduleLink,
};
