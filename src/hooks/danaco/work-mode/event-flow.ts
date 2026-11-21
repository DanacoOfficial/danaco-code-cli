// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-flow.
//
// Odpowiedzialność: moduł obsługuje zdarzenie przesłania wiadomości oraz kroki wspólne dla zdarzeń
// agenta głównego — widoki agentów w tle, kontekst wykonawców poleceń, eskalację nadzorcy przed
// zdarzeniem oraz pomiar wykrywacza pętli.
//
// Zależności: moduł python-format oraz moduły work-mode instant-commands, command-exec, commands,
// event-modes, event-prompt, event-queue, event-ports, notice oraz moduły pomocnicze wartości.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonStrip } from "../python-format.ts";
import { takeNotices } from "./instant-commands.ts";
import type { ExecContext } from "./command-exec.ts";
import type { Action } from "./commands.ts";
import { MODEL_FREE_REMOVALS } from "./commands.ts";
import { route, sameRemovals } from "./event-modes.ts";
import { emit, handleCommandsModes } from "./event-prompt.ts";
import type { PromptStore } from "./event-prompt.ts";
import { handleDebuggerQuestion, handleSupervisorQuestion, supervisionAfterCommand } from "./event-queue.ts";
import type { EventContext } from "./event-ports.ts";
import { modelNotice, tagged } from "./notice.ts";
import { pythonIntFromDigits, pythonIsDigit } from "./python-digits.ts";
import { isOsError } from "./python-io.ts";
import { dictOrEmpty, dictStrict, subscript } from "./python-string-ops.ts";
import { pyFloat, pyStr, pyTruthy, pythonDumps } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { safeSession } from "./state.ts";

const SUBAGENT_WAIT_S = 11;
const HOOK_LABEL = "danaco-work";
const STOP_LINE = new RegExp(`(?:^|(?<=\\n))[${PYTHON_SPACE_CLASS}]*(?:[${PYTHON_WORD_CLASS}.\\-]+:)?/STOP(?![${PYTHON_WORD_CLASS}])`, "iu");

/**
 * Odczytuje wartość pola zdarzenia jako tekst.
 *
 * @param event Słownik danych zdarzenia.
 * @param name Nazwa odczytywanego pola.
 * @returns Reprezentacja tekstowa wartości pola albo łańcuch pusty, gdy pole jest fałszywe.
 */
function text(event: PyDict, name: string): string {
  return pyTruthy(event[name]) ? pyStr(event[name]) : "";
}

/** Proces podagenta uruchomionego narzędziem agentów w tle podlega zasadom podagenta. */
function isSubagent(ctx: EventContext): boolean {
  return ctx.deps.env["DANACO_SUBAGENT"] === "1";
}

/** Katalog agentów w tle sesji; brak modułu albo błąd daje pusty napis, żeby raport się nie zatrzymał. */
function agentsDirectoryBackground(ctx: EventContext, session: string): string {
  const module = ctx.deps.ports.backgroundAgents();
  try {
    return module ? module.sessionDir(session) : "";
  } catch {
    return "";
  }
}

/** Zapisuje `raport-koszt.md`; błąd zapisu nie przerywa hooka. */
async function writeCostReport(ctx: EventContext, event: PyDict, session: string, reason: string): Promise<string> {
  try {
    return await ctx.deps.ports.prompt.writeCostReport(event, session, reason);
  } catch (failure) {
    ctx.deps.diagnostics("raport kosztu: wyjatek\n" + (failure as Error).stack);
    return "";
  }
}

/** Funkcja obsługuje polecenia `/team-agents-list`, `/team-agents-preview <nr>` i `/team-agents-write <nr> <treść>` i zwraca tekst dla Danaco Official bez kończenia tury. */
async function backgroundAgentsView(ctx: EventContext, session: string, action: string, argument: string): Promise<string> {
  const agents = ctx.deps.ports.backgroundAgents();
  if (agents === null) return route(ctx, "work_mode.event.agents_unavailable");
  const parts = ((): string[] => {
    const stripped = pythonStrip(argument || "");
    if (!stripped) return [];
    const match = /^(\S+)\s+([\s\S]*)$/u.exec(stripped);
    return match ? [match[1] as string, match[2] as string] : [stripped];
  })();
  if (action.startsWith("zespol-")) return ctx.deps.ports.team.view(session, action, argument);
  try {
    if (action === "lista") return agents.listText(session);
    const first = parts.length > 0 ? (parts[0] as string).replace(/^#+/u, "") : "";
    if (parts.length === 0 || !pythonIsDigit(first)) return route(ctx, action === "napisz" ? "work_mode.event.agents_usage_message" : "work_mode.event.agents_usage_view");
    const number = Number(pythonIntFromDigits(first));
    if (action === "podglad") return agents.previewText(session, number);
    if (parts.length < 2 || !pythonStrip(parts[1] as string)) return route(ctx, "work_mode.event.agents_usage_message");
    const data = agents.message(session, number, parts[1] as string, "Danaco Official");
    const resumed = pyTruthy(data["_wznowiony"]);
    delete data["_wznowiony"];
    const header = route(ctx, resumed ? "work_mode.event.agents_message_resumed" : "work_mode.event.agents_message_pending", { number });
    const result = agents.result(session, number, SUBAGENT_WAIT_S);
    if (agents.finalStates.includes(result["stan"] as string) && !agents.hasPendingMessage(session, number)) {
      const reply = agents.withoutSignature(pyTruthy(result["wynik"]) ? pyStr(result["wynik"]) : pyTruthy(result["blad"]) ? pyStr(result["blad"]) : route(ctx, "work_mode.event.agents_reply_empty"));
      return route(ctx, "work_mode.event.agents_reply", { header, number, reply });
    }
    return route(ctx, "work_mode.event.agents_still_working", { header, number });
  } catch (failure) {
    if (!agents.isAgentError(failure)) throw failure;
    return (failure as Error).message;
  }
}

/** Wiersze zespołu ról dla koordynatora; błąd odświeżenia nie zatrzymuje narzędzia. */
function teamAtEvent(ctx: EventContext, session: string, state: PyDict): string {
  if (isSubagent(ctx) || !pyTruthy(dictOrEmpty(state["team"])["active"])) return "";
  try {
    return ctx.deps.ports.team.refresh(session, ctx.deps.env["DANACO_PROFILE"] ?? "").join("\n");
  } catch (failure) {
    ctx.deps.diagnostics(`zespol: odswiezenie niedostepne: ${(failure as Error).message}`);
    return "";
  }
}

/** Wiadomość o podagentach, którzy zakończyli turę od ostatniego powiadomienia; pusta, gdy nic nie czeka. */
function agentNotifications(ctx: EventContext, session: string): string {
  if (isSubagent(ctx)) return "";
  const agents = ctx.deps.ports.backgroundAgents();
  if (agents === null) return "";
  try {
    return agents.notifications(session);
  } catch (failure) {
    ctx.deps.diagnostics(`agenci w tle: powiadomienia niedostepne: ${(failure as Error).message}`);
    return "";
  }
}

/** Wiadomość `/STOP`: nie jest poleceniem katalogu, nie zmienia stanu, a kontekst informuje model o przerwaniu. */
function stopContext(ctx: EventContext, event: PyDict): number | null {
  if (!STOP_LINE.test(text(event, "prompt"))) return null;
  emit(ctx, { hookSpecificOutput: { hookEventName: text(event, "hook_event_name") || "UserPromptSubmit", additionalContext: modelNotice(ctx.deps.messages, "work_mode.notice.stop_interrupt", "GUARD") } });
  return 0;
}

/** Funkcja dotyczy: kontekst wykonawców poleceń widoków grup SESSION, TRACKER, GATE i RESOURCES. */
function execContext(ctx: EventContext, event: PyDict, session: string, store: PromptStore, state: PyDict, command: string): ExecContext {
  const ports = ctx.deps.ports;
  const sessionId = text(event, "session_id") || session;
  const transcript = text(event, "transcript_path");
  const catalogCommands = ctx.deps.catalog.directory["commands"];
  return {
    command: ctx.deps.catalog.label(command),
    state,
    magazyn: store,
    session,
    cwd: text(event, "cwd"),
    catalog: Array.isArray(catalogCommands) ? (catalogCommands as PyDict[]) : [],
    agentsModule: () => ports.backgroundAgents(),
    gateView: (alias) => ports.prompt.billing(alias, sessionId, transcript, agentsDirectoryBackground(ctx, session)),
    costText: () => ports.prompt.costText(transcript, agentsDirectoryBackground(ctx, session)),
    agentMessage: (number, content) => backgroundAgentsView(ctx, session, "napisz", `${number} ${content}`),
  };
}

/** Funkcja dotyczy: wspólny krok agenta głównego przed zdarzeniem: eskalacja nadzorcy, wynik weryfikacji doraźnej i raport okresowy autopilota. */
async function beforeEvent(ctx: EventContext, event: PyDict, mode: string): Promise<{ komunikat: string; praca_przed: boolean | null }> {
  const ports = ctx.deps.ports;
  const result: { komunikat: string; praca_przed: boolean | null } = { komunikat: "", praca_przed: null };
  const session = safeSession(event["session_id"]);
  const store = ctx.deps.openStore();
  let state = store.load(session);
  result.praca_przed = pyTruthy(dictStrict(subscript(state, "praca"))["wlaczona"]);
  const adhoc = dictOrEmpty(dictOrEmpty(state["verification"])["adhoc"]);
  const needed = pyTruthy(dictStrict(subscript(state, "nadzor"))["wlaczony"]) || adhoc["status"] === "trwa" || ports.autopilot.periodicReportDue(state);
  if (!needed) return result;
  const messages: string[] = [];
  const reports: [string, string][] = [];
  store.lock(() => {
    state = store.load(session);
    const before = pythonDumps(state, true);
    if (pyTruthy(dictStrict(subscript(state, "nadzor"))["wlaczony"]) || dictOrEmpty(state["supervisor_escalation"])["status"] === "pending") {
      const taken = ports.supervisorDefault.takeOver(store, session, state);
      if (taken) messages.push(taken);
    }
    const received = ports.adhoc.receive(state, store, session);
    if (received) messages.push(received);
    if (mode === "narzedzie" && ports.autopilot.periodicReportDue(state)) {
      dictStrict(state["autopilot"])["last_report"] = pyFloat(ctx.deps.clock.now() / 1000);
      reports.push([text(event, "session_id") || session, ""]);
    }
    if (pythonDumps(state, true) !== before) {
      store.save(state, messages.length > 0 && (messages[0] as string).includes("WYMAGA DECYZJI") ? { zdarzenie: "eskalacja-nadzoru", powod: Array.from(messages[0] as string).slice(0, 300).join("") } : null);
    }
  });
  for (const [sessionId] of reports) {
    const report = await ports.prompt.report(state, sessionId, "", text(event, "transcript_path"), text(event, "cwd"), store, 0, "");
    ports.autopilot.writeReportPeriodic(ports.goal.sessionDir(sessionId), report);
  }
  result.komunikat = messages.join("\n\n");
  return result;
}

/** Funkcja dotyczy: pomiar wykrywacza pętli bez zapisu raportu kosztu: stan po pomiarze i wynik z kontekstem, komunikatem, odmową i stopem. */
function measureLoop(ctx: EventContext, event: PyDict, session: string, store: PromptStore, stateIn: PyDict, stop = false): [PyDict, PyDict] {
  const ports = ctx.deps.ports;
  const none: PyDict = { kontekst: "", komunikat: "", odmowa: "", stop: "" };
  let state = stateIn;
  if (!ports.loopGuard.active(state)) return [state, none];
  let result: PyDict = {};
  try {
    store.lock(() => {
      state = store.load(session);
      const transcript = text(event, "transcript_path");
      const sessionId = text(event, "session_id") || session;
      result = stop ? ports.loopGuard.atStage(state, transcript, sessionId) : ports.loopGuard.atTool(state, text(event, "tool_name"), event["tool_input"], transcript, sessionId);
      if (pyTruthy(result["zmiana"])) {
        store.save(state, pyTruthy(result["stop"]) ? { zdarzenie: "petla-stop", powod: Array.from(pyStr(result["komunikat"])).slice(0, 300).join("") } : null);
      }
    });
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    ctx.deps.diagnostics(`wykrywacz petli: stan niedostepny: ${(failure as Error).message}`);
    return [state, none];
  }
  return [state, result];
}

/** Funkcja dotyczy: powód raportu kosztu przy zatrzymaniu pętli i dopisek ze ścieżką raportu do komunikatu. */
async function loopCostReport(ctx: EventContext, event: PyDict, session: string, result: PyDict): Promise<void> {
  const path = await writeCostReport(ctx, event, session, route(ctx, "work_mode.event.cost_reason_loop", { signal: pyStr(result["stop"]).toUpperCase() }));
  if (path) result["komunikat"] = pyStr(result["komunikat"]) + route(ctx, "work_mode.event.cost_report_suffix", { path });
}

/** Funkcja dotyczy: wykrywacz pętli na narzędziu albo Stop agenta głównego: stan po pomiarze i wynik z kontekstem, komunikatem, odmową i stopem. */
async function loopAtEvent(ctx: EventContext, event: PyDict, session: string, store: PromptStore, stateIn: PyDict, stop = false): Promise<[PyDict, PyDict]> {
  const [state, result] = measureLoop(ctx, event, session, store, stateIn, stop);
  if (pyTruthy(result["stop"])) await loopCostReport(ctx, event, session, result);
  return [state, result];
}

/** UserPromptSubmit: polecenia Danaco Official; nadzorca i debuger dokładają uwagi albo odpowiadają na pytanie. */
async function handleCommands(ctx: EventContext, event: PyDict): Promise<number> {
  const deps = ctx.deps;
  const ports = deps.ports;
  if (pyTruthy(event["agent_id"]) || ports.supervisor.processSupervisor()) return 0;
  if (isSubagent(ctx)) return ports.prompt.handleSubagentPrompt(event);
  const session = safeSession(event["session_id"]);
  const store = deps.openStore();
  const stopped = stopContext(ctx, event);
  if (stopped !== null) return stopped;
  const state = store.load(session);
  const prompt = text(event, "prompt");
  const { pairs, rest } = deps.catalog.recognize(prompt);
  const kindOf = (name: string): Action => deps.catalog.commands.get(name) as Action;
  const eventName = text(event, "hook_event_name") || "UserPromptSubmit";
  if (pairs.length > 0 && !rest && pairs.every(([name]) => kindOf(name)[0] === "agenci-tlo")) {
    const parts: string[] = [];
    for (const [name, argument] of pairs) parts.push(await backgroundAgentsView(ctx, session, kindOf(name)[1] as string, argument));
    const commands = pairs.map(([name]) => deps.catalog.label(name)).join(", ");
    emit(ctx, {
      systemMessage: route(ctx, "work_mode.event.agents_view_official", { label: HOOK_LABEL, commands, text: parts.join("\n\n") }),
      hookSpecificOutput: { hookEventName: eventName, additionalContext: route(ctx, "work_mode.event.agents_view_model", { label: HOOK_LABEL, commands }) },
    });
    return 0;
  }
  if (pairs.length > 0 && !rest && pairs.every(([name]) => kindOf(name)[0] === "nadzor-pytanie")) return handleSupervisorQuestion(ctx, event, session, store, state, pairs.map(([, argument]) => argument));
  if (pairs.length > 0 && !rest && pairs.every(([name]) => kindOf(name)[0] === "debug-pytanie")) return handleDebuggerQuestion(ctx, event, session, store, state, pairs.map(([, argument]) => argument));
  const quiet = sameRemovals(ctx, pairs, rest, MODEL_FREE_REMOVALS);
  if (!quiet) ctx.addition.kontekst = ports.prompt.markerRole(text(event, "session_id"), event);
  const beforeStart = dictStrict(subscript(state, "nadzor"))["od"];
  const beforeDebugStart = dictStrict(subscript(state, "debug"))["od"];
  if (pairs.length === 0) {
    try {
      if (pyTruthy(dictStrict(subscript(state, "nadzor"))["wlaczony"])) Object.assign(ctx.addition, ports.supervisor.atPrompt(event, session, store));
      const fromDebugger = ports.debugger.atTool(event, session, store);
      for (const field of ["kontekst", "komunikat"] as const) ctx.addition[field] = [ctx.addition[field], pyStr(fromDebugger[field] ?? "")].filter(Boolean).join("\n\n");
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      deps.diagnostics(`nadzorca/debuger: skrzynka niedostepna: ${(failure as Error).message}`);
    }
    const fromAgents = agentNotifications(ctx, session);
    if (fromAgents) {
      ctx.addition.kontekst = [ctx.addition.kontekst, tagged("SESSION", fromAgents)].filter(Boolean).join("\n\n");
      ctx.addition.komunikat = [ctx.addition.komunikat, tagged("SESSION", fromAgents)].filter(Boolean).join("\n\n");
    }
  }
  let fromRelay = "";
  try {
    fromRelay = pyTruthy(event["danaco_relay"]) || quiet ? "" : takeNotices(store, session);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
  if (fromRelay) ctx.addition.kontekst = [fromRelay, ctx.addition.kontekst].filter(Boolean).join("\n\n");
  const code = await handleCommandsModes(ctx, event, session, store);
  const kinds = ["nadzor", "nadzor-pytanie", "debug", "debug-pytanie"];
  if (pairs.some(([name]) => kinds.includes(kindOf(name)[0] as string))) {
    try {
      supervisionAfterCommand(ctx, event, session, store, beforeStart as PyValue, beforeDebugStart as PyValue);
      for (const question of pairs.filter(([name, argument]) => kindOf(name)[0] === "nadzor-pytanie" && argument).map(([, argument]) => argument)) {
        if (pyTruthy(dictStrict(subscript(store.load(session), "nadzor"))["wlaczony"])) ports.supervisor.askQuestion(store, session, question);
      }
      for (const question of pairs.filter(([name, argument]) => kindOf(name)[0] === "debug-pytanie" && argument).map(([, argument]) => argument)) {
        if (pyTruthy(dictStrict(subscript(store.load(session), "debug"))["wlaczony"])) ports.supervisor.askQuestion(store, ports.debugger.key(session), question);
      }
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      deps.diagnostics(`nadzorca/debuger: polecenie nie zastosowane: ${(failure as Error).message}`);
    }
  }
  if (ctx.addition.kontekst || ctx.addition.komunikat) emit(ctx, {});
  return code;
}

export { SUBAGENT_WAIT_S, HOOK_LABEL, STOP_LINE, isSubagent, agentsDirectoryBackground, writeCostReport, backgroundAgentsView, teamAtEvent, agentNotifications, stopContext, execContext, beforeEvent, measureLoop, loopCostReport, loopAtEvent, handleCommands };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
