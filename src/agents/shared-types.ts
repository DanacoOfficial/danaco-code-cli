// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/shared-types.
//
// Odpowiedzialność: moduł definiuje typy i porty wspólne dla narzędzia agenta, zespołu oraz przepływu
// pracy. Moduły sektora agentów oraz warstwa integrująca wymieniają się wyłącznie tymi kształtami,
// aby współpracować bez kolizji.
//
// Zależności: typy sektora agentów z modułu agents/types; typ adresu z modułu agents/addressing;
// typ rozstrzygnięcia uruchomienia z modułu agents/spawn.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { AgentCacheTtl, AgentId, AgentSource, AgentSpec, Budget, Effort, Spent } from "./types.ts";
import type { Address } from "./addressing.ts";
import type { SpawnDecision } from "./spawn.ts";

// Narzędzie agenta: subagent synchroniczny i w tle, kopia sesji, izolacja oraz budżet.

/** Tryb uruchomienia subagenta: synchroniczny albo w tle. */
type RunMode = "sync" | "background";

/** Tryb izolacji narzędzia agenta: kanał wejścia-wyjścia, osobne drzewo robocze albo wykonanie zdalne. */
type AgentToolIsolation = "stdio" | "worktree" | "remote";

/** Rodzaj potomka: osobny agent albo kopia sesji rodzica. */
type AgentChildKind = "agent" | "fork";

/** Ustawienie poziomu wysiłku: wartość bezwzględna albo względna zmiana w dół lub w górę. */
type EffortSetting = Effort | "lower" | "higher";

/** Zestaw wejściowy narzędzia agenta obejmujący typ, treść, tryb uruchomienia, izolację, model, budżet oraz ograniczenia. */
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

/** Rozbicie zużycia tokenów na tokeny wejścia, wyjścia, odczytu i utworzenia pamięci podręcznej oraz rozumowania. */
interface UsageBreakdown {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  thinkingTokens: number;
}

/** Statystyka narzędzia: nazwa, liczba wywołań, liczba niepowodzeń oraz łączny czas trwania. */
interface ToolStat {
  tool: string;
  calls: number;
  failures: number;
  durationMs: number;
}

/** Rozliczenie agenta: zużycie, rozbicie zużycia tokenów oraz statystyki narzędzi. */
interface AgentAccounting {
  spent: Spent;
  usage: UsageBreakdown;
  toolStats: ToolStat[];
}

/** Końcowy status agenta: zakończony powodzeniem, zakończony błędem albo zatrzymany. */
type AgentFinalStatus = "completed" | "failed" | "stopped";

/** Wynik zakończenia pracy agenta; pole structured wypełniane jest wyłącznie przy podanym schemacie wyjścia. */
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

/** Raport zwrotu pracy do agenta nadrzędnego: podsumowanie, szczegóły, wytwory oraz dalsze kroki. */
interface HandbackReport {
  summary: string;
  details?: string;
  artifacts?: string[];
  nextSteps?: string[];
}

/** Wynik zwrotu pracy: przyjęcie z raportem albo odrzucenie z powodem. */
type HandbackOutcome = { accepted: true; report: HandbackReport } | { accepted: false; reason: string };

/** Limity uruchamiania subagentów; wartość zero danej miary oznacza brak limitu tej miary. */
interface SpawnLimits {
  maxDepth: number;
  maxConcurrent: number;
  maxPerSession: number;
}

/** Bieżące zużycie limitów uruchamiania: głębokość, liczba równoczesnych oraz liczba w sesji. */
interface SpawnUsage {
  depth: number;
  concurrent: number;
  perSession: number;
}

/** Wynik sprawdzenia limitów uruchamiania: dopuszczenie albo odmowa ze wskazaniem limitu i komunikatu. */
type LimitCheck = { allowed: true } | { allowed: false; limit: keyof SpawnLimits; message: string };

/** Port uruchamiania agentów udostępniający uruchomienie w tle oraz uruchomienie synchroniczne. */
interface AgentLauncher {
  launchBackground(spec: AgentSpec, input: AgentToolInput): Promise<{ agentId: AgentId; number: number }>;
  runSynchronous(spec: AgentSpec, input: AgentToolInput, signal: AbortSignal): Promise<AgentCompletion>;
}

// Definicje agentów, agenci wbudowani, pamięć, hooki uruchomienia, obserwatorzy oraz postęp.

/** Tryb uprawnień definicji agenta. */
type DefinitionPermissionMode = "default" | "plan" | "acceptEdits" | "bypassPermissions" | "dontAsk";

/** Definicja agenta wykrywana w katalogach `.danaco/agents`; opisuje nazwę, model, narzędzia, uprawnienia oraz treść. */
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

/** Odwołanie do pamięci agenta: magazyn oraz ścieżka w obrębie magazynu. */
interface AgentMemoryRef {
  store: string;
  path: string;
}

/** Rejestr definicji agentów udostępniający rozstrzyganie typu, listę definicji oraz stan włączenia wbudowanych. */
interface DefinitionRegistry {
  resolve(agentType: string): AgentDefinition | undefined;
  list(): AgentDefinition[];
  builtinsEnabled(): boolean;
}

/** Brama uruchomienia oceniająca specyfikację agenta; może odmówić uruchomienia albo przepisać specyfikację. */
interface SpawnGate {
  evaluate(spec: AgentSpec): SpawnDecision;
}

/** Wpis postępu agenta: numer agenta, podsumowanie oraz znacznik czasu aktualizacji. */
interface AgentProgress {
  number: number;
  summary: string;
  updatedAt: number;
}

/** Konfiguracja obserwatora: włączenie, typ agenta obserwatora oraz odstęp w turach. */
interface ObserverConfig {
  enabled: boolean;
  agentType: string;
  everyNTurns: number;
}

// Nadzorca i proces roboczy, automatyczne tło, role, koordynator oraz widok agentów.

/** Czasownik nadzorcy wykonywany na agentach. */
type DaemonVerb = "logs" | "attach" | "stop" | "kill" | "respawn" | "rm";

/** Żądanie czasownika; lista celów z wieloma pozycjami realizuje operację wsadową. */
interface VerbRequest {
  verb: DaemonVerb;
  targets: string[];
  tailLines?: number;
  signal?: "TERM" | "INT" | "HUP" | "KILL";
}

/** Wynik czasownika dla jednego celu: cel, znacznik powodzenia oraz szczegół. */
interface VerbResult {
  target: string;
  ok: boolean;
  detail: string;
}

/** Konfiguracja automatycznego przejścia w tło: włączenie, próg czasu oraz model klasyfikatora. */
interface AutoBackgroundConfig {
  enabled: boolean;
  timeoutMs: number;
  classifierModel: string;
}

/** Konfiguracja kontroli presji powłoki: włączenie, limit liczby procesów oraz próg bezczynności. */
interface ShellPressureConfig {
  enabled: boolean;
  maxProcesses: number;
  reapIdleMs: number;
}

/** Konfiguracja koordynatora: włączenie, narzędzia dodatkowe, dziedziczenie modelu oraz pamięć zagnieżdżona. */
interface CoordinatorConfig {
  enabled: boolean;
  extraTools: string[];
  inheritModel: boolean;
  nestedMemory: boolean;
}

/** Port rozwiązujący role udostępniający odczyt definicji roli oraz listę nazw ról. */
interface RoleResolver {
  get(name: string): { name: string; description: string; defaultModelCode?: string; defaultTools?: string[] } | undefined;
  names(): string[];
}

/** Wiersz widoku agentów: numer, nazwa, stan, koszt oraz możliwość ponownego uruchomienia. */
interface AgentsViewRow {
  number: number;
  name: string;
  state: string;
  costUsd: number;
  relaunchable: boolean;
}

// Komunikacja między agentami, zespół, skrzynka wiadomości, zdarzenia oraz konteksty.

/** Zarezerwowana nazwa agenta chroniona przed użyciem jako adres. */
type ReservedAgentName = "main" | "team-lead" | "user" | "system";

/** Kierunek wiadomości między głównym agentem, agentami oraz liderem zespołu. */
type MessageDirection = "main-to-agent" | "agent-to-main" | "agent-to-agent" | "agent-to-lead";

/** Wiadomość wychodząca; znacznik rozsyłania kieruje wiadomość do wielu adresatów jednym wywołaniem. */
interface OutboundMessage {
  to: Address;
  from: string;
  text: string;
  broadcast?: boolean;
}

/** Wiadomość skrzynki: identyfikator, nadawca, adresat, treść, znacznik czasu oraz kierunek. */
interface InboxMessage {
  id: string;
  from: string;
  to: string;
  text: string;
  ts: number;
  direction: MessageDirection;
}

/** Port skrzynki udostępniający dopisanie wiadomości, pobranie nieodebranych oraz potwierdzenie odbioru. */
interface MailboxPort {
  append(message: InboxMessage): void;
  poll(to: string): InboxMessage[];
  ack(to: string, id: string): void;
}

/** Członek zespołu: nazwa, rola, opcjonalny numer agenta oraz stan. */
interface TeamMember {
  name: string;
  role: string;
  agentNumber?: number;
  state: string;
}

/** Stan zespołu: wersja, nazwa, członkowie, budżet oraz znacznik czasu utworzenia. */
interface TeamState {
  version: number;
  name: string;
  members: TeamMember[];
  budgetUsd: number;
  createdAt: string;
}

/** Rodzaj zdarzenia zespołu: bezczynność współpracownika albo zakończenie zadania. */
type TeamEventKind = "TeammateIdle" | "TaskCompleted";

/** Zdarzenie zespołu: rodzaj, agent, opcjonalny identyfikator zadania oraz znacznik czasu. */
interface TeamEvent {
  kind: TeamEventKind;
  agent: string;
  taskId?: string;
  at: number;
}

/** Uchwyt kontekstu orkiestracji udostępniający stan, podgląd końca dziennika, wynik oraz kanał wiadomości. */
interface ContextHandle {
  name: string;
  status: "ready" | "stepping" | "idle" | "failed" | "released";
  tail(lines: number): Promise<string>;
  result(): Promise<AgentCompletion>;
  log(text: string): Promise<void>;
}

/** Interfejs orkiestracji kontekstów udostępniający tworzenie, zwalnianie oraz wyliczanie kontekstów. */
interface ContextApi {
  spawnContext(options: { name: string; role: string; initialPrompt: string; fork?: boolean }): Promise<ContextHandle>;
  releaseContext(name: string): Promise<void>;
  listContexts(): Promise<ContextHandle[]>;
}

/** Powiązanie zadania z agentem: identyfikator zadania, numer agenta, rola oraz nazwa zespołu. */
interface TaskAgentLink {
  taskId: string;
  agentNumber?: number;
  role?: string;
  teamName?: string;
}

// Narzędzie przepływu pracy: rozdzielanie, potok, limity, dziennik oraz schemat wyjścia.

/** Schemat wyjścia agenta: definicja schematu oraz znacznik ścisłości. */
interface OutputSchema {
  schema: Record<string, unknown>;
  strict?: boolean;
}

/** Ograniczenie zestawu narzędzi agenta przepływu pracy; wyłącznie zawęża zestaw, nigdy go nie poszerza. */
interface ToolClamp {
  disallowedTools?: string[];
  bashCommandClamp?: string[];
}

/** Opcje agenta przepływu pracy: model, poziom wysiłku, budżet, narzędzia, ograniczenie oraz schemat wyjścia. */
interface WorkflowAgentOptions {
  model?: string;
  effort?: EffortSetting;
  budget?: Budget;
  tools?: string[];
  clamp?: ToolClamp;
  outputSchema?: OutputSchema;
}

/** Interfejs skryptu przepływu pracy udostępniający uruchomienie agenta, wykonanie równoległe i potokowe, fazę oraz dziennik. */
interface WorkflowScriptApi {
  agent(prompt: string, options?: WorkflowAgentOptions): Promise<AgentCompletion>;
  parallel<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]>;
  pipeline<T, R>(items: readonly T[], run: (item: T, previous: R | undefined) => Promise<R>): Promise<R[]>;
  phase(name: string, run: () => Promise<void>): Promise<void>;
  log(text: string): void;
}

/** Konfiguracja współbieżności: maksymalna liczba równoczesnych slotów oraz odstęp rozsuwający ich starty. */
interface ConcurrencyConfig {
  maxConcurrent: number;
  staggerMs: number;
}

/** Brama współbieżności udostępniająca wykonanie w slocie oraz oczekiwanie na zakończenie wszystkich slotów. */
interface ConcurrencyGate {
  inSlot<T>(run: () => Promise<T>): Promise<T>;
  join(): Promise<void>;
}

/** Budżet przepływu pracy: łączne tokeny, łączny koszt oraz liczba agentów. */
interface WorkflowBudget {
  totalTokens?: number;
  totalCostUsd?: number;
  agentCount?: number;
}

/** Wpis dziennika przepływu pracy: numer wywołania, identyfikator agenta, status oraz wynik. */
interface JournalEntry {
  call: number;
  agentId?: AgentId;
  status: "started" | "completed" | "failed";
  result?: unknown;
}

/** Port dziennika przepływu pracy; wznowienie rozpoczyna się od pierwszego wywołania bez zapisanego wyniku. */
interface JournalPort {
  appendStarted(call: number): Promise<void>;
  appendResult(call: number, agentId: AgentId, result: unknown): Promise<void>;
  appendFailed(call: number, reason: string): Promise<void>;
  completed(): Promise<JournalEntry[]>;
}

/** Sygnał zatrzymania przebiegu: rodzaj oraz liczba ponownych uruchomień. */
interface StallSignal {
  kind: "stalled" | "reply-lost";
  restarts: number;
}

/** Uchwyt przebiegu przepływu pracy: identyfikator, status oraz postęp. */
interface WorkflowRunHandle {
  workflowId: string;
  status: "running" | "done" | "failed" | "stopped";
  progress: number;
}

// Planowanie wieloagentowe, planowanie wybudzenia oraz powiązanie zadań z harmonogramem.

/** Szablon planu wieloagentowego. */
type MultiAgentPlanTemplate = "three_subagents_with_critique" | "simple_plan" | "visual_plan";

/** Gałąź planu wieloagentowego: rola, treść, model oraz limit tur. */
interface PlanBranch {
  role: string;
  prompt: string;
  model?: string;
  stopAfterTurns?: number;
}

/** Plan wieloagentowy: szablon, gałęzie, opcjonalny krytyk oraz limit tur. */
interface MultiAgentPlan {
  template: MultiAgentPlanTemplate;
  branches: PlanBranch[];
  critic?: PlanBranch;
  maxTurns: number;
}

/** Żądanie planowania rozszerzonego; tryb rozproszony rozkłada cel na równoległe konteksty planujące. */
interface UltraplanRequest {
  goal: string;
  parallelContexts: number;
  teleport: boolean;
}

/** Wyzwalacz wybudzenia: czasowy z chwilą albo zdarzeniowy z nazwą zdarzenia. */
type WakeTrigger = { kind: "time"; atMs: number } | { kind: "event"; event: string };

/** Żądanie zaplanowania wybudzenia; wykonanie realizuje podsystem harmonogramu. */
interface ScheduleRequest {
  trigger: WakeTrigger;
  prompt?: string;
  routine?: string;
}

/** Uchwyt zaplanowanego wybudzenia: identyfikator, wyzwalacz oraz znacznik czasu utworzenia. */
interface ScheduleHandle {
  id: string;
  trigger: WakeTrigger;
  createdAt: number;
}

/** Powiązanie zadania z harmonogramem: identyfikator zadania, wyzwalacz oraz identyfikator wpisu harmonogramu. */
interface TaskScheduleLink {
  taskId: string;
  trigger?: WakeTrigger;
  cronId?: string;
}

/** Niezmienna lista nazw zarezerwowanych, chronionych przed użyciem jako adres agenta. */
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

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
