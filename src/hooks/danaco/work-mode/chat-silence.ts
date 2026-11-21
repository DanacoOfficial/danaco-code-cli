// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/chat-silence.
//
// Odpowiedzialność: moduł obsługuje ciszę w oknie czatu — tryb czatu w stanie sesji, publikację
// konfiguracji bramy dla przekazania sesji, przejścia z trybem pracy, okno odpowiedzi na wiadomość
// Danaco Official oraz obsługę poszczególnych zdarzeń obsługi zdarzeń.
//
// Zależności: biblioteki standardowe node:fs i node:path oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import { PythonValueError, pythonErrorText } from "../python-os.ts";
import { pythonSplit, pythonSplitLines, pythonStrip } from "../python-format.ts";
import { chatSilenceTuning } from "./account-variables.ts";
import { SYSTEM_CONTENT, isFile, splitLines, tailBytes, textEntry } from "./command-queue.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { pythonFloatOrNull, pythonIntOrNull } from "./python-digits.ts";
import { decodeReplace, decodeUtf8, isOsError, translateNewlines } from "./python-io.ts";
import { dictOrEmpty, isValueError, parseJsonBytes, pyEquals, pythonBasename, pythonDirname, pythonLeftStrip } from "./python-string-ops.ts";
import { deepCopy, isPyDict, isPyNumber, parsePythonJson, pyFloat, pyNumber, pyStr, pyTruthy, pythonDumps } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { teraz } from "./state.ts";

/** Stała dotyczy: etykieta trybu w komunikatach. */
const LABEL = "danaco-work";
const MODE_ON = "on";
const MODE_OFF = "off";
const REPORT_NAME = "current-report.md";
const DEFAULT_REPLY_WINDOW_S = 30.0;
/** Ile bajtów końca transkryptu przegląda hook przy Stop i przy PreToolUse. */
const WINDOW_STOP = 8 * 1024 * 1024;
const WINDOW_TOOL = 512 * 1024;
/** Stała dotyczy: domyślna liczba wierszy widoku /report. */
const REPORT_VIEW_LINES = 40;
/** Wpisy transkryptu, które nie są wiadomością Danaco Official. */
const NOT_OPERATOR_PREFIXES: readonly string[] = ["stop hook feedback", "[request interrupted", "caveat:", "<local-command", "<command-"];
const GATE_NAME = "chat-gate.json";
/** Stała dotyczy: górna granica okna odpowiedzi dla relay (doba). */
const REPLY_WINDOW_MAX_S = 86400.0;

/** Typ dotyczy: magazyn stanu sesji używany przez moduł (podzbiór `Store`). */
interface ChatStore {
  load(session: string): PyDict;
  lock<T>(action: () => T): T;
  save(state: PyDict, entry?: PyDict | null): void;
  appendEntry(entry: PyDict): void;
}

/** Typ dotyczy: dowody trybu pracy (moduł `evidence`). */
interface ChatEvidence {
  active(container: PyDict): PyDict | null;
  everythingFinished(evidence: PyDict): boolean;
  directoriesSessionAboutId(id8: string): string[];
}

/**
 * Typ dotyczy: zależności modułu: komunikaty, środowisko, zegar, plik konfiguracji, dowody i identyfikator
 * procesu.
 */
interface ChatDeps {
  readonly notice: NoticeDeps;
  readonly env: EnvSource;
  readonly clock: Clock;
  readonly configFile: string;
  readonly evidence: ChatEvidence;
  readonly pid: number;
}

/** Konfiguracja ciszy. */
interface ChatConfig {
  operator_reply_window_s: PyValue;
  close_after_first_answer: boolean;
  auto_on_work: boolean;
}

/** Typ dotyczy: odcinek rozmowy: tekst asystenta, tekst końcowy i ostatnie znaczniki. */
interface ChatSegment {
  text: string;
  final: string;
  last: string | null;
  last_text: string | null;
}

/**
 * Konfiguracja ciszy z pliku, pliku konta i zmiennej DANACO_CHAT_REPLY_WINDOW_S (pierwszeństwo).
 */
function config(deps: Pick<ChatDeps, "env" | "configFile">): ChatConfig {
  const result: ChatConfig = { operator_reply_window_s: pyFloat(DEFAULT_REPLY_WINDOW_S), close_after_first_answer: true, auto_on_work: true };
  try {
    const data = parsePythonJson(decodeUtf8(readFileSync(deps.configFile)));
    if (isPyDict(data)) {
      const window = data["operator_reply_window_s"];
      if (isPyNumber(window) && pyNumber(window) >= 0) result.operator_reply_window_s = pyFloat(pyNumber(window));
      if (typeof data["close_after_first_answer"] === "boolean") result.close_after_first_answer = data["close_after_first_answer"];
      if (typeof data["auto_on_work"] === "boolean") result.auto_on_work = data["auto_on_work"];
    }
  } catch (failure) {
    if (!isOsError(failure) && !isValueError(failure)) throw failure;
  }
  const tuning = chatSilenceTuning(deps.env);
  if (tuning.operator_reply_window_s !== undefined) result.operator_reply_window_s = pyFloat(tuning.operator_reply_window_s);
  if (tuning.auto_on_work !== undefined) result.auto_on_work = tuning.auto_on_work;
  const fromEnv = deps.env["DANACO_CHAT_REPLY_WINDOW_S"];
  if (fromEnv !== undefined && fromEnv !== null && fromEnv !== "") {
    const value = pythonFloatOrNull(fromEnv);
    if (value !== null) result.operator_reply_window_s = pyFloat(value > 0 ? value : 0.0);
  }
  return result;
}

/** Funkcja dotyczy: komunikat włączenia trybu dla modelu. */
function ruleText(deps: Pick<ChatDeps, "notice">): string {
  return routeNotice(deps.notice, "work_mode.chat.rule", { label: LABEL });
}

/** Zdanie dla modelu o tekście, który nie został przekazany do okna czatu. */
function notDelivered(deps: Pick<ChatDeps, "notice">): string {
  return routeNotice(deps.notice, "work_mode.chat.not_delivered", {}, "v1");
}

/** Funkcja dotyczy: pusty stan trybu czatu. */
function empty(): PyDict {
  return {
    mode: MODE_ON, since: null, source: "", transition_key: null, work_seen: false, violations: 0, mark: null, tool_mark: null,
    context_pending: false, report: "", operator_since: null, work_command: false, work_off_by_operator: false, stop_free_once: false,
  };
}

/** Poddrzewo trybu czatu w stanie sesji, uzupełnione o brakujące pola. */
function chat(state: PyDict): PyDict {
  let current = state["chat"];
  if (!isPyDict(current)) {
    current = empty();
    state["chat"] = current;
  }
  for (const [key, value] of Object.entries(empty())) if (!Object.hasOwn(current, key)) current[key] = value;
  return current;
}

/** Czy obowiązuje cisza w oknie. */
function silent(state: PyDict): boolean {
  const current = state["chat"];
  return isPyDict(current) && current["mode"] === MODE_OFF;
}

/** Proces podagenta albo zdarzenie podagenta: cisza ich nie dotyczy. */
function subagent(env: EnvSource, event?: PyDict | null): boolean {
  return env["DANACO_SUBAGENT"] === "1" || pyTruthy(event?.["agent_id"]);
}

/**
 * Rozstrzyga, czy cisza czatu ma być egzekwowana w ramach zadanego stanu sesji.
 *
 * @param state Stan sesji.
 * @returns Wartość prawda, gdy tryb ciszy czatu jest włączony.
 */
function enforced(state: PyDict): boolean {
  return silent(state);
}

/** Zasada dla modelu na starcie, wznowieniu i po kompakcji sesji (gdy obowiązuje czat-off). */
function sessionContext(state: PyDict, deps: Pick<ChatDeps, "notice">): string {
  return silent(state) ? ruleText(deps) : "";
}

/**
 * SessionStart: nowa sesja zaczyna w czat-on; wznowienie i kompakcja zachowują tryb i podają
 * zasadę.
 */
function sessionStart(store: ChatStore, session: string, source: unknown, deps: Pick<ChatDeps, "notice">): string {
  let state = store.load(session);
  const sourceText = pyStr(pyTruthy(source) ? source : "");
  if ((sourceText === "startup" || sourceText === "clear") && isPyDict(state["chat"]) && !pyEquals(state["chat"], empty())) {
    store.lock(() => {
      state = store.load(session);
      const mode = chat(state)["mode"];
      state["chat"] = empty();
      store.save(state, mode === MODE_OFF ? { zdarzenie: "czat-on", polecenia: [], zrodlo: "nowa-sesja" } : null);
    });
    return "";
  }
  return sessionContext(state, deps);
}

/** Funkcja dotyczy: wiersz tabeli /status. */
function statusLine(state: PyDict, deps: Pick<ChatDeps, "notice">): string {
  const route = (key: string, params: Record<string, string | number> = {}): string => routeNotice(deps.notice, key, params);
  const current = isPyDict(state["chat"]) ? state["chat"] : empty();
  if (current["mode"] === MODE_OFF) {
    const known: Record<string, string> = { command: route("work_mode.chat.source_command"), "praca-on": "/danaco-work-on", plan: route("work_mode.chat.source_plan") };
    const raw = current["source"];
    const source = typeof raw === "string" && Object.hasOwn(known, raw) ? (known[raw] as string) : pyStr(pyTruthy(raw) ? raw : "?");
    return route("work_mode.chat.status_silent", { since: pyStr(current["since"]), source, violations: integer(current["violations"]) });
  }
  return route("work_mode.chat.status_conversation");
}

/** Odpowiednik `int(value or 0)`. */
function integer(value: PyValue | undefined): number {
  if (!pyTruthy(value)) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const parsed = pythonIntOrNull(value);
    if (parsed === null) throw new PythonValueError(`invalid literal for int() with base 10: '${value}'`);
    return Number(parsed);
  }
  if (isPyNumber(value)) {
    const number = pyNumber(value);
    if (!Number.isFinite(number)) throw new PythonValueError("cannot convert float to integer");
    return Math.trunc(number);
  }
  throw new TypeError("int() argument must be a string, a bytes-like object or a real number");
}

/**
 * Katalog sesji: zmienna środowiska, gdy wskazuje tę sesję, inaczej wyszukanie po
 * identyfikatorze.
 */
function sessionDir(sessionId: unknown, deps: Pick<ChatDeps, "env" | "evidence">): string {
  const id8 = Array.from(pyStr(pyTruthy(sessionId) ? sessionId : "")).slice(0, 8).join("");
  const directory = deps.env["DANACO_SESSION"] || "";
  if (directory && id8 && pythonBasename(directory.replace(/\/+$/, "")).endsWith(id8) && isDirectory(directory)) return directory;
  let matching: string[] = [];
  try {
    matching = id8 ? deps.evidence.directoriesSessionAboutId(id8) : [];
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
  return matching.length > 0 ? (matching[0] as string) : "";
}

/** Czy ścieżka jest katalogiem. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Stan ciszy dla relay: `silent` jak `enforced` i `reply_until` (0 = okno zamknięte). */
function gateData(state: PyDict, deps: Pick<ChatDeps, "env" | "configFile">): PyDict {
  const copy = deepCopy(state);
  const current = chat(copy);
  const since = current["operator_since"];
  const until = replyWindowOpen(current, deps) ? pyNumber(since) + REPLY_WINDOW_MAX_S : 0.0;
  return { silent: enforced(copy), reply_until: pyFloat(until) };
}

/** Funkcja dotyczy: katalog `chat-gate.json` czytany przez relay launchera. */
function gateDir(state: PyDict, deps: Pick<ChatDeps, "env" | "evidence">): string {
  const source = pythonStrip(deps.env["DANACO_MANAGED_SOURCE"] || "").replace(/\/+$/, "");
  if (source) {
    const directory = pythonDirname(source);
    if (isDirectory(directory)) return directory;
  }
  return sessionDir(pyStr(pyTruthy(state["sesja"]) ? state["sesja"] : ""), deps);
}

/** Zapis `chat-gate.json` (atomowo, tylko przy zmianie); podagenci nie publikują. */
function publishGate(state: PyDict, deps: ChatDeps): void {
  if (subagent(deps.env)) return;
  const directory = gateDir(state, deps);
  if (!directory) return;
  const path = join(directory, GATE_NAME);
  const data = gateData(state, deps);
  try {
    if (pyEquals(parsePythonJson(decodeUtf8(readFileSync(path))), data)) return;
  } catch (failure) {
    if (!isOsError(failure) && !isValueError(failure)) throw failure;
  }
  const temporary = `${path}.${deps.pid}.nowy`;
  writeFileSync(temporary, pythonDumps(data), "utf8");
  renameSync(temporary, path);
}

/** Funkcja dotyczy: ścieżka raportu bieżącego. */
function reportPath(state: PyDict, sessionId: unknown, deps: Pick<ChatDeps, "env" | "evidence">): string {
  const current = chat(state);
  if (pyTruthy(current["report"])) return current["report"] as string;
  const directory = sessionDir(sessionId, deps);
  return directory ? join(directory, REPORT_NAME) : "";
}

/** Funkcja dotyczy: etykieta raportu w komunikacie. */
function reportLabel(path: string): string {
  return path || `$DANACO_SESSION/${REPORT_NAME}`;
}

/** Funkcja dotyczy: widok /report [N]: ostatnie N wierszy pliku raportu bieżącego. */
function reportView(state: PyDict, sessionId: unknown, argument: string, deps: Pick<ChatDeps, "env" | "evidence" | "notice">): string {
  const route = (key: string, params: Record<string, string | number> = {}): string => routeNotice(deps.notice, key, params);
  let count = REPORT_VIEW_LINES;
  const text = argument || "";
  if (pythonStrip(text) !== "") {
    const token = pythonSplit(text)[0] as string;
    const parsed = pythonIntOrNull(token);
    if (parsed !== null) count = Number(parsed > 500n ? 500n : parsed < 1n ? 1n : parsed);
  }
  const path = reportPath(state, sessionId, deps);
  if (!path || !isFile(path)) {
    return route("work_mode.chat.report_missing", { file: reportLabel(path) }) + (!silent(state) ? route("work_mode.chat.report_missing_on") : "");
  }
  let rows: string[];
  try {
    rows = pythonSplitLines(translateNewlines(decodeReplace(readFileSync(path))));
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    return route("work_mode.chat.report_unreadable", { file: path, error: pythonErrorText(failure) });
  }
  const tail = rows.slice(-count);
  return route("work_mode.chat.report_view", { file: path, count: tail.length, total: rows.length }) + "\n" + tail.join("\n");
}

/** Ustawia tryb; przejście w czat-off zapamiętuje miejsce transkryptu. Funkcja dotyczy: prawda przy zmianie. */
function setMode(state: PyDict, mode: string, source: string, transcript: string, deps: Pick<ChatDeps, "clock">): boolean {
  const current = chat(state);
  if (current["mode"] === mode) return false;
  current["mode"] = mode;
  current["since"] = teraz(deps.clock);
  current["source"] = source;
  if (mode === MODE_OFF) {
    const last = lastUuid(transcript);
    current["mark"] = last;
    current["tool_mark"] = last;
    current["context_pending"] = true;
  } else {
    current["context_pending"] = false;
    current["operator_since"] = null;
  }
  return true;
}

/** Funkcja obsługuje polecenia `/danaco-chat-off` i `/danaco-chat-on` z wiadomości Danaco Official. */
function command(state: PyDict, mode: string, deps: Pick<ChatDeps, "clock">): void {
  setMode(state, mode, "command", "", deps);
}

/** `/danaco-work-on`: kolejne `syncWithWork` przełączy w czat-off. */
function workStarted(state: PyDict): void {
  const current = chat(state);
  current["transition_key"] = null;
  current["work_off_by_operator"] = false;
  current["stop_free_once"] = false;
}

/** Funkcja dotyczy: praca wyłączona poleceniem Danaco Official. */
function workStopped(state: PyDict, deps: Pick<ChatDeps, "clock">): void {
  const current = chat(state);
  current["work_seen"] = false;
  current["work_off_by_operator"] = true;
  current["stop_free_once"] = true;
  if (current["mode"] === MODE_OFF && current["source"] !== "command") setMode(state, MODE_ON, "praca-off", "", deps);
}

/** Funkcja dotyczy: jedyne miejsce automatycznego przejścia w czat-off. */
function syncWithWork(state: PyDict, transcript: string, deps: Pick<ChatDeps, "clock" | "env" | "configFile" | "evidence">): boolean {
  const current = chat(state);
  const work = dictOrEmpty(state["praca"]);
  if (!pyTruthy(work["wlaczona"]) || pyTruthy(work["czytanie"])) return false;
  if (!pyTruthy(current["work_command"]) || !config(deps).auto_on_work) return false;
  let change = false;
  if (pyTruthy(current["work_off_by_operator"])) {
    current["work_off_by_operator"] = false;
    change = true;
  }
  if (!pyTruthy(current["work_seen"])) {
    current["work_seen"] = true;
    change = true;
  }
  const evidence = deps.evidence.active(work);
  if (evidence && evidence["etap"] === "plan") return change;
  const field = (name: string): string => (evidence && Object.hasOwn(evidence, name) ? pyStr(evidence[name]) : "");
  const key = `${pyStr(work["od"])}|${field("a")}|${field("plan_plik")}`;
  if (current["transition_key"] === key) return change;
  current["transition_key"] = key;
  setMode(state, MODE_OFF, evidence ? "plan" : "praca-on", transcript, deps);
  return true;
}

/**
 * Czy koniec tury kończy całą pracę: praca zdjęta, dowód zaliczony albo plan oddany do
 * weryfikacji.
 */
function workFinished(state: PyDict, deps: Pick<ChatDeps, "evidence">): boolean {
  const work = lazyMapping(state["praca"]);
  const current = chat(state);
  if (pyTruthy(current["work_off_by_operator"]) && !pyTruthy(work("wlaczona"))) return false;
  if (pyTruthy(current["work_seen"]) && !pyTruthy(work("wlaczona"))) return true;
  const raw = work("dowod");
  const evidence = isPyDict(raw) ? raw : null;
  if (evidence && Object.keys(evidence).length > 0 && pyTruthy(evidence["punkty"]) && deps.evidence.everythingFinished(evidence)) return true;
  const stage = evidence ? evidence["etap"] : undefined;
  return Boolean(evidence && Object.keys(evidence).length > 0 && pyTruthy(evidence["aktywny"]) && stage !== undefined && stage !== null && stage !== "plan");
}

/**
 * Odczyt pól `value or {}`: błąd atrybutu dopiero przy pierwszym odczycie, gdy wartość nie jest
 * słownikiem.
 */
function lazyMapping(value: PyValue | undefined): (key: string) => PyValue | undefined {
  return (key) => dictOrEmpty(value)[key];
}

/** Zasada po przejściu w czat-off (raz); przesuwa znacznik transkryptu na jego koniec. */
function popContext(state: PyDict, _sessionId: string, transcript: string, deps: Pick<ChatDeps, "notice">): string {
  const current = chat(state);
  if (!pyTruthy(current["context_pending"])) return "";
  current["context_pending"] = false;
  if (current["mode"] !== MODE_OFF) return "";
  const last = lastUuid(transcript);
  if (last) {
    current["mark"] = last;
    current["tool_mark"] = last;
  }
  return ruleText(deps);
}

/** Funkcja dotyczy: wpisy rozmowy z końca transkryptu (bez podagentów) w oknie `window` bajtów. */
function entries(transcript: string, window: number): PyDict[] {
  if (!transcript || !isFile(transcript)) return [];
  let rows: Buffer[];
  let start: number;
  try {
    const tail = tailBytes(transcript, window);
    start = tail.start;
    rows = splitLines(tail.data);
  } catch (failure) {
    if (isOsError(failure)) return [];
    throw failure;
  }
  if (start > 0 && rows.length > 0) rows = rows.slice(1);
  const result: PyDict[] = [];
  for (const raw of rows) {
    if (isBlank(raw)) continue;
    let data: PyValue;
    try {
      data = parseJsonBytes(raw);
    } catch (failure) {
      if (isValueError(failure)) continue;
      throw failure;
    }
    if (isPyDict(data) && !pyTruthy(data["isSidechain"])) result.push(data);
  }
  return result;
}

/** Czy bajty po `strip()` są puste. */
function isBlank(raw: Buffer): boolean {
  return raw.every((byte) => byte === 0x20 || (byte >= 0x09 && byte <= 0x0d));
}

/** Funkcja dotyczy: identyfikator ostatniego wpisu z `uuid`. */
function lastUuid(transcript: string): string | null {
  const list = entries(transcript, 256 * 1024);
  for (let index = list.length - 1; index >= 0; index--) {
    const uuid = (list[index] as PyDict)["uuid"];
    if (pyTruthy(uuid)) return pyStr(uuid);
  }
  return null;
}

/** Funkcja dotyczy: wiadomość Danaco Official w transkrypcie (wpis użytkownika z tekstem albo wpis kolejki). */
function operatorMessage(entry: PyDict): boolean {
  if (entry["type"] === "queue-operation") {
    const content = entry["content"];
    return entry["operation"] === "enqueue" && typeof content === "string" && pythonStrip(content) !== "" && !SYSTEM_CONTENT.test(content) && !pythonLeftStrip(content).startsWith("/");
  }
  if (entry["type"] !== "user" && entry["type"] !== "attachment") return false;
  const text = textEntry(entry);
  if (!text || pythonStrip(text) === "" || SYSTEM_CONTENT.test(text)) return false;
  const start = pythonLeftStrip(text).toLowerCase();
  return !start.startsWith("/") && !NOT_OPERATOR_PREFIXES.some((prefix) => start.startsWith(prefix));
}

/** Czy wpis zawiera wynik narzędzia. */
function toolResult(entry: PyDict): boolean {
  const content = entry["type"] === "user" ? dictOrEmpty(entry["message"])["content"] : null;
  return Array.isArray(content) && content.some((block) => isPyDict(block) && block["type"] === "tool_result");
}

/** Funkcja dotyczy: teksty asystenta we wpisie. */
function texts(entry: PyDict): string[] {
  if (entry["type"] !== "assistant") return [];
  const content = dictOrEmpty(entry["message"])["content"];
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  const result: string[] = [];
  for (const block of content) if (isPyDict(block) && block["type"] === "text") result.push(pyStr(pyTruthy(block["text"]) ? block["text"] : ""));
  return result;
}

/**
 * Funkcja dotyczy: tekst asystenta od ostatniej wiadomości Danaco Official, znacznika albo (`boundaryTool`) wyniku
 * narzędzia.
 */
function segment(list: PyDict[], mark: string | null, boundaryTool = false): ChatSegment {
  let start = -1;
  if (mark) {
    for (let index = list.length - 1; index >= 0; index--) {
      const uuid = (list[index] as PyDict)["uuid"];
      if (pyStr(pyTruthy(uuid) ? uuid : "") === mark) {
        start = index;
        break;
      }
    }
  }
  for (let index = list.length - 1; index > start; index--) {
    const entry = list[index] as PyDict;
    if (operatorMessage(entry) || (boundaryTool && toolResult(entry))) {
      start = index;
      break;
    }
  }
  const all: string[] = [];
  let final: string[] = [];
  let lastText: string | null = null;
  for (const entry of list.slice(start + 1)) {
    for (const text of texts(entry)) {
      if (pythonStrip(text) !== "") {
        all.push(pythonStrip(text));
        final.push(pythonStrip(text));
        const uuid = pyStr(pyTruthy(entry["uuid"]) ? entry["uuid"] : "");
        lastText = uuid || lastText;
      }
    }
    const content = entry["type"] === "assistant" ? dictOrEmpty(entry["message"])["content"] : null;
    if (Array.isArray(content) && content.some((block) => isPyDict(block) && block["type"] === "tool_use")) final = [];
  }
  let last: string | null = mark;
  for (let index = list.length - 1; index >= 0; index--) {
    const uuid = (list[index] as PyDict)["uuid"];
    if (pyTruthy(uuid)) {
      last = pyStr(uuid);
      break;
    }
  }
  return { text: all.join("\n"), final: final.join("\n"), last, last_text: lastText };
}

/**
 * Czy trwa okno odpowiedzi (wiadomość Danaco Official otwiera je do końca tury; zero wyłącza).
 */
function replyWindowOpen(current: PyDict, deps: Pick<ChatDeps, "env" | "configFile">): boolean {
  return isPyNumber(current["operator_since"]) && pyNumber(config(deps).operator_reply_window_s) > 0;
}

/** Zamyka okno odpowiedzi. */
function closeReplyWindow(current: PyDict): void {
  current["operator_since"] = null;
}

/**
 * Pierwszy tekst modelu w otwartym oknie odpowiedzi zamyka okno (gdy `close_after_first_answer`).
 */
function answerClosesWindow(current: PyDict, piece: ChatSegment, deps: Pick<ChatDeps, "env" | "configFile">): void {
  if (piece.last_text && replyWindowOpen(current, deps) && config(deps).close_after_first_answer) closeReplyWindow(current);
}

/** Wpis do dziennika; błąd zapisu jest pomijany. */
function log(store: ChatStore, session: string, event: string, reason: string): void {
  try {
    store.appendEntry({ zdarzenie: event, sesja: session, powod: Array.from(reason).slice(0, 300).join("") });
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
}

/** Zapis stanu, gdy poddrzewo czatu się zmieniło. */
function saveIfChanged(store: ChatStore, state: PyDict, before: string, modeBefore: unknown): void {
  if (pythonDumps(state["chat"] as PyValue, true) === before) return;
  const current = chat(state);
  if (current["mode"] !== modeBefore) store.save(state, { zdarzenie: "czat-" + pyStr(current["mode"]), polecenia: [], zrodlo: current["source"] as PyValue });
  else store.save(state, null);
}

/**
 * Funkcja dotyczy: UserPromptSubmit po zastosowaniu poleceń: przejście z `/danaco-work-on` i kontekst z zasadą
 * (raz).
 */
function afterCommands(store: ChatStore, session: string, transcript: string, deps: ChatDeps): string {
  return store.lock(() => {
    const state = store.load(session);
    const modeBefore = chat(state)["mode"];
    const before = pythonDumps(state["chat"] as PyValue, true);
    const current = chat(state);
    if (pyTruthy(dictOrEmpty(state["praca"])["wlaczona"]) && !pyTruthy(current["work_command"])) current["work_command"] = true;
    syncWithWork(state, transcript, deps);
    if (current["mode"] === MODE_OFF) current["operator_since"] = pyFloat(deps.clock.now() / 1000);
    const context = popContext(state, session, transcript, deps);
    saveIfChanged(store, state, before, modeBefore);
    return context;
  });
}

/** UserPromptSubmit bez poleceń w czat-off: wiadomość Danaco Official otwiera okno odpowiedzi. */
function operatorMessageEvent(store: ChatStore, session: string, prompt: string, deps: ChatDeps): string {
  if (subagent(deps.env)) return "";
  let state = store.load(session);
  if (!silent(state)) return "";
  if (prompt && SYSTEM_CONTENT.test(prompt)) return "";
  store.lock(() => {
    state = store.load(session);
    const current = chat(state);
    if (current["mode"] !== MODE_OFF) return;
    current["operator_since"] = pyFloat(deps.clock.now() / 1000);
    store.save(state, null);
  });
  return "";
}

/**
 * Czy pytanie przechodzi mimo ciszy: tylko AskUserQuestion w czat-off bez blokady
 * `/danaco-questions-off`.
 */
function questionAllowed(state: PyDict, tool: string): boolean {
  return tool === "AskUserQuestion" && silent(state) && !pyTruthy(dictOrEmpty(state["blokady"])["pytania"]);
}

/**
 * PreToolUse agenta głównego: zasada po przejściu w czat-off (raz), bez odmów; pierwszy tekst
 * zamyka okno odpowiedzi.
 */
function onTool(event: PyDict, store: ChatStore, session: string, deps: ChatDeps): { context: string; deny: string } {
  const result = { context: "", deny: "" };
  if (subagent(deps.env, event)) return result;
  const transcript = pyStr(pyTruthy(event["transcript_path"]) ? event["transcript_path"] : "");
  const state = store.load(session);
  const work = lazyMapping(state["praca"]);
  if (!silent(state) && !pyTruthy(work("wlaczona")) && !pyTruthy(dictOrEmpty(state["chat"])["context_pending"])) return result;
  store.lock(() => {
    const current = store.load(session);
    const modeBefore = chat(current)["mode"];
    const before = pythonDumps(current["chat"] as PyValue, true);
    syncWithWork(current, transcript, deps);
    const chatState = chat(current);
    result.context = popContext(current, session, transcript, deps);
    if (chatState["mode"] === MODE_OFF) {
      const piece = segment(entries(transcript, WINDOW_TOOL), chatState["tool_mark"] as string | null, true);
      if (piece.last_text) chatState["tool_mark"] = piece.last;
    }
    saveIfChanged(store, current, before, modeBefore);
  });
  return result;
}

/**
 * Stop: tekst końcowy w ciszy daje `block` z komunikatem klasyfikatora (tura wznawia się), bez
 * limitu.
 */
function onStop(event: PyDict, store: ChatStore, session: string, deps: ChatDeps): PyDict | null {
  if (subagent(deps.env, event)) return null;
  const transcript = pyStr(pyTruthy(event["transcript_path"]) ? event["transcript_path"] : "");
  const list = entries(transcript, WINDOW_STOP);
  return store.lock(() => {
    const state = store.load(session);
    const modeBefore = chat(state)["mode"];
    const before = pythonDumps(state["chat"] as PyValue, true);
    syncWithWork(state, transcript, deps);
    const current = chat(state);
    let result: PyDict | null = null;
    const freeStop = pyTruthy(current["stop_free_once"]) && !pyTruthy(dictOrEmpty(state["praca"])["wlaczona"]);
    current["stop_free_once"] = false;
    if (enforced(state)) {
      const piece = segment(list, current["mark"] as string | null);
      current["mark"] = piece.last;
      current["tool_mark"] = piece.last;
      if (pythonStrip(piece.final) !== "" && !freeStop && !replyWindowOpen(current, deps)) {
        current["violations"] = integer(current["violations"]) + 1;
        log(store, session, "czat-naruszenie", `naruszenie ${pyStr(current["violations"])}: tekst końcowy tury w ciszy`);
        result = { decision: "block", reason: routeNotice(deps.notice, "work_mode.chat.stop_violation", { label: LABEL }) };
      } else if (workFinished(state, deps) && current["source"] !== "command" && !pyTruthy(dictOrEmpty(state["praca"])["wlaczona"])) {
        setMode(state, MODE_ON, "koniec-pracy", "", deps);
        current["work_seen"] = false;
      }
      closeReplyWindow(current);
    }
    saveIfChanged(store, state, before, modeBefore);
    return result;
  });
}

export {
  LABEL, MODE_ON, MODE_OFF, REPORT_NAME, DEFAULT_REPLY_WINDOW_S, WINDOW_STOP, WINDOW_TOOL, REPORT_VIEW_LINES, GATE_NAME, REPLY_WINDOW_MAX_S,
  config, ruleText, notDelivered, empty, chat, silent, subagent, enforced, sessionStart, statusLine, sessionDir, gateData, gateDir, publishGate,
  reportPath, reportView, setMode, command, workStarted, workStopped, syncWithWork, workFinished, popContext, sessionContext, entries,
  lastUuid, operatorMessage, segment, replyWindowOpen, closeReplyWindow, answerClosesWindow, afterCommands, operatorMessageEvent,
  questionAllowed, onTool, onStop,
};
export type { ChatStore, ChatEvidence, ChatDeps, ChatConfig, ChatSegment };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
