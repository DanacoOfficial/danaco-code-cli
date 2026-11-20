// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-tool-handle.
//
// Odpowiedzialność: moduł obsługuje zdarzenie poprzedzające użycie narzędzia dla agenta głównego i
// agentów podrzędnych — przenosi wywołania w tło, podpowiada o dużym wyniku oraz powiadamia o
// odblokowaniu hasłem.
//
// Zależności: biblioteka standardowa node:fs, moduł config, moduły messages, python-format i
// python-path oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { statSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import { tagged } from "../messages.ts";
import { pythonSplit, pythonStrip } from "../python-format.ts";
import { expandUser, joinPath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { evaluateTool } from "./event-tool-evaluate.ts";
import type { ToolDeps, Verdict } from "./event-tool-ports.ts";
import { relatedFromState } from "./event-tool-protection.ts";
import { reading } from "./event-modes.ts";
import { HOOK_LABEL } from "./event-prompt.ts";
import { floatOf, route } from "./rules-deps.ts";
import * as R from "./rules.ts";
import { ORCHESTRATOR_MODE_VARIABLE } from "./account-variables.ts";
import { isOsError } from "./python-io.ts";
import { pyStrOf } from "./python-string-ops.ts";
import { isPyDict, pyFloat, pyTruthy, pythonDumps } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { active, agentState, safeSession } from "./state.ts";
import type { Store } from "./state.ts";

/** Progi podpowiedzi i odmowy dla `cat` dużego pliku (bajty) oraz limit zapisu w dzienniku. */
const OUTPUT = defineGroup("OUTPUT", {
  HINT_THRESHOLD: { kind: "number", fallback: 200_000 },
  REFUSAL_THRESHOLD: { kind: "number", fallback: 1_000_000 },
  REASON_LIMIT: { kind: "number", fallback: 300 },
});

const UNLOCK_KEY = "haslo_zgloszone";
const FIRST_PROMPT_KEY = "podagent_pierwsza_wiadomosc";
const MESSAGE_PASSWORDS = pythonRegex(String.raw`^\s*(?:/|<command-name>\s*/)(?:[\w.-]+:)?(?:has[łl]o|auth(?!\w))`, { ignoreCase: true });
const RESULT_LIMIT = pythonRegex(String.raw`\|\s*(head|tail|wc|grep|rg|awk|sed|cut|jq|less)\b|>\s*\S|\bhead\b|\btail\b`);
const CAT_FILES = pythonRegex("^cat\\s+[^|;&<>`$()]+$");
const FIND_ROOT = pythonRegex(String.raw`(^|[;&|]\s*)find\s+/(\s|$)`);
const GIT_LOG = pythonRegex(String.raw`(^|[;&|]\s*)git\b[^|;&]*\blog\b`);
const GIT_LOG_LIMIT = pythonRegex(String.raw`\s(-n\s*\d+|-\d+|--max-count|-n\b)`);
const JOURNAL = pythonRegex(String.raw`(^|[;&|]\s*)(sudo\s+)?journalctl\b`);
const JOURNAL_LIMIT = pythonRegex(String.raw`\s(-n\s*\d+|-n\b|--lines)`);

/** Znaki niewidoczne usuwane przed rozpoznaniem polecenia hasła, bo model mógłby nimi ukryć polecenie przed hookiem. */
function removeFormatting(text: string): string {
  return Array.from(text).filter((char) => {
    const code = char.codePointAt(0) as number;
    return !((code >= 0x200b && code < 0x2010) || code === 0x2060 || code === 0xfeff);
  }).join("");
}

/** Czy wiadomość jest poleceniem hasła, którego treść nie trafia do modelu. */
function isPasswordMessage(prompt: string): boolean {
  return MESSAGE_PASSWORDS.test(removeFormatting(prompt));
}

/** Ograniczenie powodu do liczby znaków zapisywanej w dzienniku. */
function clip(text: string, limit: number): string {
  return Array.from(text).slice(0, limit).join("");
}

interface Additions {
  kontekst: string;
  komunikat: string;
  odmowa?: string;
}

/** Porty obsługi PreToolUse zależne od pozostałych etapów obsługi zdarzeń. */
interface HandlePorts {
  isSubagent(): boolean;
  openStore(): Store;
  parentState(): [Store, string] | null;
  diagnostics(text: string): void;
  commandsWithNotices(event: PyDict, session: string, store: Store): [string, string];
  receiveQueue(event: PyDict, session: string, store: Store): string[];
  limitAtEvent(state: PyDict, transcript: string, session: string, directory: string): { komunikat: string; kontekst: string; zmiana: boolean };
  loopAtEvent(event: PyDict, session: string, store: Store, state: PyDict): [PyDict, Additions];
  armObserver(event: PyDict, session: string, store: Store): void;
  processSupervisor(): boolean;
  supervisorAtTool(event: PyDict, session: string, store: Store, agent: boolean): Additions;
  debuggerAtTool(event: PyDict, session: string, store: Store): Additions;
  chatOnTool(event: PyDict, store: Store, session: string): { context: string; deny: string };
  agentNotifications(session: string): string;
  teamAtEvent(session: string, state: PyDict): string;
  refusalScopeAgent(event: PyDict): string | null;
  emit(data: PyDict): void;
  isDeveloperSession(): boolean;
  unlockedFlag(sessionId: string): boolean;
  unlockModified(sessionId: string): number | null;
  subagentNumber(): string;
  hierarchyText(): string;
  judgeChannel(prompt: string, first: boolean): [string, PyDict | null];
  invalidChannelKind: string;
  attestationText(kind: string, header: PyDict | null): string;
}

interface HandleDeps extends ToolDeps {
  readonly handle: HandlePorts;
}

/** Podpowiedź i odmowa dla polecenia o przewidywalnie dużym wyniku (`cat` dużego pliku, `find /`, `git log`, `journalctl`). */
function largeResult(deps: HandleDeps, command: string, cwd = ""): [string, boolean] {
  const text = pythonStrip(command);
  const settings = readGroup(OUTPUT, deps.env);
  const hint = route(deps.rules, "work_mode.event.large_output_hint", { label: HOOK_LABEL });
  if (!text || RESULT_LIMIT.test(text)) return ["", false];
  if (CAT_FILES.test(text)) {
    let size = 0;
    for (const path of pythonSplit(text).slice(1)) {
      if (path.startsWith("-")) continue;
      try {
        size += statSync(joinPath(cwd || process.cwd(), expandUser(path.replace(/^['"]+|['"]+$/g, ""), deps.env["HOME"]))).size;
      } catch (failure) {
        if (!isOsError(failure)) throw failure;
      }
    }
    if (size > settings.REFUSAL_THRESHOLD) return ["", true];
    return size > settings.HINT_THRESHOLD ? [hint, false] : ["", false];
  }
  if (FIND_ROOT.test(text) && !text.includes("-maxdepth")) return [hint, false];
  if (GIT_LOG.test(text) && !GIT_LOG_LIMIT.test(text)) return [hint, false];
  if (JOURNAL.test(text) && !JOURNAL_LIMIT.test(text)) return [hint, false];
  return ["", false];
}

/** Wejście narzędzia przepisane tak, by szło w tle; w pracy ciągłej agent nie czeka na trwające narzędzie. */
function forceBackground(tool: string, input: PyDict): PyDict | null {
  if (input["run_in_background"] === true) return null;
  if (tool === "Agent" || tool === "Task") return { ...input, run_in_background: true };
  if (tool === "Bash" || tool === "PowerShell") return pythonStrip(pyTruthy(input["command"]) ? pyStrOf(input["command"]) : "") ? { ...input, run_in_background: true } : null;
  return null;
}

/** Odesłanie do poleceń podagentów: komunikat dla agenta w tle wskazuje polecenia `/danaco-subagent-*`. */
function forAgent(deps: HandleDeps, reason: string): string {
  deps.rules.notice.messages.transformPairs(deps.ports.commands.forSubagents);
  return deps.ports.commands.forSubagents(reason);
}

/** Pomiar budżetu pracy przy zdarzeniu agenta głównego; bez włączonego limitu transkrypt nie jest czytany. */
function limitMeasurement(deps: HandleDeps, event: PyDict, session: string, store: Store, state: PyDict): [PyDict, Additions] {
  const none: Additions = { komunikat: "", kontekst: "" };
  const limit = state["limit"] as PyDict;
  if (!pyTruthy(limit["enabled"]) || pyTruthy(limit["reached"])) return [state, none];
  try {
    let current = state;
    let result = { komunikat: "", kontekst: "", zmiana: false };
    store.lock(() => {
      current = store.load(session);
      result = deps.handle.limitAtEvent(current, pyTruthy(event["transcript_path"]) ? pyStrOf(event["transcript_path"]) : "", session, store.katalog);
      if (result.zmiana) {
        const entry: PyDict | null = result.komunikat
          ? { zdarzenie: pyTruthy((current["limit"] as PyDict)["reached"]) ? "limit-wyczerpany" : "limit-ostrzezenie", powod: clip(result.komunikat, 300) }
          : null;
        store.save(current, entry);
      }
    });
    return [current, { komunikat: result.komunikat, kontekst: result.kontekst }];
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    deps.handle.diagnostics(`limit pracy: pomiar niedostepny: ${String(failure)}`);
    return [state, none];
  }
}

/** Tekst o odblokowaniu sesji hasłem, raz na każde odblokowanie; pusty, gdy nie ma nic nowego. */
function passwordNotice(deps: HandleDeps, event: PyDict, store: Store, session: string): string {
  const handle = deps.handle;
  if (pyTruthy(event["agent_id"]) || handle.isSubagent() || pyTruthy(event["danaco_relay"])) return "";
  if (!handle.isDeveloperSession()) return "";
  if (MESSAGE_PASSWORDS.test(removeFormatting(pyTruthy(event["prompt"]) ? pyStrOf(event["prompt"]) : ""))) return "";
  const id = pyTruthy(event["session_id"]) ? pyStrOf(event["session_id"]) : "";
  if (!handle.unlockedFlag(id)) return "";
  const moment = handle.unlockModified(id);
  if (moment === null) return "";
  const reported = (state: PyDict): number => {
    const value = (state["praca"] as PyDict)[UNLOCK_KEY];
    return pyTruthy(value) ? floatOf(value) : 0;
  };
  if (reported(store.load(session)) >= moment) return "";
  let changed = false;
  store.lock(() => {
    const state = store.load(session);
    if (reported(state) >= moment) return;
    (state["praca"] as PyDict)[UNLOCK_KEY] = pyFloat(moment);
    store.save(state, null);
    changed = true;
  });
  return changed ? route(deps.rules, "work_mode.role.password_full") : "";
}

function passwordNoticeSafely(deps: HandleDeps, event: PyDict, store: Store, session: string): string {
  try {
    return passwordNotice(deps, event, store, session);
  } catch (failure) {
    deps.handle.diagnostics(`powiadomienie o hasle niedostepne: ${String(failure)}`);
    return "";
  }
}

/** Znacznik pierwszej wiadomości procesu agenta w tle: prawda tylko za pierwszym razem. */
function takeFirstPrompt(deps: HandleDeps, session: string): boolean {
  const store = deps.handle.openStore();
  let first = false;
  store.lock(() => {
    const state = store.load(session);
    if (pyTruthy((state["praca"] as PyDict)[FIRST_PROMPT_KEY])) return;
    (state["praca"] as PyDict)[FIRST_PROMPT_KEY] = true;
    store.save(state, null);
    first = true;
  });
  return first;
}

/**
 * UserPromptSubmit w procesie agenta w tle: nadawca zostaje poświadczony wyłącznie po zgodności klucza kanału. Błędny klucz
 * nie daje poświadczenia i trafia do dziennika hooka.
 */
function handleSubagentPrompt(deps: HandleDeps, event: PyDict): number {
  const handle = deps.handle;
  let text: string;
  try {
    const session = safeSession(event["session_id"]);
    let first: boolean;
    try {
      first = takeFirstPrompt(deps, session);
    } catch (failure) {
      first = false;
      handle.diagnostics(`podagent: stan pierwszej wiadomosci niedostepny: ${String(failure)}`);
    }
    const [kind, header] = handle.judgeChannel(pyTruthy(event["prompt"]) ? pyStrOf(event["prompt"]) : "", first);
    if (kind === handle.invalidChannelKind && header) {
      handle.diagnostics(`podagent: naglowek wiadomosci z blednym kluczem kanalu (nadawca ${header["sender"]}, wiadomosc ${header["number"]})`);
      try {
        handle.openStore().appendEntry({
          zdarzenie: "podagent-zly-klucz-kanalu", sesja: session,
          powod: `nagłówek wiadomości (${header["sender"]}, wiadomość ${header["number"]}) z błędnym kluczem kanału; poświadczenie nadawcy nie zostało wydane`,
        });
      } catch {
        handle.diagnostics("podagent: wpis dziennika niedostepny");
      }
    }
    text = handle.attestationText(kind, header);
  } catch (failure) {
    handle.diagnostics(`podagent: poswiadczenie nadawcy niedostepne: ${String(failure)}`);
    return 0;
  }
  if (text) {
    const name = pyTruthy(event["hook_event_name"]) ? pyStrOf(event["hook_event_name"]) : "UserPromptSubmit";
    handle.emit({ hookSpecificOutput: { hookEventName: name, additionalContext: text } });
  }
  return 0;
}

/** Narzędzie podagenta albo agenta w tle: zakaz agentów drugiego poziomu i jego własne tryby (`/danaco-subagent-*`). */
function handleToolAgent(deps: HandleDeps, event: PyDict): number {
  const handle = deps.handle;
  const rules = deps.rules;
  const tool = pyTruthy(event["tool_name"]) ? pyStrOf(event["tool_name"]) : "";
  const input: PyDict = isPyDict(event["tool_input"]) ? (event["tool_input"] as PyDict) : {};
  const orchestrator = deps.env[ORCHESTRATOR_MODE_VARIABLE] === "1" && !pyTruthy(event["agent_id"]);
  const reason = R.denyNestedAgents(rules, tool, input, R.commandShell(tool, input), orchestrator);
  let result: Verdict = reason ? ["deny", reason + "."] : null;
  let session = safeSession(event["session_id"]);
  let store = handle.openStore();
  const requesting = handle.parentState();
  if (requesting) [store, session] = requesting;
  const full = store.load(session);
  const state = agentState(full);
  if (result === null) {
    result = evaluateTool(deps, event, deps.ports.forcedLocks(state, event), store.katalog, false, true);
    if (result === null && requesting && relatedFromState(pythonDumps((pyTruthy(event["tool_input"]) ? event["tool_input"] : {}) as PyValue, false, false), deps.stateDirectory, deps.env)) {
      result = ["deny", route(rules, "work_mode.event.state_protected")];
    }
  }
  if (result === null) result = deps.ports.waitCheck(tool, input);
  if (result === null) result = deps.ports.namingCheck(tool, input);
  if (result === null) {
    const shell = R.commandShell(tool, input);
    const waiting = R.waitingLockTool(rules, tool, input, false) || (shell && tool !== "Monitor" ? R.waitingLock(rules, shell, input, false) : null);
    if (waiting) result = ["deny", waiting];
  }
  if (result === null) {
    const refusal = deps.ports.accountRefusal(event);
    if (refusal) result = ["deny", refusal];
  }
  if (result === null) {
    const refusal = handle.refusalScopeAgent(event);
    if (refusal) result = ["deny", refusal];
  }
  if (result === null && pyTruthy((full["nadzor"] as PyDict)["wlaczony"]) && !handle.processSupervisor()) {
    let refusal = "";
    try {
      refusal = handle.supervisorAtTool(event, session, store, true).odmowa ?? "";
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      handle.diagnostics(`nadzorca: skrzynka niedostepna: ${String(failure)}`);
    }
    if (refusal) result = ["deny", refusal.replace(/\.+$/, "")];
  }
  const output: PyDict = { hookEventName: "PreToolUse" };
  if (reading(state)) {
    output["additionalContext"] = route(rules, "work_mode.event.read_only_rule", { label: HOOK_LABEL });
    if (result && result[0] === "deny") result = ["deny", result[1].replace(/\.+$/, "") + "." + route(rules, "work_mode.event.read_only_deny_suffix")];
  }
  if (result) {
    const decision = result[0];
    const text = forAgent(deps, result[1]);
    try {
      store.appendEntry({
        zdarzenie: decision === "deny" ? "odmowa" : "pytanie", sesja: session, narzedzie: tool,
        agent: pyTruthy(event["agent_id"]) ? (event["agent_id"] as PyValue) : requesting ? `podagent #${handle.subagentNumber() || "?"}` : null,
        powod: clip(text, readGroup(OUTPUT, deps.env).REASON_LIMIT),
      });
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
    output["permissionDecision"] = decision;
    output["permissionDecisionReason"] = text.replace(/\.+$/, "") + ".";
  }
  if (Object.keys(output).length > 1) handle.emit({ hookSpecificOutput: output });
  return 0;
}

function joinNonEmpty(separator: string, parts: string[]): string {
  return parts.filter((part) => part).join(separator);
}

/** Narzędzie agenta głównego: polecenia z kolejki, pomiary, uwagi nadzorcy i debugera, ocena reguł oraz przepisanie na tło. */
function handleTool(deps: HandleDeps, event: PyDict): number {
  const handle = deps.handle;
  const rules = deps.rules;
  if (pyTruthy(event["agent_id"]) || handle.isSubagent()) return handleToolAgent(deps, event);
  const session = safeSession(event["session_id"]);
  const store = handle.openStore();
  let state = store.load(session);
  let notes: string[] = [];
  let commandContext = "";
  let commandMessage = "";
  try {
    [commandContext, commandMessage] = handle.commandsWithNotices(event, session, store);
    if (commandContext || commandMessage) state = store.load(session);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    handle.diagnostics(`polecenia z kolejki niedostepne: ${String(failure)}`);
  }
  try {
    notes = handle.receiveQueue(event, session, store);
    state = store.load(session);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    handle.diagnostics(`kolejka niedostepna: ${String(failure)}`);
  }
  let rewritten: PyDict | null = null;
  let fromLimit: Additions;
  let fromLoop: Additions;
  [state, fromLimit] = limitMeasurement(deps, event, session, store, state);
  [state, fromLoop] = handle.loopAtEvent(event, session, store, state);
  handle.diagnostics(`narzedzie ${event["tool_name"]} sesja=${session.slice(0, 8)} praca=${pyTruthy((state["praca"] as PyDict)["wlaczona"]) ? "True" : "False"}`);
  handle.armObserver(event, session, store);
  let fromSupervisor: Additions = { kontekst: "", komunikat: "", odmowa: "" };
  if (pyTruthy((state["nadzor"] as PyDict)["wlaczony"]) && !handle.processSupervisor()) {
    try {
      fromSupervisor = handle.supervisorAtTool(event, session, store, false);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      handle.diagnostics(`nadzorca: skrzynka niedostepna: ${String(failure)}`);
    }
  }
  let fromDebugger: Additions = { kontekst: "", komunikat: "" };
  if (!handle.processSupervisor()) {
    try {
      fromDebugger = handle.debuggerAtTool(event, session, store);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      handle.diagnostics(`debuger: skrzynka niedostepna: ${String(failure)}`);
    }
  }
  const tool = pyTruthy(event["tool_name"]) ? pyStrOf(event["tool_name"]) : "";
  if (pyTruthy((state["praca"] as PyDict)["wlaczona"])) rewritten = isPyDict(event["tool_input"]) ? forceBackground(tool, event["tool_input"] as PyDict) : null;
  let fromChat = { context: "", deny: "" };
  if (!handle.processSupervisor()) {
    try {
      fromChat = handle.chatOnTool(event, store, session);
      state = store.load(session);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      handle.diagnostics(`czat: stan niedostepny: ${String(failure)}`);
    }
  }
  let result = evaluateTool(deps, event, deps.ports.forcedLocks(state, event), store.katalog, Boolean(rewritten));
  if (result === null) {
    const refusal = deps.ports.accountRefusal(event);
    if (refusal) result = ["deny", refusal];
  }
  if (result === null && !rewritten) result = deps.ports.waitCheck(tool, event["tool_input"]);
  if (result === null) result = deps.ports.namingCheck(tool, event["tool_input"]);
  const denied = (): boolean => result !== null && result[0] === "deny";
  if (fromChat.deny && !denied()) result = ["deny", fromChat.deny.replace(/\.+$/, "")];
  const output: PyDict = { hookEventName: "PreToolUse" };
  const context: string[] = notes.length > 0 ? [route(rules, "work_mode.event.queue_header"), ...notes] : [];
  if (commandContext) context.unshift(commandContext);
  const fromPassword = passwordNoticeSafely(deps, event, store, session);
  if (fromPassword) context.unshift(fromPassword);
  if (fromSupervisor.kontekst) context.push(fromSupervisor.kontekst);
  if (fromDebugger.kontekst) context.push(fromDebugger.kontekst);
  if (fromChat.context) context.push(fromChat.context);
  let fromAgents = handle.agentNotifications(session);
  const fromTeam = handle.teamAtEvent(session, state);
  if (fromTeam) fromAgents = joinNonEmpty("\n", [fromAgents, fromTeam]);
  if (fromAgents) {
    context.push(tagged("SESSION", fromAgents));
    commandMessage = joinNonEmpty("\n\n", [commandMessage, tagged("SESSION", fromAgents)]);
  }
  if (fromLimit.kontekst) context.push(fromLimit.kontekst);
  if (fromLimit.komunikat) commandMessage = joinNonEmpty("\n\n", [commandMessage, tagged("GUARD", fromLimit.komunikat)]);
  if (fromSupervisor.komunikat || fromDebugger.komunikat) commandMessage = joinNonEmpty("\n\n", [commandMessage, fromSupervisor.komunikat, fromDebugger.komunikat]);
  if (fromSupervisor.odmowa && !denied()) result = ["deny", fromSupervisor.odmowa.replace(/\.+$/, "")];
  if (fromLoop.kontekst) context.push(fromLoop.kontekst);
  if (fromLoop.komunikat) commandMessage = joinNonEmpty("\n\n", [commandMessage, tagged("GUARD", fromLoop.komunikat)]);
  if (fromLoop.odmowa && !denied()) result = ["deny", fromLoop.odmowa.replace(/\.+$/, "")];
  if (reading(state)) {
    context.push(route(rules, "work_mode.event.read_only_rule", { label: HOOK_LABEL }));
    if (result && result[0] === "deny") result = ["deny", result[1].replace(/\.+$/, "") + "." + route(rules, "work_mode.event.read_only_deny_suffix")];
  }
  if (rewritten && !denied()) {
    output["updatedInput"] = rewritten;
    context.push(route(rules, "work_mode.event.background_info"));
  }
  if (tool === "Bash" && !denied()) {
    const bash: PyDict = isPyDict(event["tool_input"]) ? (event["tool_input"] as PyDict) : {};
    const [hint, tooLarge] = largeResult(deps, pyTruthy(bash["command"]) ? pyStrOf(bash["command"]) : "", pyTruthy(event["cwd"]) ? pyStrOf(event["cwd"]) : "");
    if (tooLarge) result = ["deny", route(rules, "work_mode.event.large_file_denied")];
    else if (hint) context.push(hint);
  }
  if (context.length > 0) output["additionalContext"] = context.join("\n\n");
  if (result) {
    const [decision, reason] = result;
    if (active(state).length > 0 || decision === "deny") {
      try {
        store.appendEntry({
          zdarzenie: decision === "deny" ? "odmowa" : "pytanie", sesja: session, narzedzie: event["tool_name"] ?? null,
          agent: pyTruthy(event["agent_id"]) ? (event["agent_id"] as PyValue) : null, powod: clip(reason, readGroup(OUTPUT, deps.env).REASON_LIMIT),
        });
      } catch (failure) {
        if (!isOsError(failure)) throw failure;
      }
    }
    output["permissionDecision"] = decision;
    output["permissionDecisionReason"] = reason.replace(/\.+$/, "") + ".";
  }
  if (commandMessage) handle.emit({ systemMessage: commandMessage, hookSpecificOutput: output });
  else if (Object.keys(output).length > 1) handle.emit({ hookSpecificOutput: output });
  return 0;
}

export { OUTPUT, isPasswordMessage, largeResult, forceBackground, forAgent, limitMeasurement, passwordNotice, passwordNoticeSafely, takeFirstPrompt, handleSubagentPrompt, handleToolAgent, handleTool };
export type { HandlePorts, HandleDeps, Additions };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
