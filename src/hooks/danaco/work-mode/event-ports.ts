// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Obsługa zdarzeń trybów pracy korzysta z modułów dowodów, limitów, nadzorcy, debugera i zespołu
// wyłącznie przez poniższe porty; każdy odpowiada wywołaniom modułu o tej samej nazwie w
// serwerze.

import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import type { BackgroundAgents } from "./command-exec.ts";
import type { CommandCatalog } from "./commands.ts";
import type { ChatDeps, ChatEvidence } from "./chat-silence.ts";
import type { ExecDeps } from "./command-exec.ts";
import type { NoticeDeps } from "./notice.ts";
import type { PyDict } from "./python-value.ts";
import type { StateDeps, Store } from "./state.ts";

/** Dowody trybu z planem (moduł evidence). */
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

/** Limity i zakres pracy (moduł limits). */
interface LimitsPort {
  isLimitIssue(state: PyDict, argument: string): boolean;
  resolve(state: PyDict, accept: boolean, argument: string): string;
  enableScope(state: PyDict, argument: string, cwd: string): string;
  disableScope(state: PyDict): string;
  enableLimit(state: PyDict, argument: string, transcript: string): string;
  disableLimit(state: PyDict): string;
}

/** Wykrywacz pętli (moduł loop_guard). */
interface LoopGuardPort {
  readonly ID_ISSUES: string;
  isIssue(state: PyDict, argument: string): boolean;
  resolve(state: PyDict, accept: boolean, argument: string): string;
}

/** Notatki o decyzjach (moduł decisions). */
interface DecisionsPort {
  noteAction(state: PyDict, ids: string[], action: string): void;
}

/** Nadzorca (moduł supervisor). */
interface SupervisorPort {
  readonly NAME: string;
  parseArgument(argument: string): PyDict;
  settingsDescription(settings: PyDict): string;
  answersWithData(data: PyDict): string;
  load(store: unknown, session: string): PyDict;
  change<T>(store: unknown, session: string, mutate: (data: PyDict) => T): T;
}

/** Debuger (moduł debugger). */
interface DebuggerPort {
  readonly NAME: string;
  parseArgument(argument: string): PyDict;
  rootRepo(cwd: string): string;
  settingsDescription(settings: PyDict): string;
}

/** Zespół ról (moduł team). */
interface TeamPort {
  start(state: PyDict, session: string, argument: string, cwd: string): [string, string];
  stop(state: PyDict, session: string): string;
  isTeamError(failure: unknown): boolean;
}

/** Cel sesji (moduł goal). */
interface GoalPort {
  setWithWork(session: string, text: string): void;
  command(session: string, argument: string): [boolean, string, string];
}

/** Autopilot (moduł autopilot). */
interface AutopilotPort {
  expand(argument: string, cwd: string): [[string, string][], string[]];
  setState(state: PyDict): void;
}

/** Weryfikacja doraźna (moduł adhoc_verify). */
interface AdhocVerifyPort {
  prepare(state: PyDict, session: string, argument: string, cwd: string): PyDict;
}

/** Wznowienie pracy (moduł resume) z wywołaniem ujętym w sesję i katalog. */
interface ResumePort {
  readonly ID_ISSUES: string;
  isIssue(session: string, argument: string): boolean;
  resolve(session: string, accept: boolean): string;
  enable(state: PyDict, session: string, cwd: string): string;
  disable(state: PyDict, session: string, cwd: string): string;
}

/** Nadzór domyślny (moduł supervisor_default). */
interface SupervisorDefaultPort {
  readonly ID_ISSUES: string;
  shouldEnable(state: PyDict): string | null;
  isIssue(state: PyDict, argument: string): boolean;
  resolve(state: PyDict, accept: boolean, argument: string): [string, string];
}

/** Moduły zewnętrzne wobec obsługi zdarzeń. */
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
  readonly backgroundAgents: () => BackgroundAgents | null;
}

/** Zależności obsługi zdarzeń trybów pracy. */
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

/** Pamięć wspólna obsługi jednego zdarzenia: dodatki nadzorcy do wyjścia i wyjście hooka. */
interface EventContext {
  readonly deps: EventDeps;
  readonly addition: { kontekst: string; komunikat: string };
  readonly output: string[];
}

export type {
  EvidencePort, LimitsPort, LoopGuardPort, DecisionsPort, SupervisorPort, DebuggerPort, TeamPort, GoalPort, AutopilotPort, AdhocVerifyPort, ResumePort,
  SupervisorDefaultPort, EventPorts, EventDeps, EventContext,
};
