// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/loop-guard.
//
// Odpowiedzialność: moduł realizuje wykrywacz pętli w pracy ciągłej agenta głównego. Sygnały
// wyznaczane są bez udziału modelu, na podstawie wywołań narzędzi oraz odbić zdarzenia zakończenia,
// a próg zgłoszenia nie przerywa trybu pracy ciągłej.
//
// Zależności: biblioteki standardowe node:crypto i node:fs oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync, renameSync, writeFileSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import { isDict, pyStr, pyTruthy, readTextReplacing } from "../gate/python.ts";
import { pythonStrip } from "../python-format.ts";
import { joinPath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { incrementCost, transcriptSize } from "./cost.ts";
import type { CostDeps } from "./cost.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { PythonFloat, deepCopy, parsePythonJson, pyFloat, pyNumber, pythonDumps, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { formatFixed } from "./rules-text.ts";
import { nativeToolName } from "./tool-equivalents.ts";
import { AttributeFailure, emptyCost, teraz } from "./state.ts";

const LOOP = defineGroup("LOOP", { CONFIG: { kind: "optional" } });

const ID_ISSUES = "k1";
const REPORT_NAME = "petla-raport.md";
const S6_STEP_TOKENS = 100_000;
const REPORT_ORDER_LIMIT = 600;
const CONTEXT_TAIL_BYTES = 256 * 1024;
const SIGNALS = ["s1", "s1b", "s2", "s3", "s4", "s5", "s6"];

const DEFAULT: PyDict = {
  version: 1,
  history: 50,
  s1_repeat: { warn: 3, stop: 6 },
  s1b_cycle: { warn: 4, stop: 6, lengths: [2, 3] },
  s2_calls_without_write: { warn: 40, stop: 100 },
  s3_usd_without_result: { warn: new PythonFloat(3), stop: new PythonFloat(8) },
  s4_minutes_since_point: { warn: 20, case: 45 },
  s5_stop_blocks: { warn: 5, stop: 10 },
  s6_context_tokens: { warn: 400000, compact: 600000 },
  exempt_tools: ["Monitor", "TaskOutput"],
};

const OUTSIDE_PROJECT = pythonRegex(String.raw`(?:^|/)(?:work|\.claude|node_modules|__pycache__|\.git)(?:/|$)|^/tmp/|/tmp/[^/]+$`);
const WRITE_BASH = pythonRegex(
  String.raw`(?:^|[;&|(]\s*)(?:git\s+(?:commit|apply|am|merge)\b|sed\s+-i|patch\b|mv\b|cp\b|tee\b|install\b|touch\b|mkdir\b)` +
    String.raw`|(?<![0-9&])>>?\s*(?!/dev/null|&)[^\s&|;)]`,
);
const SLEEP_WORD = pythonRegex(String.raw`\bsleep\b`);
const ISSUE_PREFIX = pythonRegex(`^\\s*${ID_ISSUES}\\b`, { ignoreCase: true });

interface LoopDeps {
  readonly notice: NoticeDeps;
  readonly clock: Clock;
  readonly env: EnvSource;
  readonly codeDirectory: string;
  readonly cost: CostDeps;
  readonly sessionDir: (sessionId: string) => string;
  readonly pid: number;
}

interface LoopResult {
  kontekst: string;
  komunikat: string;
  odmowa: string;
  zmiana: boolean;
  stop: string;
}

const text = (deps: LoopDeps, key: string, values: Record<string, string | number> = {}): string => deps.notice.messages.text(key, values);
const route = (deps: LoopDeps, key: string, values: Record<string, string | number> = {}): string => routeNotice(deps.notice, key, values);
const nowSeconds = (deps: LoopDeps): number => deps.clock.now() / 1000;
const dictOf = (value: PyValue | undefined): PyDict => (value !== undefined && isDict(value) ? (value as PyDict) : {});
const numberOf = (value: PyValue | undefined): number => (value === null || value === undefined ? 0 : pyNumber(value));
const money = (value: number): string => formatFixed(value, 2).replace(".", ",");

function signalName(deps: LoopDeps, signal: string): string {
  return SIGNALS.includes(signal) ? text(deps, `work_mode.loop.signal.${signal}`) : signal;
}

/**
 * Wyznacza progi wykrywacza pętli z pliku konfiguracji, stosując wartości domyślne i pomijając
 * wartości o typie niezgodnym z wartością domyślną.
 *
 * @param deps Zależności wykrywacza pętli dostarczające środowisko oraz katalog kodu produktu.
 * @returns Słownik progów wykrywacza pętli.
 */
function configuration(deps: LoopDeps): PyDict {
  const result = deepCopy(DEFAULT);
  const file = readGroup(LOOP, deps.env).CONFIG || joinPath(deps.codeDirectory, "loop.json");
  try {
    const data = parsePythonJson(readTextReplacing(file));
    if (!isDict(data)) throw new AttributeFailure("object has no attribute 'items'");
    for (const [key, value] of Object.entries(data as PyDict)) {
      if (!Object.hasOwn(result, key) || !sameType(value, result[key])) continue;
      if (isDict(value)) {
        for (const [name, item] of Object.entries(value as PyDict)) {
          if (typeof item === "number" || typeof item === "boolean" || item instanceof PythonFloat || Array.isArray(item)) setKey(result[key] as PyDict, name, item);
        }
      } else {
        setKey(result, key, value);
      }
    }
  } catch (failure) {
    const failureName = (failure as Error).name;
    const handled = failure instanceof AttributeFailure || ["JSONDecodeError", "UnicodeDecodeError", "ValueError"].includes(failureName);
    const system = failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string";
    if (!handled && !system) throw failure;
  }
  return result;
}

// Typy są porównywane jak `type(a) is type(b)`: wartość logiczna nie jest liczbą całkowitą, a
// liczba zmiennoprzecinkowa nie jest całkowitą.
function sameType(left: PyValue, right: PyValue | undefined): boolean {
  const kind = (value: PyValue | undefined): string => {
    if (value === null || value === undefined) return "none";
    if (typeof value === "boolean") return "bool";
    if (value instanceof PythonFloat) return "float";
    if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
    if (typeof value === "string") return "str";
    return Array.isArray(value) ? "list" : "dict";
  };
  return kind(left) === kind(right);
}

function empty(): PyDict {
  return {
    history: [],
    calls: 0,
    stops: 0,
    usd: new PythonFloat(0),
    since: null,
    point_at: null,
    points: 0,
    warned: [],
    stopped: null,
    case: null,
    case_s4: null,
  };
}

/** Stan pętli w stanie sesji; brakujące klucze są uzupełniane wartościami początkowymi. */
function loopState(state: PyDict): PyDict {
  if (!Object.hasOwn(state, "loop")) setKey(state, "loop", empty());
  const result = state["loop"] as PyDict;
  for (const [key, value] of Object.entries(empty())) if (!Object.hasOwn(result, key)) setKey(result, key, deepCopy(value));
  return result;
}

/**
 * Sygnały liczą się przy pracy ciągłej, także po zgłoszeniu, gdy odmawiana jest powtórka
 * wywołania.
 */
function active(state: PyDict): boolean {
  return pyTruthy(dictOf(state["praca"])["wlaczona"]) || pyTruthy(dictOf(state["loop"])["stopped"]);
}

function reset(deps: LoopDeps, state: PyDict): void {
  const loop = loopState(state);
  setKey(loop, "history", []);
  setKey(loop, "calls", 0);
  setKey(loop, "stops", 0);
  setKey(loop, "usd", new PythonFloat(0));
  setKey(loop, "since", pyFloat(nowSeconds(deps)));
  setKey(loop, "warned", []);
}

function digest(name: string, input: PyValue | undefined): string {
  const canonical = pythonDumps(isDict(input) ? (input as PyDict) : {}, true, false);
  return createHash("sha1").update(`${name}\n${canonical}`, "utf8").digest("hex").slice(0, 16);
}

/**
 * Czy wywołanie zmienia pliki projektu; zapisy w `work/` i w plikach tymczasowych liczników nie
 * zerują.
 */
function writesProject(rawName: string, input: PyDict): boolean {
  const name = nativeToolName(rawName);
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(name)) {
    const path = pyStr(pyTruthy(input["file_path"]) ? input["file_path"] : pyTruthy(input["notebook_path"]) ? input["notebook_path"] : "");
    return path !== "" && !OUTSIDE_PROJECT.test(path);
  }
  if (name === "Bash") {
    const command = pyTruthy(input["command"]) ? pyStr(input["command"]) : "";
    const lastTarget = (pythonStrip(command.split(">").at(-1) as string).split(" ")[0] as string) || "x";
    return WRITE_BASH.test(command) && !OUTSIDE_PROJECT.test(lastTarget);
  }
  return false;
}

function completedPoints(state: PyDict): number {
  const evidence = dictOf(state["praca"])["dowod"];
  if (!isDict(evidence) || !pyTruthy(Object.hasOwn(evidence as PyDict, "aktywny") ? (evidence as PyDict)["aktywny"] : true)) return 0;
  const points = (evidence as PyDict)["punkty"];
  const list = Array.isArray(points) ? points : [];
  return list.filter((point) => ["zaliczony", "zaakceptowany"].includes(pyStr(dictOf(point as PyValue)["stan"] ?? null))).length;
}

function planActive(state: PyDict): boolean {
  const evidence = dictOf(state["praca"])["dowod"];
  return isDict(evidence) && pyTruthy((evidence as PyDict)["aktywny"]) && (evidence as PyDict)["etap"] !== "plan";
}

/**
 * Największa liczba kolejnych powtórzeń wzorca o podanej długości na końcu historii. Funkcja pomija wzorce
 * jednorodne, ponieważ powtórzenia jednego wywołania zgłasza sygnał `s1_repeat`.
 */
function cycle(history: readonly string[], lengths: readonly PyValue[]): number {
  let longestRun = 0;
  for (const raw of lengths) {
    const n = numberOf(raw);
    if (history.length < 2 * n) continue;
    const pattern = history.slice(history.length - n);
    if (new Set(pattern).size < 2) continue;
    let count = 1;
    let index = history.length - 2 * n;
    while (index >= 0 && pattern.every((item, offset) => history[index + offset] === item)) {
      count++;
      index -= n;
    }
    longestRun = Math.max(longestRun, count);
  }
  return longestRun;
}

function pythonInt(value: PyValue | undefined): number {
  if (!pyTruthy(value)) return 0;
  if (typeof value === "string") {
    const trimmed = pythonStrip(value);
    if (!/^[+-]?\d+(?:_\d+)*$/.test(trimmed)) throw new Error(`invalid literal for int() with base 10: '${value}'`);
    return Number(trimmed.replaceAll("_", ""));
  }
  if (typeof value === "number" || typeof value === "boolean" || value instanceof PythonFloat) return Math.trunc(pyNumber(value));
  throw new TypeError("int() argument must be a string, a bytes-like object or a real number");
}

/** Rozmiar kontekstu ostatniej odpowiedzi asystenta; czyta tylko koniec pliku transkryptu. */
function contextSize(transcript: string): number {
  let lines: Buffer[];
  try {
    const descriptor = openSync(transcript, "r");
    try {
      const size = fstatSync(descriptor).size;
      const start = Math.max(0, size - CONTEXT_TAIL_BYTES);
      const buffer = Buffer.alloc(size - start);
      let read = 0;
      while (read < buffer.length) {
        const count = readSync(descriptor, buffer, read, buffer.length - read, start + read);
        if (count === 0) break;
        read += count;
      }
      const data = buffer.subarray(0, read);
      lines = [];
      let from = 0;
      for (;;) {
        const index = data.indexOf(0x0a, from);
        if (index < 0) break;
        lines.push(data.subarray(from, index));
        from = index + 1;
      }
      lines.push(data.subarray(from));
    } finally {
      closeSync(descriptor);
    }
  } catch (failure) {
    if (failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string") return 0;
    throw failure;
  }
  for (const raw of lines.reverse()) {
    if (!raw.includes('"assistant"') || !raw.includes('"usage"')) continue;
    let entry: PyValue;
    try {
      entry = parsePythonJson(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    } catch {
      continue;
    }
    if (!isDict(entry)) throw new AttributeFailure("object has no attribute 'get'");
    const record = entry as PyDict;
    if (record["type"] !== "assistant" || pyTruthy(record["isSidechain"])) continue;
    const message = pyTruthy(record["message"]) ? record["message"] : {};
    if (!isDict(message)) throw new AttributeFailure("object has no attribute 'get'");
    const usageValue = (message as PyDict)["usage"];
    const usage = pyTruthy(usageValue) ? usageValue : {};
    if (!isDict(usage)) throw new AttributeFailure("object has no attribute 'get'");
    return ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].reduce((sum, key) => sum + pythonInt((usage as PyDict)[key]), 0);
  }
  return 0;
}

/** Przyrost kosztu od ostatniego odczytu; licznik kosztu jest wspólny z budżetem pracy. */
function costIncrease(deps: LoopDeps, state: PyDict, transcript: string): number {
  if (!transcript) return 0;
  if (!Object.hasOwn(state, "cost")) setKey(state, "cost", emptyCost());
  const cost = state["cost"] as PyDict;
  const offsets = cost["offsets"] as PyDict;
  if (!Object.hasOwn(offsets, transcript)) {
    setKey(offsets, transcript, transcriptSize(transcript));
    return 0;
  }
  return numberOf(incrementCost(deps.cost, transcript, cost)["usd"]);
}

function emptyResult(): LoopResult {
  return { kontekst: "", komunikat: "", odmowa: "", zmiana: false, stop: "" };
}

function joinLines(...items: string[]): string {
  return items.filter((item) => item).join("\n");
}

function remark(deps: LoopDeps, loop: PyDict, result: LoopResult, signal: string, detail: string): void {
  const warned = loop["warned"] as string[];
  if (warned.includes(signal)) return;
  warned.push(signal);
  result.zmiana = true;
  result.kontekst = joinLines(result.kontekst, text(deps, "work_mode.loop.warning", { signal: signal.toUpperCase(), name: signalName(deps, signal), detail }));
}

function report(deps: LoopDeps, state: PyDict, sessionId: string, signal: string, description: string): string {
  const loop = loopState(state);
  const work = dictOf(state["praca"]);
  const order = pyTruthy(work["zlecenie"]) ? pyStr(work["zlecenie"]) : pyTruthy(dictOf(loop["stopped"])["zlecenie"]) ? pyStr(dictOf(loop["stopped"])["zlecenie"]) : "-";
  return text(deps, "work_mode.loop.report", {
    session: Array.from(String(sessionId)).slice(0, 8).join(""),
    case: ID_ISSUES,
    time: teraz(deps.clock),
    signal: signal.toUpperCase(),
    name: signalName(deps, signal),
    detail: description,
    calls: numberOf(loop["calls"]),
    stops: numberOf(loop["stops"]),
    cost: money(numberOf(loop["usd"])),
    order: Array.from(pythonStrip(order)).slice(0, REPORT_ORDER_LIMIT).join(""),
  });
}

/**
 * Zgłoszenie pętli: raport, sprawa `k1` i kontekst dla modelu; tryb pracy ciągłej trwa, a `stop`
 * w wyniku jest tylko sygnałem zgłoszenia.
 */
function stopLoop(deps: LoopDeps, state: PyDict, result: LoopResult, sessionId: string, signal: string, description: string, callDigest = ""): void {
  const loop = loopState(state);
  const work = dictOf(state["praca"]);
  setKey(loop, "stopped", {
    signal,
    at: pyFloat(nowSeconds(deps)),
    hash: callDigest,
    zlecenie: pyTruthy(work["zlecenie"]) ? (work["zlecenie"] as PyValue) : "",
    bylo_wlaczone: pyTruthy(work["wlaczona"]),
  });
  const directory = deps.sessionDir(String(sessionId));
  let path = directory ? joinPath(directory, REPORT_NAME) : "";
  if (path) {
    const temporary = `${path}.${deps.pid}.nowy`;
    try {
      writeFileSync(temporary, report(deps, state, sessionId, signal, description), "utf8");
      renameSync(temporary, path);
    } catch (failure) {
      if (!(failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string")) throw failure;
      path = "";
    }
  }
  setKey(loop, "case", { id: ID_ISSUES, kind: "loop", status: "pending", created_at: teraz(deps.clock), summary: `${signal.toUpperCase()}: ${description}`, report: path });
  result.zmiana = true;
  result.stop = signal;
  result.komunikat = text(deps, "work_mode.loop.alert_official", { case: ID_ISSUES, signal: signal.toUpperCase(), name: signalName(deps, signal), detail: description, report: REPORT_NAME });
  result.kontekst = route(deps, "work_mode.loop.alert_model", { signal: signal.toUpperCase(), detail: description });
}

/**
 * Sygnały `s3_usd_without_result`, `s4_minutes_since_point` i `s6_context_tokens` oraz wyzerowanie liczników po
 * zaliczonym punkcie; funkcja jest wspólna dla narzędzia i hooka Stop.
 */
function common(deps: LoopDeps, state: PyDict, transcript: string, result: LoopResult, sessionId: string, config: PyDict, now: number): void {
  const loop = loopState(state);
  const completed = completedPoints(state);
  if (completed > numberOf(loop["points"])) {
    setKey(loop, "points", completed);
    setKey(loop, "point_at", pyFloat(now));
    reset(deps, state);
    result.zmiana = true;
  }
  if (loop["since"] === null) {
    setKey(loop, "since", pyFloat(now));
    result.zmiana = true;
  }
  const increase = costIncrease(deps, state, transcript);
  if (increase) {
    setKey(loop, "usd", pyFloat(numberOf(loop["usd"]) + increase));
    result.zmiana = true;
  }
  const s3 = dictOf(config["s3_usd_without_result"]);
  if (numberOf(loop["usd"]) >= numberOf(s3["stop"])) {
    stopLoop(deps, state, result, sessionId, "s3", text(deps, "work_mode.loop.detail_s3_alert", { cost: money(numberOf(loop["usd"])) }));
    return;
  }
  if (numberOf(loop["usd"]) >= numberOf(s3["warn"])) remark(deps, loop, result, "s3", text(deps, "work_mode.loop.detail_s3_warn", { cost: money(numberOf(loop["usd"])) }));
  if (planActive(state)) {
    const from = pyTruthy(loop["point_at"]) ? numberOf(loop["point_at"]) : pyTruthy(loop["since"]) ? numberOf(loop["since"]) : now;
    const minutes = (now - from) / 60;
    const s4 = dictOf(config["s4_minutes_since_point"]);
    if (minutes >= numberOf(s4["case"]) && !pyTruthy(loop["case_s4"])) {
      setKey(loop, "case_s4", { id: ID_ISSUES, kind: "loop", status: "pending", created_at: teraz(deps.clock), summary: text(deps, "work_mode.loop.detail_s4_case", { minutes: Math.trunc(minutes) }) });
      result.zmiana = true;
      result.komunikat = joinLines(result.komunikat, text(deps, "work_mode.loop.detail_s4_official", { minutes: Math.trunc(minutes), case: ID_ISSUES }));
    } else if (minutes >= numberOf(s4["warn"])) {
      remark(deps, loop, result, "s4", text(deps, "work_mode.loop.detail_s4_warn", { minutes: Math.trunc(minutes) }));
    }
  }
  const size = transcript ? contextSize(transcript) : 0;
  const s6 = dictOf(config["s6_context_tokens"]);
  const step = Math.floor(size / S6_STEP_TOKENS);
  if (size >= numberOf(s6["warn"]) && step > Math.trunc(numberOf(loop["s6_step"]))) {
    setKey(loop, "s6_step", step);
    result.zmiana = true;
    let detail: string;
    if (size >= numberOf(s6["compact"])) {
      result.komunikat = joinLines(result.komunikat, text(deps, "work_mode.loop.context_compact_official", { tokens: Math.floor(size / 1000) }));
      detail = text(deps, "work_mode.loop.context_compact_warn", { tokens: Math.floor(size / 1000) });
    } else {
      detail = text(deps, "work_mode.loop.context_warn", { tokens: Math.floor(size / 1000) });
    }
    setKey(loop, "warned", (loop["warned"] as string[]).filter((item) => item !== "s6"));
    remark(deps, loop, result, "s6", detail);
  }
}

/**
 * Zdarzenie PreToolUse agenta głównego; stan modyfikowany w miejscu, a jego zapis należy do
 * wywołującego.
 */
function atTool(deps: LoopDeps, state: PyDict, rawName: string, input: PyValue, transcript: string, sessionId: string, now?: number): LoopResult {
  const result = emptyResult();
  if (!active(state)) return result;
  const moment = now !== undefined ? now : nowSeconds(deps);
  const config = configuration(deps);
  const loop = loopState(state);
  const data = isDict(input) ? (input as PyDict) : {};
  const current = digest(rawName, data);
  if (pyTruthy(loop["stopped"])) {
    const stopped = loop["stopped"] as PyDict;
    if (stopped["hash"] === current) result.odmowa = route(deps, "work_mode.loop.repeat_denied", { case: ID_ISSUES, signal: pyStr(stopped["signal"]).toUpperCase() });
    return result;
  }
  if (writesProject(rawName, data)) {
    reset(deps, state);
    return { ...result, zmiana: true };
  }
  common(deps, state, transcript, result, sessionId, config, moment);
  if (result.stop) return result;
  const exempt = (config["exempt_tools"] as string[]).includes(rawName) || (rawName === "Bash" && SLEEP_WORD.test(pyTruthy(data["command"]) ? pyStr(data["command"]) : ""));
  setKey(loop, "calls", numberOf(loop["calls"]) + 1);
  result.zmiana = true;
  if (!exempt) {
    const history = [...(loop["history"] as string[]), current].slice(-Math.trunc(numberOf(config["history"])));
    setKey(loop, "history", history);
    const s1 = dictOf(config["s1_repeat"]);
    const count = history.slice(-Math.trunc(numberOf(s1["stop"]))).filter((item) => item === current).length;
    if (count >= numberOf(s1["stop"])) {
      stopLoop(deps, state, result, sessionId, "s1", text(deps, "work_mode.loop.detail_s1_alert", { tool: rawName, count }), current);
      result.odmowa = route(deps, "work_mode.loop.repeat_call_denied", { tool: rawName, count });
      return result;
    }
    if (count >= numberOf(s1["warn"])) remark(deps, loop, result, "s1", text(deps, "work_mode.loop.detail_s1_warn", { tool: rawName, count }));
    const s1b = dictOf(config["s1b_cycle"]);
    const repeats = cycle(history, (s1b["lengths"] as PyValue[]) ?? []);
    if (repeats >= numberOf(s1b["stop"])) {
      stopLoop(deps, state, result, sessionId, "s1b", text(deps, "work_mode.loop.detail_s1b_alert", { count: repeats }), current);
      result.odmowa = route(deps, "work_mode.loop.cycle_denied", { count: repeats });
      return result;
    }
    if (repeats >= numberOf(s1b["warn"])) remark(deps, loop, result, "s1b", text(deps, "work_mode.loop.detail_s1b_warn", { count: repeats }));
  }
  const s2 = dictOf(config["s2_calls_without_write"]);
  if (numberOf(loop["calls"]) >= numberOf(s2["stop"])) {
    stopLoop(deps, state, result, sessionId, "s2", text(deps, "work_mode.loop.detail_s2_alert", { count: numberOf(loop["calls"]) }));
  } else if (numberOf(loop["calls"]) >= numberOf(s2["warn"])) {
    remark(deps, loop, result, "s2", text(deps, "work_mode.loop.detail_s2_warn", { count: numberOf(loop["calls"]) }));
  }
  return result;
}

/** Zdarzenie Stop agenta głównego w pracy ciągłej: sygnał `s5_stop_blocks` i sygnały wspólne. */
function atStage(deps: LoopDeps, state: PyDict, transcript: string, sessionId: string, now?: number): LoopResult {
  const result = emptyResult();
  if (!pyTruthy(dictOf(state["praca"])["wlaczona"]) || pyTruthy(loopState(state)["stopped"])) return result;
  const moment = now !== undefined ? now : nowSeconds(deps);
  const config = configuration(deps);
  const loop = loopState(state);
  common(deps, state, transcript, result, sessionId, config, moment);
  if (result.stop) return result;
  setKey(loop, "stops", numberOf(loop["stops"]) + 1);
  result.zmiana = true;
  const s5 = dictOf(config["s5_stop_blocks"]);
  if (numberOf(loop["stops"]) >= numberOf(s5["stop"])) stopLoop(deps, state, result, sessionId, "s5", text(deps, "work_mode.loop.detail_s5_alert", { count: numberOf(loop["stops"]) }));
  else if (numberOf(loop["stops"]) >= numberOf(s5["warn"])) remark(deps, loop, result, "s5", text(deps, "work_mode.loop.detail_s5_warn", { count: numberOf(loop["stops"]) }));
  return result;
}

/**
 * Zwykła wiadomość Danaco Official zeruje liczniki bez zamykania sprawy; zwraca, czy coś
 * zmieniono.
 */
function messageDanacoOfficial(deps: LoopDeps, state: PyDict): boolean {
  const loop = state["loop"];
  if (!pyTruthy(loop)) return false;
  const data = loop as PyDict;
  if (!(pyTruthy(data["calls"]) || pyTruthy(data["stops"]) || pyTruthy(data["history"]) || pyTruthy(data["usd"]))) return false;
  reset(deps, state);
  return true;
}

function pendingIssue(state: PyDict): PyDict | null {
  const loop = dictOf(state["loop"]);
  for (const key of ["case", "case_s4"]) {
    const item = loop[key];
    if (isDict(item) && (item as PyDict)["status"] === "pending") return item as PyDict;
  }
  return null;
}

function isIssue(state: PyDict, argument: string): boolean {
  return pendingIssue(state) !== null && ISSUE_PREFIX.test(argument || "");
}

/**
 * Rozstrzyga sprawę wykrywacza pętli. Przyjęcie sprawy zeruje liczniki i zamyka sprawę, natomiast
 * jej odrzucenie wyłącza tryb pracy ciągłej na polecenie Danaco Official.
 *
 * @param deps Zależności wykrywacza pętli.
 * @param state Stan sesji modyfikowany w miejscu.
 * @param accept Znacznik przyjęcia sprawy.
 * @param _argument Argument polecenia, pomijany przy rozstrzygnięciu.
 * @returns Komunikat do prezentacji informujący o przyjęciu albo odrzuceniu sprawy.
 */
function resolve(deps: LoopDeps, state: PyDict, accept: boolean, _argument = ""): string {
  const loop = loopState(state);
  for (const key of ["case", "case_s4"]) {
    const item = loop[key];
    if (isDict(item) && (item as PyDict)["status"] === "pending") {
      setKey(item as PyDict, "status", accept ? "accepted" : "rejected");
      setKey(item as PyDict, "resolved_at", teraz(deps.clock));
    }
  }
  reset(deps, state);
  setKey(loop, "stopped", null);
  setKey(loop, "case_s4", null);
  setKey(loop, "point_at", pyFloat(nowSeconds(deps)));
  if (!accept) {
    const work = dictOf(state["praca"]);
    setKey(work, "wlaczona", false);
    setKey(work, "oddania", 0);
    return text(deps, "work_mode.loop.case_rejected", { case: ID_ISSUES, report: REPORT_NAME });
  }
  return text(deps, "work_mode.loop.case_accepted", { case: ID_ISSUES });
}

export {
  LOOP, ID_ISSUES, REPORT_NAME, S6_STEP_TOKENS, DEFAULT, configuration, empty, loopState, active, reset, digest, writesProject, contextSize, report, atTool,
  atStage, messageDanacoOfficial, pendingIssue, isIssue, resolve,
};
export type { LoopDeps, LoopResult };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
