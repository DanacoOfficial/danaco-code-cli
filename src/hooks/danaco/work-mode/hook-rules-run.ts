// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/hook-rules-run.
//
// Odpowiedzialność: moduł wykonuje ocenę reguł własnych przy zdarzeniu oraz zapisuje stan wykonania
// w katalogu stanu. Przekroczenie budżetu czasu sprawdzane jest wyłącznie między regułami,
// ponieważ ocena pojedynczej reguły nie jest przerywana.
//
// Zależności: biblioteki standardowe node:child_process i node:fs, moduł python-regex oraz moduły
// pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, closeSync, mkdirSync, openSync, renameSync, statSync, writeFileSync } from "node:fs";
import { PythonRegexError } from "../python-regex.ts";
import { isDict, pyStr, pyTruthy, readText } from "../gate/python.ts";
import { pythonStrip } from "../python-format.ts";
import { joinPath } from "../python-path.ts";
import { tagged } from "./notice.ts";
import { PythonFloat, deepCopy, parsePythonJson, pyFloat, pyNumber, pythonDumps, pythonDumpsIndented, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { readChars } from "./python-io.ts";
import { FloatConversionError, floatOf } from "./rules-deps.ts";
import { formatFixed } from "./rules-text.ts";
import {
  ErrorDocument, ExceededTime, Facts, FORMAT, HOOK_RULES, MAX_CONTEXT, evaluateConditions as evaluateConditionsHook, MAX_LOCKS_STOP, MAX_LOG_B, MAX_OUTPUT_RUN, MAX_SIZE_B, POWER, SET_INPUT_ALLOWED, TIME_MARGIN_S, accountName,
  allowedActions, budgetSeconds, dictOf, fromIso, getKey, hide, hookLimit, isIntValue, isStr, listOf, matchRule, noticeText, nowIso, nowSeconds, protectedReason,
  renderLabel, route, rulesFile, serverName, stateDirectory,
} from "./hook-rules-core.ts";
import type { HookRulesDeps } from "./hook-rules-core.ts";
import { readGroup } from "../../../config/index.ts";

/**
 * Wynik uruchomienia programu: kod wyjścia, wyjście standardowe i znacznik przekroczenia czasu
 * albo błędu systemu.
 */
interface RunOutcome {
  status: number | null;
  stdout: Buffer;
  timedOut: boolean;
  failed: boolean;
}

/** Uruchamianie programów akcji `run`; w testach można podstawić własną implementację. */
interface ProcessRunner {
  run(argv: readonly string[], env: Record<string, string>, timeoutSeconds: number): RunOutcome;
  startDetached(argv: readonly string[], env: Record<string, string>): boolean;
}

const systemRunner: ProcessRunner = {
  run(argv, env, timeoutSeconds) {
    const result = spawnSync(argv[0] as string, argv.slice(1), { env, stdio: ["ignore", "pipe", "pipe"], timeout: Math.round(timeoutSeconds * 1000), maxBuffer: 64 * 1024 * 1024 });
    if (result.error !== undefined) {
      const code = (result.error as NodeJS.ErrnoException).code;
      return { status: null, stdout: Buffer.alloc(0), timedOut: code === "ETIMEDOUT", failed: code !== "ETIMEDOUT" };
    }
    return { status: result.status, stdout: result.stdout, timedOut: false, failed: false };
  },
  startDetached(argv, env) {
    try {
      const child = spawn(argv[0] as string, argv.slice(1), { env, stdio: "ignore", detached: true });
      child.on("error", () => undefined);
      child.unref();
      return true;
    } catch {
      return false;
    }
  },
};

class RuleResult {
  decision: string | null = null;
  reason = "";
  decidingRule: string | null = null;
  contexts: string[] = [];
  messages: string[] = [];
  hits: PyDict[] = [];
  error: string | null = null;
  inputSet: PyDict = {};

  isEmpty(): boolean {
    return this.decision === null && this.contexts.length === 0 && this.messages.length === 0 && Object.keys(this.inputSet).length === 0;
  }
}

/** Nazwa konta o podanym identyfikatorze z bazy kont systemu albo null. */
function lookupUserName(uid: number): string | null {
  const result = spawnSync("getent", ["passwd", String(uid)], { encoding: "utf8" });
  if (result.error !== undefined || result.status !== 0) return null;
  return result.stdout.split(":")[0] || null;
}

function toInt(value: PyValue | undefined): number {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") return Math.trunc(value);
  if (value instanceof PythonFloat) {
    if (!Number.isFinite(value.value)) throw new FloatConversionError("cannot convert float to integer");
    return Math.trunc(value.value);
  }
  if (typeof value === "string") {
    const text = pythonStrip(value);
    if (!/^[+-]?\d+(?:_\d+)*$/.test(text)) throw new FloatConversionError(`invalid literal for int() with base 10: '${value}'`);
    return Number(text.replaceAll("_", ""));
  }
  throw new TypeError("int() argument must be a string, a bytes-like object or a real number");
}

function osErrorText(failure: unknown): string {
  const error = failure as NodeJS.ErrnoException;
  const table: Record<string, [number, string]> = {
    ENOENT: [2, "No such file or directory"], EACCES: [13, "Permission denied"], EISDIR: [21, "Is a directory"], ENOTDIR: [20, "Not a directory"],
    EEXIST: [17, "File exists"], EPERM: [1, "Operation not permitted"], ELOOP: [40, "Too many levels of symbolic links"],
  };
  const [number, text] = table[error.code ?? ""] ?? [0, error.message];
  return error.path ? `[Errno ${number}] ${text}: '${error.path}'` : `[Errno ${number}] ${text}`;
}

function isOsError(failure: unknown): boolean {
  return failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string";
}

function isValueError(failure: unknown): boolean {
  const name = failure instanceof Error ? failure.name : "";
  return ["JSONDecodeError", "ValueError", "UnicodeDecodeError", "PythonDecodeError"].includes(name);
}

/**
 * Stan wykonania reguł: dziennik trafień, liczniki, autowyłączenia, powiadomienia i zwolnienia
 * sesji.
 */
class RuleState {
  readonly deps: HookRulesDeps;
  readonly directory: string;

  constructor(deps: HookRulesDeps, directory?: string) {
    this.deps = deps;
    this.directory = directory || stateDirectory(deps);
  }

  path(name: string): string {
    return joinPath(this.directory, name);
  }

  read(name: string, fallback: PyValue): PyValue {
    try {
      return parsePythonJson(readText(this.path(name)));
    } catch (failure) {
      if (isOsError(failure) || isValueError(failure)) return fallback;
      throw failure;
    }
  }

  /**
   * Wyłącznik awaryjny jest wiążący tylko wtedy, gdy plik należy do użytkownika root, bo konto
   * sesji nie może nim wyłączać reguł.
   */
  killSwitch(): boolean {
    try {
      if (statSync(this.path("kill-switch.json")).uid !== 0 && !readGroup(HOOK_RULES, this.deps.rules.env).TRUST_STATE) return false;
    } catch (failure) {
      if (isOsError(failure)) return false;
      throw failure;
    }
    const data = this.read("kill-switch.json", {});
    return isDict(data) && pyTruthy((data as PyDict)["active"]);
  }

  disabled(): Set<string> {
    const data = this.read("auto-disabled.json", {});
    if (Array.isArray(data)) return new Set(data.map((item) => pyStr(item)));
    if (isDict(data)) return new Set(Object.keys(data as PyDict));
    return new Set();
  }

  locked<T>(action: () => T): T {
    mkdirSync(this.directory, { recursive: true });
    return this.deps.lock.exclusive(this.path(".lock"), action);
  }

  write(name: string, data: PyValue): void {
    const full = this.path(name);
    const index = full.lastIndexOf("/");
    const temporary = `${full.slice(0, index)}/.${full.slice(index + 1)}.${this.deps.pid}`;
    writeFileSync(temporary, pythonDumpsIndented(data, 2, false) + "\n", "utf8");
    chmodSync(temporary, 0o664);
    renameSync(temporary, full);
  }

  append(name: string, entry: PyDict): void {
    const path = this.path(name);
    try {
      mkdirSync(this.directory, { recursive: true });
      try {
        if (statSync(path).size > MAX_LOG_B) renameSync(path, path + ".1");
      } catch (failure) {
        if (!isOsError(failure)) throw failure;
      }
      closeSync(openSync(path, "a", 0o664));
      this.deps.lock.exclusive(path, () => appendFileSync(path, pythonDumps(entry, false, false) + "\n", "utf8"));
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }

  notify(entry: PyDict): void {
    this.append("notifications.jsonl", { id: `${formatFixed(nowSeconds(this.deps), 6)}-${this.deps.pid}`, time: nowIso(this.deps), server: serverName(this.deps), ...entry });
  }

  writeHits(entries: PyDict[], errors: Record<string, string>, rules: Record<string, PyDict>, sessionAccount: string): void {
    for (const entry of entries) this.append(`journal-${sessionAccount}.jsonl`, entry);
    if (entries.length === 0 && Object.keys(errors).length === 0) return;
    try {
      this.locked(() => this.updateCounters(entries, errors, rules, sessionAccount));
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }

  private updateCounters(entries: PyDict[], errors: Record<string, string>, rules: Record<string, PyDict>, sessionAccount: string): void {
    const loaded = this.read("counters.json", {});
    const counters: PyDict = isDict(loaded) ? (loaded as PyDict) : {};
    const now = nowSeconds(this.deps);
    const counter = (id: string): PyDict => {
      if (!Object.hasOwn(counters, id)) setKey(counters, id, {});
      return counters[id] as PyDict;
    };
    const bump = (target: PyDict, key: string): void => setKey(target, key, toInt(Object.hasOwn(target, key) ? target[key] : 0) + 1);
    for (const entry of entries) {
      const item = counter(entry["rule"] as string);
      bump(item, "hits");
      const outcome = entry["outcome"];
      if (outcome === "would_block") bump(item, "would_block");
      else if (outcome === "would_set_input") bump(item, "would_set_input");
      else if (outcome === "set_input") bump(item, "set_input");
      setKey(item, "last_hit", entry["time"] as PyValue);
    }
    const newlyDisabled: [string, string, number][] = [];
    for (const [id, kind] of Object.entries(errors)) {
      const item = counter(id);
      const key = kind === "timeout" ? "timeouts" : "errors";
      bump(item, key);
      const rule = Object.hasOwn(rules, id) ? (rules[id] as PyDict) : {};
      const threshold = pyTruthy(rule["auto_disable"]) ? dictOf(rule["auto_disable"]) : {};
      const window = toInt(Object.hasOwn(threshold, "window_min") ? threshold["window_min"] : 60) * 60;
      const recent = listOf(Object.hasOwn(item, `${key}_recent`) ? item[`${key}_recent`] : []);
      const times: PyValue[] = recent.filter((value) => (typeof value === "number" || value instanceof PythonFloat) && pyNumber(value) > now - window);
      times.push(pyFloat(now));
      setKey(item, `${key}_recent`, times.slice(-100));
      const limit = toInt(Object.hasOwn(threshold, key) ? threshold[key] : key === "errors" ? 5 : 3);
      if (times.length >= limit && rule["criticality"] !== "guard") newlyDisabled.push([id, key, times.length]);
    }
    this.write("counters.json", counters);
    if (newlyDisabled.length > 0) {
      const loadedDisabled = this.read("auto-disabled.json", {});
      const disabled: PyDict = Array.isArray(loadedDisabled) ? Object.fromEntries(loadedDisabled.map((item) => [pyStr(item), {}])) : isDict(loadedDisabled) ? (loadedDisabled as PyDict) : {};
      for (const [id, key, count] of newlyDisabled) {
        if (Object.hasOwn(disabled, id)) continue;
        const kind = key === "timeouts" ? route(this.deps, "work_mode.hook_rules.kind_timeout") : route(this.deps, "work_mode.hook_rules.kind_error");
        const reason = route(this.deps, "work_mode.hook_rules.auto_disabled_reason", { count, kind });
        setKey(disabled, id, { since: nowIso(this.deps), reason });
        this.notify({ rule: id, event: "auto-disable", level: "warning", account: sessionAccount, text: route(this.deps, "work_mode.hook_rules.auto_disabled", { id, reason }) });
      }
      this.write("auto-disabled.json", disabled);
    }
  }

  sessionName(session: string): string {
    return Array.from(session.replace(/[^A-Za-z0-9_-]/gu, "_")).slice(0, 80).join("") || "brak";
  }

  session(session: string): PyDict {
    const data = this.read(`sessions/${this.sessionName(session)}.json`, {});
    return isDict(data) ? (data as PyDict) : {};
  }

  writeSession(session: string, data: PyDict): void {
    try {
      mkdirSync(this.path("sessions"), { recursive: true });
      this.write(`sessions/${this.sessionName(session)}.json`, data);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }

  writeLastNotifications(rules: string[]): void {
    try {
      this.locked(() => {
        const loaded = this.read("counters.json", {});
        const counters: PyDict = isDict(loaded) ? (loaded as PyDict) : {};
        for (const id of rules) {
          if (!Object.hasOwn(counters, id)) setKey(counters, id, {});
          setKey(counters[id] as PyDict, "last_notify", nowIso(this.deps));
        }
        this.write("counters.json", counters);
      });
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }
}

const STRERROR: Record<string, string> = {
  ENOENT: "No such file or directory", EACCES: "Permission denied", EISDIR: "Is a directory", ENOTDIR: "Not a directory", ELOOP: "Too many levels of symbolic links",
  EPERM: "Operation not permitted",
};

/**
 * Plik reguł: brak pliku oznacza brak reguł, a plik uszkodzony albo w złym formacie zgłasza
 * ErrorDocument.
 */
function loadDocument(deps: HookRulesDeps, path?: string): PyDict {
  let text: string;
  try {
    text = readChars(path || rulesFile(deps), MAX_SIZE_B + 1);
  } catch (failure) {
    if (isOsError(failure) && (failure as NodeJS.ErrnoException).code === "ENOENT") return { format: FORMAT, rules: [] };
    if (isOsError(failure)) throw new ErrorDocument(route(deps, "work_mode.hook_rules.file_unreadable", { error: STRERROR[(failure as NodeJS.ErrnoException).code ?? ""] ?? (failure as Error).message }));
    throw failure;
  }
  if (Buffer.byteLength(text, "utf8") > MAX_SIZE_B) throw new ErrorDocument(route(deps, "work_mode.hook_rules.file_over_limit"));
  let document: PyValue;
  try {
    document = parsePythonJson(text);
  } catch (failure) {
    if (isValueError(failure)) throw new ErrorDocument(route(deps, "work_mode.hook_rules.file_not_json", { error: (failure as Error).message }));
    throw failure;
  }
  if (!isDict(document) || (document as PyDict)["format"] !== FORMAT || !Array.isArray((document as PyDict)["rules"])) throw new ErrorDocument(route(deps, "work_mode.hook_rules.file_format"));
  return document as PyDict;
}

/** Rozstrzyga, czy reguła jest zwolniona w ramach bieżącego stanu, wraz z opisem i listą niepewności. */
function released(deps: HookRulesDeps, rule: PyDict, facts: Facts, sessionState: PyDict, unlocked: (() => boolean) | null): [boolean, string, string[]] {
  const uncertain: string[] = [];
  for (const item of pyTruthy(rule["release"]) ? listOf(rule["release"]) : []) {
    if (!isDict(item)) continue;
    const release = item as PyDict;
    const type = release["type"];
    if (type === "command") {
      const commands = pyTruthy(sessionState["commands"]) ? dictOf(sessionState["commands"]) : {};
      if (isStr(release["command"]) && Object.hasOwn(commands, release["command"] as string)) return [true, `zwolniona poleceniem ${release["command"] as string} w tej sesji`, uncertain];
    } else if (type === "password") {
      if (unlocked === null) {
        uncertain.push(route(deps, "work_mode.hook_rules.password_unknown"));
      } else {
        let result = false;
        try {
          result = Boolean(unlocked());
        } catch {
          result = false;
        }
        if (result) return [true, route(deps, "work_mode.hook_rules.password_unlocked"), uncertain];
      }
    } else if (type === "time") {
      const end = fromIso(getKey(release, "until"));
      if (end !== null && nowSeconds(deps) < end) return [true, `zwolniona do ${pyStr(release["until"])}`, uncertain];
      if (pyTruthy(release["minutes"])) {
        const start = fromIso(getKey(sessionState, "first_seen"));
        if (start === null) uncertain.push(route(deps, "work_mode.hook_rules.session_start_unknown"));
        else if (nowSeconds(deps) < start + toInt(release["minutes"]) * 60) return [true, `zwolniona przez pierwsze ${pyStr(release["minutes"])} min sesji`, uncertain];
      }
    } else if (type === "condition") {
      const [satisfied, , more] = evaluateConditionsHook(deps, dictOf(pyTruthy(release["conditions"]) ? release["conditions"] : {}), facts);
      uncertain.push(...more);
      if (satisfied) return [true, "zwolniona warunkiem", uncertain];
    }
  }
  return [false, "", uncertain];
}

/**
 * Akcja `run`: program bez powłoki, dane zdarzenia tylko w zmiennych środowiska; wynik to wyjście
 * i rodzaj błędu.
 */
function runAction(deps: HookRulesDeps, runner: ProcessRunner, action: PyDict, rule: PyDict, facts: Facts, limitSeconds: number): [string | null, string | null] {
  const paths = facts.paths();
  const environment: Record<string, string> = {
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin",
    LANG: deps.rules.env["LANG"] ?? "C.UTF-8",
    DANACO_HOOK_TOOL: facts.tool,
    DANACO_HOOK_PATH: paths.length > 0 ? (paths[0] as string) : "",
    DANACO_HOOK_COMMAND: Array.from(facts.shell || facts.prompt || "").slice(0, 4000).join(""),
    DANACO_HOOK_RULE: pyStr(getKey(rule, "id", "")),
    DANACO_HOOK_EVENT: facts.eventName,
    DANACO_HOOK_SESSION: facts.session,
  };
  const argv = [pyStr(action["command"]), ...(pyTruthy(action["args"]) ? listOf(action["args"]) : []).map((item) => pyStr(item))];
  if (!/^\/usr\/local\/sbin\/[a-z0-9][a-z0-9-]*$/.test(argv[0] as string)) return [null, "error"];
  if (pyTruthy(action["background"])) return runner.startDetached(argv, environment) ? ["", null] : [null, "error"];
  const outcome = runner.run(argv, environment, Math.max(0.1, limitSeconds));
  if (outcome.timedOut) return [null, "timeout"];
  if (outcome.failed) return [null, "error"];
  const output = pythonStrip(new TextDecoder("utf-8", { fatal: false }).decode(outcome.stdout.subarray(0, MAX_OUTPUT_RUN)));
  return [output, outcome.status === 0 ? null : "error"];
}

/**
 * Pola, które `set_input` rzeczywiście zmienia: tylko dozwolone dla narzędzia, o właściwym typie
 * i różne od obecnych.
 */
function inputChanges(action: PyDict, facts: Facts): PyDict {
  const allowed = Object.hasOwn(SET_INPUT_ALLOWED, facts.tool) ? (SET_INPUT_ALLOWED[facts.tool] as Record<string, string>) : {};
  const settings = isDict(action["set"]) ? (action["set"] as PyDict) : {};
  const changes: PyDict = {};
  for (const [field, value] of Object.entries(settings)) {
    if (!Object.hasOwn(allowed, field) || typeof value !== allowed[field]) continue;
    const current = Object.hasOwn(facts.input, field) ? facts.input[field] : null;
    if (typeof current !== typeof value || current !== value) setKey(changes, field, value);
  }
  return changes;
}

interface EvaluateOptions {
  agent?: boolean | null;
  unlocked?: (() => boolean) | null;
  modes?: Record<string, boolean> | null;
  document?: PyDict | null;
  state?: RuleState | null;
  budgetS?: number | null;
  alreadyBlocked?: boolean;
  runner?: ProcessRunner;
}

function errorRepr(failure: unknown): string {
  if (failure instanceof Error) return `${failure.name}(${JSON.stringify(failure.message)})`;
  return String(failure);
}

/**
 * Ocena reguł dla zdarzenia hooka; błąd oceny daje pusty wynik z polem `error` i powiadomieniem.
 */
function evaluateRules(deps: HookRulesDeps, event: PyDict, options: EvaluateOptions = {}): RuleResult {
  let result = new RuleResult();
  const state = options.state ?? new RuleState(deps);
  const runner = options.runner ?? systemRunner;
  const budget = options.budgetS ?? budgetSeconds(deps.rules.env);
  const monotonic = (): number => deps.clock.monotonicNow() / 1000;
  try {
    if (state.killSwitch()) return result;
    const document = options.document ?? loadDocument(deps);
    const name = pyTruthy(event["hook_event_name"]) ? pyStr(event["hook_event_name"]) : "";
    let rules = (pyTruthy(document["rules"]) ? listOf(document["rules"]) : []).filter(
      (item) => isDict(item) && (item as PyDict)["event"] === name && (Object.hasOwn(item as PyDict, "state") ? (item as PyDict)["state"] : "log_only") !== "disabled",
    ) as PyDict[];
    if (rules.length === 0) return result;
    const disabled = state.disabled();
    rules = rules.filter((rule) => !(isStr(rule["id"]) && disabled.has(rule["id"] as string) && rule["criticality"] !== "guard"));
    const order = (rule: PyDict): number => (isIntValue(rule["order"]) ? toInt(rule["order"]) : 100);
    rules.sort((left, right) => (order(left) !== order(right) ? order(left) - order(right) : compareText(pyStr(left["id"]), pyStr(right["id"]))));
    if (rules.length === 0) return result;
    const deadline = monotonic() + budget;
    const facts = new Facts(deps, event, { agent: options.agent ?? null, modes: options.modes ?? null });
    const sessionState = facts.session ? state.session(facts.session) : {};
    const matched: [PyDict, string][] = [];
    const changesByRule: Record<string, PyDict> = {};
    const errors: Record<string, string> = {};
    for (const rule of rules) {
      if (monotonic() > deadline) throw new ExceededTime();
      try {
        const [hits] = matchRule(deps, rule, facts);
        if (!hits) continue;
        const [isReleased, description] = released(deps, rule, facts, sessionState, options.unlocked ?? null);
        matched.push([rule, isReleased ? description : ""]);
        const action = isDict(rule["action"]) ? (rule["action"] as PyDict) : {};
        if (action["type"] === "set_input") {
          const id = pyStr(getKey(rule, "id"));
          changesByRule[id] = inputChanges(action, facts);
          if (rule["state"] === "enabled" && !isReleased && Object.keys(changesByRule[id] as PyDict).length > 0) facts.input = { ...facts.input, ...(changesByRule[id] as PyDict) };
        }
      } catch (failure) {
        if (!(failure instanceof PythonRegexError)) throw failure;
        errors[pyStr(getKey(rule, "id"))] = "error";
      }
    }
    let allowRank: number | null = null;
    let protectedText: string | null = null;
    const entries: PyDict[] = [];
    const sessionAccount = facts.account;
    for (const [rule, releasedText] of matched) {
      const id = pyStr(getKey(rule, "id"));
      const action = isDict(rule["action"]) ? (rule["action"] as PyDict) : {};
      const type = pyStr(Object.hasOwn(action, "type") ? action["type"] : "log");
      const mode = pyStr(Object.hasOwn(rule, "state") ? rule["state"] : "log_only");
      const rank = isIntValue(rule["order"]) ? toInt(rule["order"]) : 100;
      const entry: PyDict = {
        time: nowIso(deps),
        rule: id,
        event: facts.eventName,
        session: Array.from(facts.session).slice(0, 40).join(""),
        account: sessionAccount,
        agent: facts.agent ? "subagent" : "main",
        tool: facts.tool,
        action: type,
        state: mode,
        fragment: hide(facts.shell || facts.prompt || (facts.paths()[0] ?? "")),
      };
      if (releasedText) {
        entries.push({ ...entry, outcome: "released", detail: releasedText });
        continue;
      }
      if (!allowedActions(facts.eventName).includes(type)) {
        entries.push({ ...entry, outcome: "skipped", detail: "akcja niedozwolona dla zdarzenia" });
        continue;
      }
      if (type === "block" || type === "ask") {
        if (allowRank !== null && rank > allowRank) {
          entries.push({ ...entry, outcome: "allowed", detail: route(deps, "work_mode.hook_rules.cancelled_by_allow") });
          continue;
        }
        if (protectedText === null) protectedText = protectedReason(deps, facts) ?? "";
        if (protectedText) {
          entries.push({ ...entry, outcome: "skipped", detail: route(deps, "work_mode.hook_rules.skipped_protected", { reason: protectedText }) });
          continue;
        }
      }
      if (mode !== "enabled") {
        entries.push({ ...entry, outcome: type === "block" || type === "ask" ? "would_block" : `would_${type}` });
        continue;
      }
      const labelText = renderLabel(pyStr(pyTruthy(rule["label"]) ? rule["label"] : id), rule, facts);
      if (type === "allow") {
        allowRank = allowRank === null ? rank : Math.min(allowRank, rank);
        entries.push({ ...entry, outcome: "allow" });
      } else if (type === "block" || type === "ask") {
        let decision = type === "block" ? "deny" : "ask";
        if (facts.eventName !== "PreToolUse") decision = "deny";
        if (facts.eventName === "Stop" && (options.alreadyBlocked === true || (pyTruthy(event["stop_hook_active"]) && toInt(Object.hasOwn(sessionState, "stop_blocks") ? sessionState["stop_blocks"] : 0) >= MAX_LOCKS_STOP))) {
          entries.push({ ...entry, outcome: "skipped", detail: route(deps, "work_mode.hook_rules.stop_limit") });
          continue;
        }
        if ((POWER[decision] as number) > (POWER[result.decision ?? ""] ?? 0)) {
          result.decision = decision;
          result.reason = noticeText(labelText);
          result.decidingRule = id;
        }
        entries.push({ ...entry, outcome: decision });
      } else if (type === "set_input") {
        const changes = changesByRule[id] ?? {};
        if (Object.keys(changes).length === 0) {
          entries.push({ ...entry, outcome: "skipped", detail: route(deps, "work_mode.hook_rules.set_input_noop") });
          continue;
        }
        Object.assign(result.inputSet, changes);
        if (pyTruthy(action["text"])) result.contexts.push(noticeText(Array.from(renderLabel(pyStr(action["text"]), rule, facts)).slice(0, MAX_CONTEXT).join("")));
        entries.push({ ...entry, outcome: "set_input", detail: Object.entries(changes).map(([key, value]) => `${key}=${pythonDumps(value, false, true)}`).join(", ") });
      } else if (type === "add_context") {
        const text = pyTruthy(action["text"]) ? pyStr(action["text"]) : labelText;
        result.contexts.push(noticeText(Array.from(renderLabel(text, rule, facts)).slice(0, MAX_CONTEXT).join("")));
        entries.push({ ...entry, outcome: "context" });
      } else if (type === "notify") {
        const level = pyStr(Object.hasOwn(action, "level") ? action["level"] : "warning");
        const counters = state.read("counters.json", {});
        const own = isDict(counters) && isDict((counters as PyDict)[id]) ? ((counters as PyDict)[id] as PyDict) : null;
        const last = own !== null && Object.hasOwn(own, "last_notify") ? own["last_notify"] : null;
        const interval = toInt(Object.hasOwn(action, "min_interval_s") ? action["min_interval_s"] : 60);
        if (last === null || (fromIso(last) ?? 0) + interval <= nowSeconds(deps)) {
          state.notify({ rule: id, event: facts.eventName, session: Array.from(facts.session).slice(0, 40).join(""), account: sessionAccount, level, text: labelText });
          setKey(entry, "notified", true);
        }
        if (level === "warning" || level === "critical") result.messages.push(noticeText(labelText));
        entries.push({ ...entry, outcome: "notify" });
      } else if (type === "log") {
        entries.push({ ...entry, outcome: "log" });
      } else if (type === "run") {
        const remaining = hookLimit(facts.eventName) - TIME_MARGIN_S - (monotonic() - deps.startedAt);
        const [output, failure] = runAction(deps, runner, action, rule, facts, Math.min(floatOf(Object.hasOwn(action, "timeout_s") ? (action["timeout_s"] as PyValue) : 5), remaining));
        if (failure) {
          errors[id] = failure;
          entries.push({ ...entry, outcome: "run_" + failure });
        } else {
          if (output && pyTruthy(action["result_as_context"])) result.contexts.push(tagged("GUARD", Array.from(output).slice(0, MAX_CONTEXT).join("")));
          entries.push({ ...entry, outcome: "run" });
        }
      }
    }
    result.hits = entries;
    if (facts.eventName === "Stop" && facts.session) {
      const counter = toInt(Object.hasOwn(sessionState, "stop_blocks") ? sessionState["stop_blocks"] : 0);
      const updated = result.decision === "deny" ? counter + 1 : 0;
      if (updated !== counter) state.writeSession(facts.session, { ...sessionState, stop_blocks: updated });
    }
    const byId: Record<string, PyDict> = {};
    for (const rule of rules) byId[pyStr(getKey(rule, "id"))] = rule;
    state.writeHits(entries, errors, byId, sessionAccount);
    const notified = entries.filter((item) => item["notified"] === true);
    if (notified.length > 0) state.writeLastNotifications(notified.map((item) => item["rule"] as string));
    return result;
  } catch (failure) {
    result = new RuleResult();
    if (failure instanceof ExceededTime) result.error = route(deps, "work_mode.hook_rules.budget", { seconds: formatFixed(budget, 1) });
    else if (failure instanceof ErrorDocument) result.error = failure.message;
    else result.error = Array.from(route(deps, "work_mode.hook_rules.exception", { error: errorRepr(failure) })).slice(0, 300).join("");
  }
  try {
    state.notify({ rule: null, event: "engine-error", level: "warning", account: accountName(deps), text: route(deps, "work_mode.hook_rules.notification", { error: result.error ?? "" }) });
  } catch {
    // Błąd powiadomienia nie może zmienić wyniku oceny.
  }
  return result;
}

function compareText(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const difference = (a[index] as string).codePointAt(0)! - (b[index] as string).codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/**
 * Zapamiętuje polecenia Danaco Official z listy zwolnień `command` i początek sesji; zwraca
 * zapamiętane polecenia.
 */
function rememberCommands(deps: HookRulesDeps, event: PyDict, document?: PyDict | null, stateArgument?: RuleState | null): string[] {
  try {
    const state = stateArgument ?? new RuleState(deps);
    const session = pyTruthy(event["session_id"]) ? pyStr(event["session_id"]) : "";
    if (!session) return [];
    const doc = document ?? loadDocument(deps);
    const rules = (pyTruthy(doc["rules"]) ? listOf(doc["rules"]) : []).filter((rule) => isDict(rule)) as PyDict[];
    const releases = rules.flatMap((rule) => (pyTruthy(rule["release"]) ? listOf(rule["release"]) : []).filter((item) => isDict(item)) as PyDict[]);
    const commands = new Set(releases.filter((item) => item["type"] === "command").map((item) => pyStr(item["command"])));
    const data = state.session(session);
    let change = false;
    if (!pyTruthy(data["first_seen"])) {
      setKey(data, "first_seen", nowIso(deps));
      change = commands.size > 0 || releases.some((item) => item["type"] === "time");
    }
    const prompt = pyTruthy(event["prompt"]) ? pyStr(event["prompt"]) : "";
    const typed = new Set([...prompt.matchAll(/^[ \t\r\n\f\v]*(\/[a-z0-9-]{1,40})(?=\s|$)/gmu)].map((match) => match[1] as string));
    const fresh = [...typed].filter((item) => commands.has(item)).sort();
    if (fresh.length > 0) {
      if (!isDict(data["commands"])) setKey(data, "commands", {});
      for (const command of fresh) setKey(data["commands"] as PyDict, command, nowIso(deps));
      change = true;
    }
    if (change) state.writeSession(session, data);
    return fresh;
  } catch {
    return [];
  }
}

/** Wyjście hooka po dołożeniu wyniku reguł; nigdy nie osłabia decyzji stałych zasad. */
function combine(event: PyDict, data: PyDict, result: RuleResult): PyDict {
  if (result.isEmpty()) return data;
  const output = deepCopy(data);
  const name = pyTruthy(event["hook_event_name"]) ? pyStr(event["hook_event_name"]) : "";
  const joined = (parts: PyValue[], separator: string): string => parts.filter((item) => pyTruthy(item)).map((item) => pyStr(item)).join(separator);
  if (result.messages.length > 0) setKey(output, "systemMessage", joined([output["systemMessage"] as PyValue, ...result.messages], "\n"));
  if (name === "PreToolUse") {
    if (!Object.hasOwn(output, "hookSpecificOutput")) setKey(output, "hookSpecificOutput", { hookEventName: "PreToolUse" });
    const specific = output["hookSpecificOutput"] as PyDict;
    const currentPower = POWER[pyTruthy(specific["permissionDecision"]) ? pyStr(specific["permissionDecision"]) : ""] ?? 0;
    if (result.decision && (POWER[result.decision] as number) > currentPower) {
      setKey(specific, "permissionDecision", result.decision);
      setKey(specific, "permissionDecisionReason", result.reason);
      delete specific["updatedInput"];
    }
    if (Object.keys(result.inputSet).length > 0 && specific["permissionDecision"] !== "deny") {
      const base = isDict(specific["updatedInput"]) ? (specific["updatedInput"] as PyDict) : event["tool_input"];
      if (isDict(base)) setKey(specific, "updatedInput", { ...deepCopy(base as PyDict), ...result.inputSet });
    }
    if (result.contexts.length > 0) setKey(specific, "additionalContext", joined([specific["additionalContext"] as PyValue, ...result.contexts], "\n\n"));
    return output;
  }
  if (["Stop", "SubagentStop", "PostToolUse"].includes(name) && result.decision === "deny" && output["decision"] !== "block") {
    setKey(output, "decision", "block");
    setKey(output, "reason", result.reason);
  }
  if (result.contexts.length > 0 && name !== "Stop") {
    if (["UserPromptSubmit", "SessionStart", "SubagentStart", "PostToolUse", "SubagentStop", "PostToolUseFailure", "PostToolBatch"].includes(name)) {
      if (!Object.hasOwn(output, "hookSpecificOutput")) setKey(output, "hookSpecificOutput", { hookEventName: name });
      const specific = output["hookSpecificOutput"] as PyDict;
      if (!Object.hasOwn(specific, "hookEventName")) setKey(specific, "hookEventName", name);
      setKey(specific, "additionalContext", joined([specific["additionalContext"] as PyValue, ...result.contexts], "\n\n"));
    } else {
      setKey(output, "systemMessage", joined([output["systemMessage"] as PyValue, ...result.contexts], "\n"));
    }
  }
  return output;
}

/**
 * Tekst wyjścia hooka po regułach; każdy błąd zwraca niezmienione wyjście, więc odmowa stałych
 * zasad nie ginie.
 */
function afterHook(deps: HookRulesDeps, event: PyDict, output: string, options: { unlocked?: (() => boolean) | null; modes?: Record<string, boolean> | null; runner?: ProcessRunner } = {}): string {
  try {
    const name = pyTruthy(event["hook_event_name"]) ? pyStr(event["hook_event_name"]) : "";
    if (name === "UserPromptSubmit") rememberCommands(deps, event);
    const text = pythonStrip(output);
    let data: PyDict = {};
    if (text) {
      const parsed = parsePythonJson(text);
      if (!isDict(parsed)) return output;
      data = parsed as PyDict;
    }
    const result = evaluateRules(deps, event, { unlocked: options.unlocked ?? null, modes: options.modes ?? null, alreadyBlocked: data["decision"] === "block", ...(options.runner !== undefined && { runner: options.runner }) });
    if (result.isEmpty()) return output;
    return pythonDumps(combine(event, data, result), false, false);
  } catch {
    return output;
  }
}

export { lookupUserName, systemRunner, RuleResult, RuleState, loadDocument, released, runAction, inputChanges, evaluateRules, rememberCommands, combine, afterHook, toInt, osErrorText, isOsError, isValueError, compareText };
export type { ProcessRunner, RunOutcome, EvaluateOptions };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
