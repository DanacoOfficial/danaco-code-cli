// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-ports.
//
// Odpowiedzialność: moduł deklaruje interfejsy portów oraz zależności, przez które obsługa zdarzeń
// trybu pracy korzysta z modułów dowodów, limitów, wykrywacza pętli, nadzorcy, debugera, zespołu ról
// oraz pozostałych modułów współpracujących; każdy port odpowiada operacji modułu o tej samej nazwie.
//
// Zależności: typy EnvSource, Clock i HookMessages oraz typy modułów work-mode command-exec,
// commands, chat-silence, notice, python-value i state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import type { BackgroundAgents } from "./command-exec.ts";
import type { CommandCatalog } from "./commands.ts";
import type { ChatDeps, ChatEvidence } from "./chat-silence.ts";
import type { ExecDeps } from "./command-exec.ts";
import type { NoticeDeps } from "./notice.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import type { StateDeps, Store } from "./state.ts";

/** Typ dotyczy: moduł agentów w tle w zakresie wymaganym przez obsługę zdarzeń. */
interface BackgroundAgentsFull extends BackgroundAgents {
  readonly finalStates: readonly string[];
  message(session: string, number: number, text: string, from: string): PyDict;
  hasPendingMessage(session: string, number: number): boolean;
  notifications(session: string): string;
  sessionDir(session: string): string;
}

/** Typ dotyczy: dowody trybu z planem (moduł evidence). */
interface EvidencePort extends ChatEvidence {
  parseScope(scope: string): [number[], boolean, string[], string];
  retryVerification(evidence: PyDict): number[];
  returnFailuresVerifier(evidence: PyDict, note: string): number[];
  accept(container: PyDict, argument: string): [boolean, string, string];
  reject(container: PyDict, argument: string): [boolean, string, string];
  table(evidence: PyDict): string;
  finish(container: PyDict): string;
  initialize(container: PyDict, argument: string, session: string, cwd: string, options?: { auto?: boolean; agent?: boolean }): [boolean, string, string];
  withEvidence(argument: string | null): boolean;
}

/** Typ dotyczy: limity i zakres pracy (moduł limits). */
interface LimitsPort {
  isLimitIssue(state: PyDict, argument: string): boolean;
  resolve(state: PyDict, accept: boolean, argument: string): string;
  enableScope(state: PyDict, argument: string, cwd: string): string;
  disableScope(state: PyDict): string;
  enableLimit(state: PyDict, argument: string, transcript: string): string;
  disableLimit(state: PyDict): string;
}

/** Typ dotyczy: wykrywacz pętli (moduł loop_guard). */
interface LoopGuardPort {
  readonly ID_ISSUES: string;
  isIssue(state: PyDict, argument: string): boolean;
  resolve(state: PyDict, accept: boolean, argument: string): string;
  messageDanacoOfficial(state: PyDict): boolean;
  active(state: PyDict): boolean;
  atStage(state: PyDict, transcript: string, sessionId: string): PyDict;
  atTool(state: PyDict, tool: string, input: PyValue | undefined, transcript: string, sessionId: string): PyDict;
}

/** Typ dotyczy: notatki o decyzjach (moduł decisions). */
interface DecisionsPort {
  noteAction(state: PyDict, ids: string[], action: string): void;
}

/** Typ dotyczy: nadzorca (moduł supervisor). */
interface SupervisorPort {
  readonly NAME: string;
  parseArgument(argument: string): PyDict;
  settingsDescription(settings: PyDict): string;
  atPrompt(event: PyDict, session: string, store: unknown): PyDict;
  processSupervisor(): boolean;
  answersWithData(data: PyDict): string;
  enable(store: unknown, session: string, event: PyDict): void;
  askQuestion(store: unknown, session: string, question: string): [string, boolean];
  summary(store: unknown, session: string, supervision: PyDict): string;
  shorten(text: string, limit: number): string;
  waitOnAnswer(store: unknown, session: string, id: string, seconds: number): string | null;
  waitingTime(config: PyDict): number;
  configuration(): PyDict;
  load(store: unknown, session: string): PyDict;
  change<T>(store: unknown, session: string, mutate: (data: PyDict) => T): T;
}

/** Typ dotyczy: debuger (moduł debugger). */
interface DebuggerPort {
  readonly NAME: string;
  parseArgument(argument: string): PyDict;
  key(session: string): string;
  enable(store: unknown, session: string): void;
  summary(store: unknown, session: string, settings: PyDict): string;
  configuration(): PyDict;
  atTool(event: PyDict, session: string, store: unknown): PyDict;
  rootRepo(cwd: string): string;
  settingsDescription(settings: PyDict): string;
}

/** Typ dotyczy: zespół ról (moduł team). */
interface TeamPort {
  start(state: PyDict, session: string, argument: string, cwd: string): [string, string];
  stop(state: PyDict, session: string): string;
  view(session: string, action: string, argument: string): string;
  refresh(session: string, profile: string): string[];
  isTeamError(failure: unknown): boolean;
}

/** Typ dotyczy: cel sesji (moduł goal). */
interface GoalPort {
  setWithWork(session: string, text: string): void;
  command(session: string, argument: string): [boolean, string, string];
  sessionDir(sessionId: string): string;
}

/** Typ dotyczy: autopilot (moduł autopilot). */
interface AutopilotPort {
  expand(argument: string, cwd: string): [[string, string][], string[]];
  setState(state: PyDict): void;
  periodicReportDue(state: PyDict): boolean;
  writeReportPeriodic(directory: string, report: string): void;
}

/** Typ dotyczy: weryfikacja doraźna (moduł adhoc_verify). */
interface AdhocVerifyPort {
  prepare(state: PyDict, session: string, argument: string, cwd: string): PyDict;
  receive(state: PyDict, store: unknown, session: string): string;
}

/** Typ dotyczy: wznowienie pracy (moduł resume) z wywołaniem ujętym w sesję i katalog. */
interface ResumePort {
  readonly ID_ISSUES: string;
  isIssue(session: string, argument: string): boolean;
  resolve(session: string, accept: boolean): string;
  enable(state: PyDict, session: string, cwd: string): string;
  disable(state: PyDict, session: string, cwd: string): string;
}

/** Typ dotyczy: nadzór domyślny (moduł supervisor_default). */
interface SupervisorDefaultPort {
  readonly ID_ISSUES: string;
  shouldEnable(state: PyDict): string | null;
  isIssue(state: PyDict, argument: string): boolean;
  resolve(state: PyDict, accept: boolean, argument: string): [string, string];
  takeOver(store: unknown, session: string, state: PyDict): string;
}

/** Typ dotyczy: widoki i skutki uboczne obsługi UserPromptSubmit zależne od modułów raportów, sesji i procesów. */
interface PromptPort {
  report(state: PyDict, sessionId: string, argument: string, transcript: string, cwd: string, store: unknown, unread: number, agentsDirectory: string): string | Promise<string>;
  costText(transcript: string, agentsDirectory: string): string | Promise<string>;
  accountsView(): string | Promise<string>;
  billing(command: string, sessionId: string, transcript: string, agentsDirectory: string): string | Promise<string>;
  sessionsHash(argument: string): string | Promise<string>;
  adhocView(event: PyDict, session: string, store: unknown, task: PyDict | undefined): string | Promise<string>;
  sessionInfo(sessionId: string, cwd: string): string | Promise<string>;
  sessionsAll(): string | Promise<string>;
  decisions(state: PyDict, unread: number): string;
  agentsView(session: string, action: string, argument: string): string | Promise<string>;
  execute(id: string, argument: string, event: PyDict, session: string, store: unknown, state: PyDict, command: string): string | Promise<string>;
  journal(store: unknown, session: string): string[];
  stateRows(state: PyDict, session: string): string;
  writeCostReport(event: PyDict, session: string, reason: string): string | Promise<string>;
  initQueue(event: PyDict, session: string, store: unknown): void;
  armObserver(event: PyDict, session: string, store: unknown): void;
  agentsDirectory(session: string): string;
  handleSubagentPrompt(event: PyDict): number;
  markerRole(sessionId: string, event: PyDict): string;
  armSupervisor(event: PyDict, session: string, store: unknown): void;
  armDebugger(event: PyDict, session: string, store: unknown): void;
  addNotice(store: unknown, session: string, text: string): void;
}

/** Typ dotyczy: moduły zewnętrzne wobec obsługi zdarzeń. */
interface EventPorts {
  readonly evidence: EvidencePort;
  readonly limits: LimitsPort;
  readonly loopGuard: LoopGuardPort;
  readonly decisions: DecisionsPort;
  readonly supervisor: SupervisorPort;
  readonly debugger: DebuggerPort;
  readonly team: TeamPort;
  readonly goal: GoalPort;
  readonly autopilot: AutopilotPort;
  readonly adhoc: AdhocVerifyPort;
  readonly resume: ResumePort;
  readonly supervisorDefault: SupervisorDefaultPort;
  readonly backgroundAgents: () => BackgroundAgentsFull | null;
  readonly prompt: PromptPort;
}

/** Typ dotyczy: zależności obsługi zdarzeń trybów pracy. */
interface EventDeps {
  readonly env: EnvSource;
  readonly clock: Clock;
  readonly pid: number;
  readonly messages: HookMessages;
  readonly notice: NoticeDeps;
  readonly official: (key: string, group: string, values: Record<string, string | number>) => string;
  readonly stateDeps: StateDeps;
  readonly catalog: CommandCatalog;
  readonly chat: ChatDeps;
  readonly exec: ExecDeps;
  readonly ports: EventPorts;
  readonly openStore: (directory?: string) => Store;
  readonly stateDirectory: () => string;
  readonly diagnostics: (description: string) => void;
}

/** Typ dotyczy: pamięć wspólna obsługi jednego zdarzenia: dodatki nadzorcy do wyjścia i wyjście hooka. */
interface EventContext {
  readonly deps: EventDeps;
  readonly addition: { kontekst: string; komunikat: string };
  readonly output: string[];
}

export type {
  EvidencePort, LimitsPort, LoopGuardPort, DecisionsPort, SupervisorPort, DebuggerPort, TeamPort, GoalPort, AutopilotPort, AdhocVerifyPort, ResumePort,
  SupervisorDefaultPort, PromptPort, BackgroundAgentsFull, EventPorts, EventDeps, EventContext,
};

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
