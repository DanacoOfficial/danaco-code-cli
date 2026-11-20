// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-wiring-prompt.
//
// Odpowiedzialność: moduł spina zależności obsługi wiadomości — ustawienia procesów w tle, wykonawców
// poleceń widoków oraz port widoków łączący raporty, rozliczenia, sesje i dziennik z ich
// implementacjami, a także obsługuje przejęcie sesji programem zewnętrznym.
//
// Zależności: biblioteki standardowe node:fs i node:path, moduł config oraz moduły work-mode
// wiązane z portami obsługi zdarzeń.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import { bindBilling } from "./account-billing-bind.ts";
import { render } from "./account-billing.ts";
import { run as runExecutor } from "./command-exec.ts";
import type { ExecDeps, RunResult } from "./command-exec.ts";
import { cli as instantCli } from "./instant-commands.ts";
import { lastsTool, interruptedTurn, messages as transcriptMessages } from "./command-queue.ts";
import * as decisions from "./decisions.ts";
import { agentsDirectoryBackground, backgroundAgentsView, execContext } from "./event-flow.ts";
import { armObserverSafely, armProcess, armSupervisorSafely, armDebuggerSafely } from "./event-loops.ts";
import type { DetachedKind, LoopDeps } from "./event-loops.ts";
import { realLoopSystem, spawnDetachedLauncher } from "./event-loops-system.ts";
import { resolveLoopSettings } from "./event-loops-settings.ts";
import { initializeQueue } from "./event-queue.ts";
import type { EventContext, EventDeps, EventPorts, PromptPort } from "./event-ports.ts";
import { createModuleDeps, createModulePorts } from "./event-wiring-modules.ts";
import type { ModuleDeps } from "./event-wiring-modules.ts";
import type { WiringRuntime } from "./event-wiring-runtime.ts";
import * as autopilot from "./autopilot.ts";
import * as goal from "./goal.ts";
import * as interruption from "./interruption.ts";
import * as loopGuard from "./loop-guard.ts";
import { addNotice } from "./instant-commands.ts";
import { HOOK_LABEL } from "./event-prompt.ts";
import * as debuggerModule from "./debugger.ts";
import * as reports from "./reports.ts";
import * as resume from "./resume.ts";
import * as supervisor from "./supervisor.ts";
import * as supervisorConfig from "./supervisor-config.ts";
import * as verifier from "./verifier.ts";
import { decodeLossy, runProcess } from "./python-process.ts";
import { pyStr, pyTruthy, pyFloat } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { LOG_LIMIT, logTail } from "./state.ts";
import type { Store } from "./state.ts";
import * as adhoc from "./adhoc-verify.ts";
import type { MailboxStore } from "./supervisor-mailbox.ts";
import { pythonStrip } from "../python-format.ts";
import { hostPath } from "../guards/host-slots.ts";

/** Katalogi zewnętrzne wykonawców poleceń i program przejęcia sesji. */
const EXTERNAL = defineGroup("WIRING_EXTERNAL", {
  REGISTRY_DIRECTORY: { kind: "optional" },
  TAKEOVER_COMMAND: { kind: "string", fallback: "danaco-session-takeover" },
});

/** Limit odpowiedzi programu przejęcia sesji. */
const TAKEOVER_LIMIT = 14000;

/** Czas oczekiwania na program przejęcia sesji, w sekundach. */
const TAKEOVER_TIMEOUT_S = 25;

/** Zapas czasu w sekundach odejmowany od limitu hooka, aby widok weryfikacji doraźnej zdążył oddać wynik. */
const ADHOC_MARGIN_S = 4;

/** Wspólna pamięć obsługi jednego zdarzenia: aktualny kontekst wyjścia i zadania do dokończenia przed końcem procesu. */
interface WiringHolder {
  current: EventContext | null;
  readonly pending: Promise<unknown>[];
  costReportWritten: boolean;
}

/** Opcje uruchamiania procesów odłączonych i rozpoznawania wiadomości innych sesji. */
interface LoopOptions {
  /** Polecenie, które uruchamia obsługę zdarzeń w trybie odpowiadającym rodzajowi procesu w tle. */
  readonly launcherCommand?: (kind: DetachedKind) => readonly string[];
}

/** Program z pola PATH albo ścieżka bezwzględna istniejącego pliku; brak daje `null`. */
function findProgram(name: string, path: string | undefined): string | null {
  if (isAbsolute(name)) return existsSync(name) ? name : null;
  for (const directory of (path ?? "").split(delimiter)) {
    if (!directory) continue;
    const candidate = join(directory, name);
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

/** Wykonuje program z limitem czasu i zwraca kod oraz wyjścia jako tekst. */
function runProgram(argv: readonly string[], timeoutSeconds: number): RunResult {
  const result = runProcess(argv, { timeoutSeconds });
  return { returncode: result.returncode, stdout: decodeLossy(result.stdoutBytes), stderr: decodeLossy(result.stderrBytes) };
}

/** Zależności wykonawców poleceń widoków. */
function createExecDeps(rt: WiringRuntime): ExecDeps {
  return {
    official: rt.official,
    env: rt.env,
    clock: rt.clock,
    run: runProgram,
    which: (program) => findProgram(program, rt.env["PATH"]),
    workingDirectory: () => process.cwd(),
    registryDirectory: readGroup(EXTERNAL, rt.env).REGISTRY_DIRECTORY || hostPath("nexus", "danaco-programs/catalog/registry", rt.env),
    costRatesFile: join(rt.codeDirectory, "cost-rates.json"),
    logTail: (store, session, count) => logTail(store as Store, session, rt.messages, count),
    logLimit: LOG_LIMIT,
    loadSession: (store, session) => (store as Store).load(session),
  };
}

/** Zależności procesów w tle: obserwator, nadzorca, debuger i weryfikacja doraźna. */
function createLoopDeps(rt: WiringRuntime, modules: ModuleDeps, options: LoopOptions): LoopDeps {
  const processDeps = { env: rt.env, pid: rt.pid, clock: rt.clock };
  return {
    pid: rt.pid,
    settings: resolveLoopSettings(rt.env),
    system: realLoopSystem(rt.clock),
    processes: {
      pidClient: () => interruption.pidClient(processDeps),
      interruptTurn: (client) => interruption.interruptTurn(processDeps, client),
      resumeTurn: (client, text, session) => interruption.resumeTurn(client, text, session),
      rowCommands: (pid) => interruption.rowCommands(pid),
    },
    transcripts: {
      messages: (path) => transcriptMessages(path),
      lastsTool: (path) => lastsTool(path),
      interruptedTurn: (path) => interruptedTurn(path),
    },
    launcher: spawnDetachedLauncher(options.launcherCommand ?? ((kind) => {
      throw new Error(`Brak polecenia uruchamiającego proces ${kind}: podaj opcję launcherCommand.`);
    })),
    catalog: rt.catalog,
    diagnostics: rt.diagnostics,
    openStore: () => rt.openStore(),
    resumeText: () => rt.route("work_mode.event.resume_after_interrupt", { label: HOOK_LABEL }),
    supervisorProcess: () => supervisorConfig.processSupervisor(modules.supervisor),
    supervisorLoop: (event, client, store, session, diagnostics) => supervisor.loop(modules.supervisor, event, client, store as never, session, diagnostics),
    debuggerLoop: (event, client, store, session, diagnostics) => debuggerModule.loop(modules.debugger, event, client, store as never, session, diagnostics),
  };
}

/** Program przejęcia sesji: brak programu albo błąd uruchomienia daje komunikat, a wynik jest skracany. */
function takeover(rt: WiringRuntime, args: readonly string[]): string {
  const settings = readGroup(EXTERNAL, rt.env);
  const program = settings.TAKEOVER_COMMAND;
  const found = findProgram(program, rt.env["PATH"]);
  if (found === null) return rt.route("work_mode.event.takeover_missing", { tool: program });
  let result: RunResult;
  try {
    result = runProgram([found, ...args], TAKEOVER_TIMEOUT_S);
  } catch (failure) {
    return rt.route("work_mode.event.takeover_error", { tool: program, error: String(failure) });
  }
  const text = pythonStrip(result.stdout + (pythonStrip(result.stderr) ? "\n" + result.stderr : ""));
  return Array.from(text).slice(0, TAKEOVER_LIMIT).join("") || rt.route("work_mode.event.takeover_empty");
}

/** Dodatkowe wiersze widoku stanu: autopilot, cel, wznowienie, wykrywacz pętli i ostatnia weryfikacja doraźna. */
function stateRows(rt: WiringRuntime, state: PyDict, session: string): string {
  const autopilotDeps = { messages: rt.messages, env: rt.env, codeDirectory: rt.codeDirectory, clock: rt.clock };
  const rows: string[] = [autopilot.stateRow(autopilotDeps, state)];
  const target = goal.readGoal(rt.goal, session);
  rows.push(target ? rt.route("work_mode.event.status_goal", { goal: Array.from(target.split(/\s+/u).filter(Boolean).join(" ")).slice(0, 120).join("") }) : rt.route("work_mode.event.status_goal_unset"));
  rows.push(rt.route(resume.enabled(state) ? "work_mode.event.status_resume_on" : "work_mode.event.status_resume_off"));
  const loop = (pyTruthy(state["loop"]) ? state["loop"] : {}) as PyDict;
  const stopped = loop["stopped"];
  if (pyTruthy(stopped)) {
    const signal = (stopped as PyDict)["signal"];
    rows.push(rt.route("work_mode.event.status_loop_alert", { case: loopGuard.ID_ISSUES, signal: (pyTruthy(signal) ? pyStr(signal) : "?").toUpperCase() }));
  } else {
    rows.push(rt.route("work_mode.event.status_loop_active", { calls: pyStr(pyTruthy(loop["calls"]) ? loop["calls"] : 0) }));
  }
  const verification = (pyTruthy(state["verification"]) ? state["verification"] : {}) as PyDict;
  const last = verification["last"];
  if (pyTruthy(last)) {
    const item = last as PyDict;
    const reasonSource = pyTruthy(item["reason"]) ? item["reason"] : pyTruthy(item["error"]) ? item["error"] : "";
    rows.push(rt.route("work_mode.event.status_adhoc", {
      verdict: pyTruthy(item["verdict"]) ? pyStr(item["verdict"]) : rt.route("work_mode.event.status_adhoc_error"),
      reason: Array.from(pyStr(reasonSource)).slice(0, 100).join(""),
    }));
  }
  return rows.join("\n");
}

/** Widok oczekujących decyzji: sprawy z datą, od której czekają. */
function decisionsView(modules: ModuleDeps, state: PyDict, unread: number): string {
  const issues = decisions.collectIssues(modules.decisions, state, unread);
  const seen = decisions.issuesState(state)["seen"] as PyDict;
  for (const issue of issues) {
    const entry = seen[pyStr(issue["id"])];
    const created = pyTruthy(entry) && pyTruthy((entry as PyDict)["created_at"]) ? (entry as PyDict)["created_at"] : "teraz";
    issue["created_at"] = created as PyValue;
  }
  return decisions.textView(modules.decisions, issues);
}

/** Port widoków i skutków ubocznych obsługi UserPromptSubmit. */
function createPromptPort(
  rt: WiringRuntime,
  modules: ModuleDeps,
  loops: LoopDeps,
  holder: WiringHolder,
  handlers: { handleSubagentPrompt(event: PyDict): number; markerRole(sessionId: string, event: PyDict): string; isPasswordMessage(prompt: string): boolean; passwordNotification(event: PyDict, store: unknown, session: string): void },
): PromptPort {
  const billing = bindBilling({ messages: rt.messages, env: rt.env, clock: rt.clock, pid: rt.pid, cost: rt.cost, goal: rt.goal, accountsSnapshot: rt.reports.accountsSnapshot, currentAccount: rt.account });
  const execDeps = createExecDeps(rt);
  const current = (): EventContext => {
    if (holder.current === null) throw new Error("Brak kontekstu obsługi zdarzenia.");
    return holder.current;
  };
  const remember = (promise: Promise<unknown>): void => void holder.pending.push(promise);
  const arm = (action: (event: PyDict, session: string, store: Store) => Promise<void>) => (event: PyDict, session: string, store: unknown): void => remember(action(event, session, store as Store));
  return {
    report: (state, sessionId, argument, transcript, cwd, store, unread, agentsDirectory) =>
      reports.reportView(rt.reports, state, sessionId, argument, transcript, cwd, store as Store, decisions.collectIssues(modules.decisions, state, unread).length, agentsDirectory),
    costText: (transcript, agentsDirectory) => reports.costText(rt.reports, transcript, agentsDirectory),
    accountsView: () => reports.accountsView(rt.reports),
    billing: (command, sessionId, transcript, agentsDirectory) => render(command, sessionId, transcript, agentsDirectory, undefined, billing),
    sessionsHash: (argument) => reports.sessionsHash(rt.reports, takeover(rt, ["--all"]), argument),
    adhocView: async (event, session, store, task) => {
      if (task === undefined || !pyTruthy(task)) return rt.route("work_mode.event.adhoc_not_started");
      try {
        await armProcess(loops, "dorazna", event, session, store as Store, verifier.processVerifier(rt.env));
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code === undefined) throw failure;
        return rt.route("work_mode.event.adhoc_not_started_error", { error: (failure as Error).name });
      }
      const configured = rt.env["DANACO_ADHOC_WAIT_S"];
      let limit: number;
      try {
        limit = configured ? Number(configured) : supervisorConfig.hookLimitPromptSeconds(modules.supervisor) - ADHOC_MARGIN_S;
        if (Number.isNaN(limit)) limit = 0;
      } catch {
        limit = 0;
      }
      const adhocDeps = { messages: rt.messages, ports: adhoc.bindAdhocPorts(rt.evidence, rt.goal), clock: rt.clock, pid: rt.pid };
      const typedStore = store as Store;
      if (adhoc.wait(adhocDeps, typedStore.katalog, session, pyStr(task["id"]), limit)) {
        let text = "";
        typedStore.lock(() => {
          const state = typedStore.load(session);
          text = adhoc.receive(adhocDeps, state, typedStore.katalog, session);
          if (text) typedStore.save(state, { zdarzenie: "weryfikacja-dorazna", powod: Array.from(text).slice(0, 200).join("") });
        });
        if (text) return text;
      }
      const criterion = Array.from(pyTruthy(task["criterion"]) ? pyStr(task["criterion"]) : "").slice(0, 120).join("");
      return rt.route("work_mode.event.adhoc_pending", { criterion: criterion || rt.route("work_mode.event.adhoc_default_criterion") });
    },
    sessionInfo: (sessionId, cwd) => takeover(rt, ["--info", sessionId, "--cwd", cwd]),
    sessionsAll: () => takeover(rt, ["--all"]),
    decisions: (state, unread) => decisionsView(modules, state, unread),
    agentsView: (session, action, argument) => backgroundAgentsView(current(), session, action, argument),
    execute: (id, argument, event, session, store, state, command) => runExecutor(id, argument, execContext(current(), event, session, store as Store, state, command), execDeps),
    journal: (store, session) => logTail(store as Store, session, rt.messages),
    stateRows: (state, session) => stateRows(rt, state, session),
    writeCostReport: async (event, session, reason) => {
      const sessionId = pyTruthy(event["session_id"]) ? pyStr(event["session_id"]) : session;
      const transcript = pyTruthy(event["transcript_path"]) ? pyStr(event["transcript_path"]) : "";
      const path = await reports.writeCostReport(rt.reports, sessionId, transcript, agentsDirectoryBackground(current(), session), reason);
      holder.costReportWritten = Boolean(path);
      return path;
    },
    initQueue: (event, session, store) => initializeQueue(current(), event, session, store as Store),
    armObserver: arm((event, session, store) => armObserverSafely(loops, event, session, store)),
    agentsDirectory: (session) => agentsDirectoryBackground(current(), session),
    handleSubagentPrompt: (event) => handlers.handleSubagentPrompt(event),
    markerRole: (sessionId, event) => handlers.markerRole(sessionId, event),
    isPasswordMessage: (prompt) => handlers.isPasswordMessage(prompt),
    passwordNotification: (event, store, session) => handlers.passwordNotification(event, store, session),
    armSupervisor: arm((event, session, store) => armSupervisorSafely(loops, event, session, store)),
    armDebugger: arm((event, session, store) => armDebuggerSafely(loops, event, session, store)),
    addNotice: (store, session, text) => addNotice(store as Store, session, text),
  };
}

/** Wspólne zależności obsługi zdarzeń złożone z modułów i portu widoków. */
function createEventDeps(rt: WiringRuntime, modules: ModuleDeps, prompt: PromptPort): EventDeps {
  const modulePorts: Omit<EventPorts, "prompt"> = createModulePorts(rt, modules);
  return {
    env: rt.env,
    clock: rt.clock,
    pid: rt.pid,
    messages: rt.messages,
    notice: rt.notice,
    official: rt.official,
    stateDeps: rt.stateDeps,
    catalog: rt.catalog,
    chat: rt.chat,
    exec: createExecDeps(rt),
    ports: { ...modulePorts, prompt },
    openStore: (directory) => rt.openStore(directory),
    stateDirectory: rt.stateDirectory,
    diagnostics: rt.diagnostics,
  };
}

export { EXTERNAL, createExecDeps, createLoopDeps, createPromptPort, createEventDeps, findProgram, takeover, instantCli, createModuleDeps };
export type { WiringHolder, LoopOptions, MailboxStore };
export { pyFloat };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
