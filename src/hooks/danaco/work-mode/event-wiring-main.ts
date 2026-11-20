// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-wiring-main.
//
// Odpowiedzialność: moduł składa całość obsługi zdarzeń trybu pracy — z jednego zestawu opcji buduje
// zależności wszystkich etapów obsługi, a wejście uruchamia wybrany tryb obsługi zdarzenia.
//
// Zależności: biblioteka standardowa node:fs, moduły guards oraz moduły work-mode składające
// środowisko uruchomieniowe i porty obsługi zdarzeń.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync, realpathSync, statSync } from "node:fs";
import { bindAccounts } from "../guards/accounts-guard.ts";
import { passwordContext, unlockPath, unlockedByParent, unlockedFlag, unlockedForGuard } from "../guards/password.ts";
import { MODE_MARKER, decision as markerDecision, loggerSyslog, unlockedByMarker } from "../guards/session-marker.ts";
import { bindDiskGuard } from "../guards/disk-guard.ts";
import { bindSecretsGuard, codeReadsSecret, nodeGuardSystem } from "../guards/secrets-guard.ts";
import { originByPromptId } from "../guards/transcript.ts";
import { ControlBase } from "../control-base.ts";
import * as account from "./account-variables.ts";
import { questionAllowed, onStop, onTool, sessionStart } from "./chat-silence.ts";
import * as decisions from "./decisions.ts";
import { agentNotifications, beforeEvent, handleCommands, loopCostReport, measureLoop, teamAtEvent, writeCostReport } from "./event-flow.ts";
import { armObserverSafely, armWhenSupervisionEnabled, handleObserver, handleProcess, armProcess } from "./event-loops.ts";
import type { DetachedKind, LoopDeps } from "./event-loops.ts";
import { main } from "./event-main.ts";
import type { MainContext, MainPorts } from "./event-main.ts";
import { emit } from "./event-prompt.ts";
import type { EventContext } from "./event-ports.ts";
import { commandsWithQueue, receiveQueue } from "./event-queue.ts";
import type { RulesHookPort } from "./event-session.ts";
import type { StopPorts } from "./event-stop-ports.ts";
import { hardRules, toolsWriteTargets } from "./event-tool-evaluate.ts";
import { handleSubagentPrompt, handleTool, isPasswordMessage, limitMeasurement, passwordNoticeSafely } from "./event-tool-handle.ts";
import type { HandleDeps, HandlePorts } from "./event-tool-handle.ts";
import type { ToolPorts } from "./event-tool-ports.ts";
import { createLoopDeps, createPromptPort, createEventDeps } from "./event-wiring-prompt.ts";
import type { LoopOptions, WiringHolder } from "./event-wiring-prompt.ts";
import { createModuleDeps } from "./event-wiring-modules.ts";
import { createRuntime } from "./event-wiring-runtime.ts";
import type { WiringOptions, WiringRuntime } from "./event-wiring-runtime.ts";
import * as evidence from "./evidence.ts";
import type { WatchAgents, WatchDeps, WatchIo } from "./event-watch.ts";
import { MAX_SIZE_B, rulesFile } from "./hook-rules-core.ts";
import type { HookRulesDeps } from "./hook-rules-core.ts";
import { afterHook, lookupUserName } from "./hook-rules-run.ts";
import { withNotices } from "./instant-commands.ts";
import * as interruption from "./interruption.ts";
import * as limits from "./limits.ts";
import type { Verdict } from "./event-tool-ports.ts";
import { checkWait } from "./wait-limits.ts";
import type { WaitDeps } from "./wait-limits.ts";
import { WorkflowNaming } from "./workflow-naming.ts";
import * as resume from "./resume.ts";
import * as rules from "./rules.ts";
import { trustedContentFromEnv } from "./rules-parse.ts";
import { SessionRole, DEVELOPER } from "./session-role.ts";
import type { SessionMarkers } from "./session-role.ts";
import * as subagentChannel from "./subagent-channel.ts";
import * as supervisor from "./supervisor.ts";
import * as supervisorConfig from "./supervisor-config.ts";
import * as verifier from "./verifier.ts";
import { isPyDict, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict } from "./python-value.ts";
import { safeSession, Store } from "./state.ts";
import * as debuggerModule from "./debugger.ts";
import { join } from "node:path";
import type { MailboxStore } from "./supervisor-mailbox.ts";
import * as team from "./team.ts";

/** Opcje złożenia obsługi zdarzeń. */
interface EventHandlerOptions extends WiringOptions, LoopOptions {
  /** Początek wiadomości innej sesji rozpoznawany po treści; bez niego tylko znacznik w treści. */
  readonly peerPrefix?: string;
  /** Moduł czuwania nad agentami w tle. */
  readonly watchAgents?: () => WatchAgents | null;
  /** Wejście i wyjście procesu hooka. */
  readonly io?: WatchIo;
  /** Znacznik zakresu sesji dla roli; bez niego odczyt znacznika bieżącego procesu z hosta. */
  readonly sessionMarkers?: SessionMarkers;
}

/** Wynik złożenia: wejście hooka i zależności do sprawdzenia w testach. */
interface EventHandler {
  run(argv: readonly string[]): Promise<number>;
  readonly context: MainContext;
  readonly runtime: WiringRuntime;
}

/** Ścieżka słownika nazw plików względem katalogu trybów: katalog reguł leży dwa poziomy wyżej. */
const NAMING_DICTIONARY = ["..", "..", "rules", "file-name-members.tsv"] as const;

/** Wejście i wyjście procesu: standardowe strumienie. */
function processIo(): WatchIo {
  return {
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
    readStdin: () => readFileSync(0, "utf8"),
    stdinIsTerminal: () => Boolean(process.stdin.isTTY),
  };
}

/** Składa obsługę zdarzeń z modułów trybów pracy. */
function createEventHandler(options: EventHandlerOptions): EventHandler {
  const rt = createRuntime(options);
  const modules = createModuleDeps(rt);
  const loops: LoopDeps = createLoopDeps(rt, modules, options);
  const holder: WiringHolder = { current: null, pending: [], costReportWritten: false };
  const current = (): EventContext => {
    if (holder.current === null) throw new Error("Brak kontekstu obsługi zdarzenia.");
    return holder.current;
  };
  const remember = (promise: Promise<unknown>): void => void holder.pending.push(promise);

  const guardAccounts = bindAccounts({ env: rt.env, system: { readText: (path) => readFileSync(path, "utf8") }, stderr: (line) => rt.diagnostics(line) });
  const passwords = passwordContext({ env: rt.env, marker: rt.markerContext, accounts: guardAccounts, messages: rt.messages, syslog: loggerSyslog, writeError: (text) => rt.diagnostics(text) });
  const role = new SessionRole({
    notice: rt.notice,
    env: rt.env,
    configFile: join(rt.codeDirectory, "session-role.json"),
    peerPrefix: options.peerPrefix ?? "",
    markers: options.sessionMarkers ?? { MODE_MARKER, decision: () => markerDecision(rt.markerContext), unlockedByMarker: (value) => unlockedByMarker(rt.markerContext, value as never) },
    password: { unlockedFlag: (session) => unlockedFlag(passwords, session), unlockedByParent: () => unlockedByParent(passwords) },
    transcript: { originByPromptId: (path, promptId) => originByPromptId(path, promptId) },
    uidAccount: rt.account,
  });
  const channelDeps = { env: rt.env, route: rt.route };
  const control = new ControlBase({ messages: rt.messages, switchStateDirectory: rt.stateDirectory(), lock: rt.lock, ...(options.random ? { random: options.random } : {}), ...(rt.env["DANACO_SESSION_ID"] ? { defaultSession: rt.env["DANACO_SESSION_ID"] } : {}) });

  const rulesDeps = { env: rt.env, trustedContent: trustedContentFromEnv(rt.env), notice: rt.notice, codeDirectory: rt.codeDirectory, hostname: rt.nodeName };
  const processDeps = { env: rt.env, pid: rt.pid, clock: rt.clock };
  const secrets = bindSecretsGuard({ messages: rt.messages, env: rt.env });
  const disk = bindDiskGuard({ messages: rt.messages, env: rt.env });
  const verdictOf = (value: readonly [string, string] | null): Verdict => value;
  const filesLimit = (): number => {
    const explicit = rt.env["DANACO_WORK_FILE_LIMIT"];
    return explicit ? Math.trunc(Number(explicit)) : account.filesLimitBulk(10, rt.env);
  };
  const waitDeps: WaitDeps = {
    notice: rt.notice,
    rules: {
      sleepSeconds: (args) => rules.sleepSeconds(args),
      tooLargeToAnalyse: (command) => rules.tooLargeToAnalyse(command, rt.env),
      inBackground: (command, input) => rules.inBackground(command, input),
      commands: (command) => rules.commands(command),
      name: (argv) => rules.name(argv),
    },
    env: rt.env,
    limitsFile: join(rt.codeDirectory, "wait-limits.json"),
  };
  const naming = new WorkflowNaming(rt.notice, join(rt.codeDirectory, ...NAMING_DICTIONARY));
  const accountShell = {
    commands: (command: string) => rules.commands(command),
    name: (argv: readonly string[]) => rules.name(argv),
  };
  const limitRules = {
    denySubagentTool: (tool: string, input: PyDict | null) => rules.denySubagentTool(rulesDeps, tool, input),
    writeLock: (shell: string) => rules.writeLock(rulesDeps, shell),
    lockGit: (shell: string) => rules.lockGit(rulesDeps, shell),
    lockProduction: (shell: string, set: readonly PyDict[] | null) => rules.lockProduction(rulesDeps, shell, set),
    subagentsLockShell: (shell: string) => rules.subagentsLockShell(rulesDeps, shell),
  };
  const toolPorts: ToolPorts = {
    commands: {
      canon: (text) => rt.catalog.canonical(text),
      recognizes: (text) => rt.catalog.recognize(text).pairs.length > 0,
      containsToken: (text) => rt.catalog.containsToken(text),
      forSubagents: (text) => rt.catalog.forSubagents(text),
    },
    guards: {
      secrets: {
        evaluate: (command, cwd) => verdictOf(secrets.evaluate(command, cwd)),
        secretPath: (path, cwd) => secrets.secretPath(path, cwd),
        codeReadsSecret: (code, cwd) => codeReadsSecret(code, { messages: rt.messages, env: rt.env, system: nodeGuardSystem(), cwd }),
      },
      disk: {
        evaluate: (command, cwd) => verdictOf(disk.evaluate(command, cwd)),
        evaluateFileWrite: (path, cwd) => verdictOf(disk.evaluateFileWrite(path, cwd)),
      },
    },
    questionAllowed: (state, tool) => questionAllowed(state, tool),
    limitRefusal: (state, tool, input, shell) => limits.refusalAfterExhaustion(rt.limits, state, tool, input, shell, [], limitRules),
    scopeDirectories: (sessionId) => limits.additionalScopeDirectories(rt.limits, sessionId),
    accountRefusal: (event) => account.refusalTools(event, { notice: rt.notice, env: rt.env, parser: accountShell }),
    forcedLocks: (state, event) => account.withForcedLocks(state, event, rt.env),
    filesLimit,
    waitCheck: (tool, input) => checkWait(waitDeps, tool, input),
    namingCheck: (tool, input) => naming.check(tool, input),
    unlockedPassword: (event) => unlockedForGuard(passwords, pyTruthy(event["session_id"]) ? pyStr(event["session_id"]) : "", rt.account()),
  };

  /** Ścieżka odmowy w zakresie zespołu: zapis poza zakresem i katalogiem tymczasowym. */
  const refusalScopeAgent = (event: PyDict): string | null => {
    const scope = team.writeScopeFromEnv(modules.team);
    if (scope.length === 0) return null;
    const tool = pyTruthy(event["tool_name"]) ? pyStr(event["tool_name"]) : "";
    const input = isPyDict(event["tool_input"]) ? event["tool_input"] : {};
    const cwd = pyTruthy(event["cwd"]) ? pyStr(event["cwd"]) : "";
    const shell = rules.commandShell(tool, input);
    let targets = toolsWriteTargets(tool, input);
    let undetermined: string | null = null;
    if (shell) {
      const [more, unknown] = rules.scopeTargets(rulesDeps, shell, 0, cwd);
      targets = [...targets, ...more];
      undetermined = unknown;
    }
    const extra = rt.env["TMPDIR"] ? [rt.env["TMPDIR"]] : [];
    return rules.scopeLock(rulesDeps, targets, scope, cwd, extra, undetermined, rt.route("work_mode.event.team_scope_source"));
  };

  const parentState = (): [Store, string] | null => {
    if (rt.env["DANACO_SUBAGENT"] !== "1") return null;
    const directory = rt.env["DANACO_PARENT_STATE"] ?? "";
    const session = rt.env["DANACO_PARENT_SESSION"] ?? "";
    if (!directory || !session) return null;
    try {
      if (!statSync(directory).isDirectory()) return null;
    } catch {
      return null;
    }
    return [rt.openStore(realpathSync(directory)), safeSession(session)];
  };

  const subagentIsolated = (): boolean => rt.env["DANACO_SUBAGENT"] === "1";
  const armObserver = (event: PyDict, session: string, store: unknown): void => remember(armObserverSafely(loops, event, session, store as Store));

  /** Zależności obsługi narzędzia związane z kontekstem bieżącego zdarzenia. */
  const createHandleDeps = (ctx: EventContext): HandleDeps => {
    const handle: HandlePorts = {
      isSubagent: subagentIsolated,
      openStore: () => rt.openStore(),
      parentState,
      diagnostics: rt.diagnostics,
      commandsWithNotices: (event, session, store) => withNotices(store, session, commandsWithQueue(ctx, event, session, store)),
      receiveQueue: (event, session, store) => receiveQueue(ctx, event, session, store),
      limitAtEvent: (state, transcript, session, directory) => limits.atEvent(rt.limits, state, transcript, session, directory),
      loopAtEvent: (event, session, store, state) => {
        const [next, result] = measureLoop(ctx, event, session, store, state);
        if (pyTruthy(result["stop"])) remember(loopCostReport(ctx, event, session, result));
        return [next, { kontekst: pyStr(result["kontekst"] ?? ""), komunikat: pyStr(result["komunikat"] ?? ""), odmowa: pyStr(result["odmowa"] ?? "") }];
      },
      armObserver,
      processSupervisor: () => supervisorConfig.processSupervisor(modules.supervisor),
      supervisorAtTool: (event, session, store, agent) => ({ ...supervisor.atTool(modules.supervisor, event, session, store as unknown as MailboxStore, agent) }) as never,
      debuggerAtTool: (_event, session, store) => ({ ...debuggerModule.atTool(modules.debugger, session, store as unknown as MailboxStore) }),
      chatOnTool: (event, store, session) => onTool(event, store, session, rt.chat),
      agentNotifications: (session) => agentNotifications(ctx, session),
      teamAtEvent: (session, state) => teamAtEvent(ctx, session, state),
      refusalScopeAgent,
      emit: (data) => emit(ctx, data),
      isDeveloperSession: () => role.roleOf(role.sessionAccount()) === DEVELOPER,
      unlockedFlag: (sessionId) => unlockedFlag(passwords, sessionId),
      unlockModified: (sessionId) => {
        try {
          return statSync(unlockPath(passwords, sessionId)).mtimeMs / 1000;
        } catch {
          return null;
        }
      },
      subagentNumber: () => rt.env["DANACO_SUBAGENT_NUMBER"] ?? "",
      hierarchyText: () => subagentChannel.hierarchyText(channelDeps, role.sessionAccount()),
      judgeChannel: (prompt, first) => subagentChannel.judge(rt.env, prompt, first) as [string, PyDict | null],
      invalidChannelKind: subagentChannel.KIND_INVALID,
      attestationText: (kind, header) => subagentChannel.attestationText(channelDeps, kind, role.sessionAccount(), header as never),
    };
    return { rules: rulesDeps, ancestors: () => interruption.ancestors(processDeps), env: rt.env, ports: toolPorts, stateDirectory: rt.stateDirectory(), handle };
  };
  const handleDepsNow = (): HandleDeps => createHandleDeps(current());

  const prompt = createPromptPort(rt, modules, loops, holder, {
    handleSubagentPrompt: (event) => handleSubagentPrompt(handleDepsNow(), event),
    markerRole: (sessionId, event) => {
      try {
        return role.roleMarker(sessionId, event);
      } catch (failure) {
        rt.diagnostics(`znacznik roli niedostepny: ${String(failure)}`);
        return "";
      }
    },
    isPasswordMessage: (text) => isPasswordMessage(text),
    passwordNotification: (event, store, session) => void passwordNoticeSafely(handleDepsNow(), event, store as Store, session),
  });
  const deps = createEventDeps(rt, modules, prompt);

  const stop: StopPorts = {
    evidence: {
      EXECUTION_GUIDANCE: rt.messages.text("work_mode.evidence.execution_instruction"),
      PLAN_GUIDANCE: rt.messages.text("work_mode.evidence.plan_instruction", { file: "{file}" }),
      PLAN_GUIDANCE_AUTO: rt.messages.text("work_mode.evidence.auto_plan_instruction", { file: "{file}" }),
      configuration: () => evidence.configuration(rt.evidence),
      active: (container) => evidence.activeEvidence(container),
      pointsToCheck: (proof) => evidence.pointsToCheck(proof),
      loadPlanFile: (path) => evidence.loadPlanFile(rt.evidence, path),
      refreshExplanations: (proof) => evidence.refreshExplanations(rt.evidence, proof),
      checkPoints: (store, session, snapshot, points, cwd, guard) => evidence.checkPoints(rt.evidence, store.katalog, session, snapshot, points, cwd, guard),
      applyVerdicts: (proof, points, answer, config) => evidence.applyVerdicts(rt.evidence, proof, points, answer, config),
      everythingFinished: (proof) => evidence.everythingFinished(proof),
      table: (proof) => evidence.table(rt.evidence, proof),
      reasonRejections: (proof) => evidence.reasonRejections(rt.evidence, proof),
      waitsOnDanacoOfficial: (proof) => evidence.waitsOnDanacoOfficial(proof),
      processEvaluationPlan: (answer) => evidence.processEvaluationPlan(rt.evidence, answer),
      checkPreliminaryPlan: (points) => evidence.checkPreliminaryPlan(rt.evidence, points),
      evaluatePlan: (snapshot, points, config) => evidence.evaluatePlan(rt.evidence, snapshot, points, config),
      find: (container, number) => evidence.find(container, number),
      planDescription: (proof) => evidence.planDescription(rt.evidence, proof),
      accountCurrent: () => rt.account(),
    },
    verifier: {
      PROCESS_VARIABLE: `DANACO_${verifier.VERIFIER.group}_PROCESS`,
      processVerifier: () => verifier.processVerifier(rt.env),
      modeDetached: () => verifier.modeDetached(rt.env),
      verdictPath: (directory, session, id) => verifier.verdictPath(directory, session, id),
      loadVerdict: (path) => verifier.loadVerdict(path),
      removeVerdict: (path) => verifier.removeVerdict(path),
      writeVerdict: (path, payload) => verifier.writeVerdict(path, payload, rt.pid),
      resultsWithVerdict: (verdict) => verifier.resultsWithVerdict(verdict),
      attemptsNumber: (config) => verifier.attemptsNumber(config),
      newVerification: (points, attempt, scope, kind) => verifier.newVerification({ clock: rt.clock, pid: rt.pid }, points, attempt, scope, kind),
      deadThresholdSeconds: () => verifier.deadAfterSeconds(rt.env),
      expired: (verification, config) => verifier.expired(rt.clock, verification, config),
      setProcessFlag: () => void ((rt.env as Record<string, string | undefined>)[`DANACO_${verifier.VERIFIER.group}_PROCESS`] = "1"),
    },
    process: {
      verifierAlive: (store, session) => {
        const lock = loops.system.openLock(join(store.katalog, `weryfikator-${session}.blokada`));
        try {
          return !lock.tryLock();
        } finally {
          lock.close();
        }
      },
      arm: (event, session, store, name, blocked) => remember(armProcess(loops, name as DetachedKind, event, session, store, blocked)),
      handle: (event, client, name, loop) => {
        remember(handleProcess(loops, event, client, name as DetachedKind, (inner, innerClient, store, session, diagnostics) => loop(inner, innerClient, store as Store, session, diagnostics)));
        return 0;
      },
      resumeTurn: (client, text, session) => interruption.resumeTurn(client, text, session),
      pidClient: () => interruption.pidClient(processDeps),
    },
    decisions: {
      collect: (state, unread) => decisions.collectIssues(modules.decisions, state, unread),
      sync: (state, issues) => decisions.syncIssues(modules.decisions, state, issues),
      exportIssues: (state, session, issues, accountName, profile, project, sessionDirectory) =>
        void decisions.exportIssues(modules.decisions, state, session, issues, accountName, profile, project, sessionDirectory),
    },
    hardRules: (tool, input, cwd, shell) => hardRules({ ...createHandleDeps(current()) }, tool, input, cwd, shell) as [string, string] | null,
    isSubagent: subagentIsolated,
    processSupervisor: () => supervisorConfig.processSupervisor(modules.supervisor),
    sessionStateRequesting: parentState,
    commandsWithQueue: (event, session, store) => commandsWithQueue(current(), event, session, store),
    limitMeasurement: (event, session, store, state) => limitMeasurement(handleDepsNow(), event, session, store, state) as unknown as [PyDict, PyDict],
    loopAtEvent: (event, session, store, state, stopFlag) => {
      const [next, result] = measureLoop(current(), event, session, store, state, stopFlag);
      if (pyTruthy(result["stop"])) remember(loopCostReport(current(), event, session, result));
      return [next, result];
    },
    chatOnStop: (event, store, session) => onStop(event, store, session, rt.chat),
    chatSessionStart: (store, session, source) => sessionStart(store, session, source, rt.chat),
    armObserverSafely: armObserver,
    receiveQueue: (event, session, store) => receiveQueue(current(), event, session, store),
    extraText: (key, session) => control.extraText(key, session),
    headerQueue: () => rt.route("work_mode.event.queue_header"),
    withNotices: (store, session, pair) => withNotices(store, session, pair),
    notificationAboutPassword: (event, store, session) => passwordNoticeSafely(handleDepsNow(), event, store, session),
    forSubagents: (text) => rt.catalog.forSubagents(text),
    hierarchySafely: () => {
      try {
        return subagentChannel.hierarchyText(channelDeps, role.sessionAccount());
      } catch (failure) {
        rt.diagnostics(`blok hierarchii podagenta niedostepny: ${String(failure)}`);
        return "";
      }
    },
    markerRoleSafely: (session, event) => {
      try {
        return role.roleMarker(session, event);
      } catch (failure) {
        rt.diagnostics(`znacznik roli niedostepny: ${String(failure)}`);
        return "";
      }
    },
  };

  const hookRulesDeps: HookRulesDeps = {
    rules: rulesDeps,
    clock: rt.clock,
    pid: rt.pid,
    lock: rt.lock,
    scriptsDirectory: rt.scriptsDirectory,
    startedAt: rt.clock.now() / 1000,
    effectiveUid: typeof process.geteuid === "function" ? process.geteuid() : -1,
    userName: lookupUserName,
  };
  const rulesHook: RulesHookPort = {
    rulesFile: () => rulesFile(hookRulesDeps),
    maxSizeBytes: () => MAX_SIZE_B,
    afterHook: (event, output, hookOptions) => afterHook(hookRulesDeps, event, output, hookOptions),
    unlockedPassword: (event) => unlockedForGuard(passwords, pyTruthy(event["session_id"]) ? pyStr(event["session_id"]) : "", rt.account()),
  };

  const io = options.io ?? processIo();
  const watch: WatchDeps = {
    agents: options.watchAgents ?? (() => null),
    isSubagent: subagentIsolated,
    pidClient: () => interruption.pidClient(processDeps),
    lock: rt.lock,
    diagnostics: rt.diagnostics,
    io,
    route: (key) => rt.route(key),
  };
  const mainPorts: MainPorts = {
    handlers: {
      prompt: (ctx, event) => handleCommands(ctx, event),
      narzedzie: (ctx, event) => handleTool(createHandleDeps(ctx), event),
      obserwuj: (_ctx, event, client) => handleObserver(loops, event, client),
    },
    instantCli: () => {
      throw new Error("Tryb command nie jest podłączony do obsługi zdarzeń.");
    },
    armWhenSupervisionEnabled: (event) => armWhenSupervisionEnabled(loops, event),
    beforeEvent: (event, mode) => beforeEvent(current(), event, mode),
    costReportWritten: () => holder.costReportWritten,
    writeCostReport: async (event, session, reason) => void (await writeCostReport(current(), event, session, reason)),
    resumeEnabled: (state) => resume.enabled(state),
    resumeRefresh: (state, session, cwd) => void resume.refresh(state, session, cwd, null, modules.resume),
  };

  const context: MainContext = { deps, addition: { kontekst: "", komunikat: "" }, output: [], stop, rules: rulesHook, main: mainPorts, watch };
  holder.current = context;
  return {
    context,
    runtime: rt,
    run: async (argv) => {
      const code = await main(context, argv);
      await Promise.all(holder.pending.splice(0));
      return code;
    },
  };
}

export { createEventHandler, processIo };
export type { EventHandler, EventHandlerOptions };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
