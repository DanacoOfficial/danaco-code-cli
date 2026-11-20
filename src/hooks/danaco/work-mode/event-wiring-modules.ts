// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-wiring-modules.
//
// Odpowiedzialność: moduł wiąże porty modułów trybu pracy z ich implementacjami, składając
// zależności poszczególnych modułów z zależności wspólnych środowiska uruchomieniowego; każdy port
// wywołuje operację modułu o tej samej nazwie.
//
// Zależności: moduł quality/single-test oraz moduły work-mode wiązane z portami obsługi zdarzeń.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { testsInCommand } from "../quality/single-test.ts";
import * as adhoc from "./adhoc-verify.ts";
import * as autopilot from "./autopilot.ts";
import * as debuggerModule from "./debugger.ts";
import * as decisions from "./decisions.ts";
import type { DecisionDeps } from "./decisions.ts";
import type { EventPorts } from "./event-ports.ts";
import { createRuntime } from "./event-wiring-runtime.ts";
import type { WiringRuntime } from "./event-wiring-runtime.ts";
import * as evidence from "./evidence.ts";
import * as goal from "./goal.ts";
import * as limits from "./limits.ts";
import * as loopGuard from "./loop-guard.ts";
import type { LoopDeps } from "./loop-guard.ts";
import type { PyDict } from "./python-value.ts";
import * as resume from "./resume.ts";
import type { ResumeDeps } from "./resume.ts";
import * as supervisor from "./supervisor.ts";
import * as supervisorConfig from "./supervisor-config.ts";
import type { SupervisorDeps } from "./supervisor-config.ts";
import * as supervisorDefault from "./supervisor-default.ts";
import type { SupervisorDefaultDeps } from "./supervisor-default.ts";
import * as mailbox from "./supervisor-mailbox.ts";
import type { MailboxStore } from "./supervisor-mailbox.ts";
import * as team from "./team.ts";
import type { TeamDeps } from "./team.ts";
import type { DebuggerDeps, QuestionThread } from "./debugger.ts";

/** Zależności modułów, które budują się z zależności innych modułów. */
interface ModuleDeps {
  readonly supervisor: SupervisorDeps;
  readonly debugger: DebuggerDeps;
  readonly team: TeamDeps;
  readonly decisions: DecisionDeps;
  readonly loop: LoopDeps;
  readonly resume: ResumeDeps;
  readonly supervisorDefault: SupervisorDefaultDeps;
}

/**
 * Wątek pytań debugera uruchamiany po zakończeniu bieżącego kroku pętli: treść działa do końca, bo
 * proces debugera i tak czeka na odpowiedź, a zatrzymanie ustawia znacznik sprawdzany przez treść.
 */
function startQuestionThread(sleepSeconds: (seconds: number) => void): DebuggerDeps["startThread"] {
  return (body): QuestionThread => {
    let stopFlag = false;
    const finished: Promise<void> = Promise.resolve().then(() => body(() => stopFlag, sleepSeconds));
    return {
      stop: () => {
        stopFlag = true;
      },
      join: () => {
        void finished;
      },
    };
  };
}

/** Buduje zależności modułów z zależności wspólnych. */
function createModuleDeps(rt: WiringRuntime): ModuleDeps {
  const supervisorDeps: SupervisorDeps = {
    messages: rt.messages,
    route: rt.route,
    env: rt.env,
    clock: rt.clock,
    lock: rt.lock,
    codeDirectory: rt.codeDirectory,
    nodeName: rt.nodeName,
    account: rt.account,
    evidence: rt.evidence,
    gatewayRun: rt.gatewayRun,
    marker: rt.marker,
    randomBytes: rt.randomBytes,
    testsInCommand: (command, cwd) => testsInCommand(command, cwd, rt.env, rt.env["HOME"]),
    sleep: rt.sleep,
    pid: rt.pid,
  };
  const debuggerDeps: DebuggerDeps = { ...supervisorDeps, startThread: startQuestionThread(rt.sleep) };
  const loopDeps: LoopDeps = { notice: rt.notice, clock: rt.clock, env: rt.env, codeDirectory: rt.codeDirectory, cost: rt.cost, sessionDir: rt.sessionDir, pid: rt.pid };
  const resumeDeps: ResumeDeps = { messages: rt.messages, sessionDir: rt.sessionDir, clock: rt.clock, env: rt.env, pid: rt.pid, userName: rt.account, lock: rt.lock };
  const supervisorDefaultDeps: SupervisorDefaultDeps = {
    messages: rt.messages,
    notice: rt.notice,
    env: rt.env,
    clock: rt.clock,
    mailbox: { load: (store, session) => mailbox.load(store as MailboxStore, session), change: (store, session, mutate) => mailbox.change(supervisorDeps, store as MailboxStore, session, mutate) },
  };
  const decisionDeps: DecisionDeps = {
    messages: rt.messages,
    env: rt.env,
    pid: rt.pid,
    clock: rt.clock,
    supervisor: { ID_ISSUES: supervisorDefault.ID_ISSUES, issue: (state) => supervisorDefault.issue(state) },
    loopGuard: { ID_ISSUES: loopGuard.ID_ISSUES, issue: (state) => loopGuard.pendingIssue(state) },
    resume: { ID_ISSUES: resume.ID_ISSUES, issue: (sessionId) => resume.issue(sessionId, resumeDeps) },
  };
  const teamDeps: TeamDeps = {
    messages: rt.messages,
    route: rt.route,
    env: rt.env,
    clock: rt.clock,
    workModeDirectory: rt.codeDirectory,
    account: rt.account,
    randomBytes: rt.randomBytes,
    agents: rt.agents,
    limitsSessionDirectory: rt.sessionDir,
    stateDirectory: rt.stateDirectory,
    decisions: decisionDeps,
    pid: rt.pid,
  };
  return { supervisor: supervisorDeps, debugger: debuggerDeps, team: teamDeps, decisions: decisionDeps, loop: loopDeps, resume: resumeDeps, supervisorDefault: supervisorDefaultDeps };
}

/** Moduły zewnętrzne wobec obsługi zdarzeń wiązane z prawdziwymi modułami, bez portu widoków. */
function createModulePorts(rt: WiringRuntime, deps: ModuleDeps): Omit<EventPorts, "prompt"> {
  const asMailbox = (store: unknown): MailboxStore => store as MailboxStore;
  const autopilotDeps = { messages: rt.messages, env: rt.env, codeDirectory: rt.codeDirectory, clock: rt.clock };
  const adhocDeps = { messages: rt.messages, ports: adhoc.bindAdhocPorts(rt.evidence, rt.goal), clock: rt.clock, pid: rt.pid };
  return {
    evidence: {
      active: (container) => evidence.activeEvidence(container),
      everythingFinished: (proof) => evidence.everythingFinished(proof),
      directoriesSessionAboutId: (id8) => evidence.directoriesSessionAboutId(rt.evidence, id8),
      parseScope: (scope) => evidence.parseScope(rt.evidence, scope),
      retryVerification: (proof) => evidence.retryVerifications(proof),
      returnFailuresVerifier: (proof, note) => evidence.returnFailuresVerifier(rt.evidence, proof, note),
      accept: (container, argument) => evidence.accept(rt.evidence, container, argument),
      reject: (container, argument) => evidence.reject(rt.evidence, container, argument),
      table: (proof) => evidence.table(rt.evidence, proof),
      finish: (container) => evidence.finish(rt.evidence, container),
      initialize: (container, argument, session, cwd, options) =>
        evidence.initialize(rt.evidence, container, argument, session, cwd, options?.agent ?? false, options?.auto ?? false),
      withEvidence: (argument) => evidence.withEvidence(argument ?? ""),
    },
    limits: {
      isLimitIssue: (state, argument) => limits.isLimitIssue(state, argument),
      resolve: (state, accept, argument) => limits.resolve(rt.limits, state, accept, argument),
      enableScope: (state, argument, cwd) => limits.enableScope(rt.limits, state, argument, cwd),
      disableScope: (state) => limits.disableScope(rt.limits, state),
      enableLimit: (state, argument, transcript) => limits.enableLimit(rt.limits, state, argument, transcript),
      disableLimit: (state) => limits.disableLimit(rt.limits, state),
    },
    loopGuard: {
      ID_ISSUES: loopGuard.ID_ISSUES,
      isIssue: (state, argument) => loopGuard.isIssue(state, argument),
      resolve: (state, accept, argument) => loopGuard.resolve(deps.loop, state, accept, argument),
      messageDanacoOfficial: (state) => loopGuard.messageDanacoOfficial(deps.loop, state),
      active: (state) => loopGuard.active(state),
      atStage: (state, transcript, sessionId) => ({ ...loopGuard.atStage(deps.loop, state, transcript, sessionId) }),
      atTool: (state, tool, input, transcript, sessionId) => ({ ...loopGuard.atTool(deps.loop, state, tool, input ?? null, transcript, sessionId) }),
    },
    decisions: { noteAction: (state, ids, action) => decisions.noteAction(state, ids, action) },
    supervisor: {
      NAME: mailbox.NAME,
      parseArgument: (argument) => supervisorConfig.parseArgument(deps.supervisor, argument),
      settingsDescription: (settings) => supervisorConfig.settingsDescription(deps.supervisor, settings),
      atPrompt: (event, session, store) => ({ ...supervisor.atPrompt(deps.supervisor, event, session, asMailbox(store)) }),
      processSupervisor: () => supervisorConfig.processSupervisor(deps.supervisor),
      answersWithData: (data) => supervisor.answersWithData(deps.supervisor, data),
      enable: (store, session, event) => supervisor.enable(deps.supervisor, asMailbox(store), session, event),
      askQuestion: (store, session, question) => supervisor.askQuestion(deps.supervisor, asMailbox(store), session, question),
      summary: (store, session, supervision) => supervisor.summary(deps.supervisor, asMailbox(store), session, supervision),
      shorten: (text, limit) => mailbox.shorten(text, limit),
      waitOnAnswer: (store, session, id, seconds) => supervisor.waitOnAnswer(deps.supervisor, asMailbox(store), session, id, seconds),
      waitingTime: (config) => supervisorConfig.waitingTimeOnAnswer(deps.supervisor, config),
      configuration: () => supervisorConfig.configuration(deps.supervisor),
      load: (store, session) => mailbox.load(asMailbox(store), session),
      change: (store, session, mutate) => mailbox.change(deps.supervisor, asMailbox(store), session, mutate),
    },
    debugger: {
      NAME: debuggerModule.NAME,
      parseArgument: (argument) => debuggerModule.parseArgument(deps.debugger, argument),
      key: (session) => debuggerModule.mailboxKey(session),
      enable: (store, session) => debuggerModule.enable(deps.debugger, asMailbox(store), session),
      summary: (store, session, settings) => debuggerModule.summary(deps.debugger, asMailbox(store), session, settings),
      configuration: () => debuggerModule.configuration(deps.debugger),
      atTool: (_event, session, store) => ({ ...debuggerModule.atTool(deps.debugger, session, asMailbox(store)) }),
      rootRepo: (cwd) => debuggerModule.rootRepo(rt.env, cwd) ?? "",
      settingsDescription: (settings) => debuggerModule.settingsDescription(settings),
    },
    team: {
      start: (state, session, argument, cwd) => team.start(deps.team, state, session, argument, cwd),
      stop: (state, session) => team.stop(deps.team, state, session),
      view: (session, action, argument) => team.view(deps.team, session, action, argument),
      refresh: (session, profile) => team.refresh(deps.team, session, false, profile),
      isTeamError: (failure) => failure instanceof team.TeamError,
    },
    goal: {
      setWithWork: (session, text) => void goal.setGoalWithWork(rt.goal, session, text),
      command: (session, argument) => goal.goalCommand(rt.goal, session, argument),
      sessionDir: (sessionId) => rt.sessionDir(sessionId),
    },
    autopilot: {
      expand: (argument, cwd) => autopilot.expand(autopilotDeps, argument, cwd),
      setState: (state) => autopilot.setState(autopilotDeps, state),
      periodicReportDue: (state) => autopilot.periodicReportDue(rt.clock, state),
      writeReportPeriodic: (directory, report) => void autopilot.writeReportPeriodic(autopilotDeps, directory, report),
    },
    adhoc: {
      prepare: (state, session, argument, cwd) => adhoc.prepare(adhocDeps, state, session, argument, cwd),
      receive: (state, _store, session) => adhoc.receive(adhocDeps, state, rt.stateDirectory(), session),
    },
    resume: {
      ID_ISSUES: resume.ID_ISSUES,
      isIssue: (session, argument) => resume.isIssue(session, argument, deps.resume),
      resolve: (session, accept) => resume.resolve(session, accept, deps.resume),
      enable: (state, session, cwd) => resume.enable(state, session, cwd, deps.resume),
      disable: (state, session, cwd) => resume.disable(state, session, cwd, deps.resume),
    },
    supervisorDefault: {
      ID_ISSUES: supervisorDefault.ID_ISSUES,
      shouldEnable: (state) => supervisorDefault.shouldEnable(state, deps.supervisorDefault),
      isIssue: (state, argument) => supervisorDefault.isIssue(state, argument),
      resolve: (state, accept, argument) => supervisorDefault.resolve(state, accept, argument, deps.supervisorDefault),
      takeOver: (store, session, state) => supervisorDefault.takeOver(store, session, state, deps.supervisorDefault),
    },
    backgroundAgents: rt.backgroundAgents,
  };
}

export { createModuleDeps, createModulePorts, startQuestionThread };
export type { ModuleDeps };
export { createRuntime };
export type { PyDict };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
