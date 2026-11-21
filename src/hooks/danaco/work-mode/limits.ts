// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/limits.
//
// Odpowiedzialność: moduł obsługuje budżet pracy oraz zakres zapisu — interpretuje polecenia ich
// włączania i wyłączania, prowadzi pomiar zużycia oraz wyznacza skutek przekroczenia limitu.
//
// Zależności: biblioteka standardowa node:fs, moduł config, typy EnvSource i Clock oraz moduły
// pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { sessionsRoot } from "../host-slots.ts";
import type { Clock } from "../../../shared/clock.ts";
import { compareCodePoints } from "../../../shared/python-json.ts";
import { isDict, pyStr, pyTruthy, readTextReplacing } from "../gate/python.ts";
import { shlexSplit } from "../gate/shlex.ts";
import { pythonRegex } from "../python-regex.ts";
import { pythonSplit, pythonStrip, pythonStripChars } from "../python-format.ts";
import { expandUser, joinPath } from "../python-path.ts";
import { realPath } from "../state.ts";
import { incrementCost, transcriptSize } from "./cost.ts";
import type { CostDeps } from "./cost.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { PythonFloat, deepCopy, parsePythonJson, pyFloat, pyNumber, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { formatFixed, globPaths, parseFloatText } from "./rules-text.ts";
import type { RulesDeps } from "./rules-deps.ts";
import { lockGit, lockProduction, writeLock } from "./rules-files.ts";
import { denySubagentTool, subagentsLockShell } from "./rules-shell.ts";
import { emptyLimit, safeSession, teraz } from "./state.ts";

const LIMITS = defineGroup("LIMITS", { CONFIG: { kind: "optional" } });
const SESSIONS = defineGroup("SESSIONS", { ROOT: { kind: "optional" } });

const DIMENSIONS = ["usd", "turns", "minutes", "tokens_m"] as const;
type Dimension = (typeof DIMENSIONS)[number];

const DEFAULT_LIMITS: PyDict = {
  version: 1,
  defaults: { usd: 15, turns: 300, minutes: 240, tokens_m: null },
  team: { usd: 30 },
  warn_at: 0.8,
};

const COMMAND_EXTENSION = "supervision-accept";
const COMMAND_REJECTION = "supervision-reject";
const ID_ISSUES = "l1";
const REPORT_NAME = "limit-raport.md";
const MAX_DIRECTORIES_SCOPE = 20;
const REPORT_ORDER_LIMIT = 600;

const ISSUE_PREFIX = pythonRegex(`^\\s*${ID_ISSUES}\\b`, { ignoreCase: true });

/** Klasa dotyczy: błąd odpowiadający ValueError z opisem dla Danaco Official. */
class LimitError extends Error {
  override name = "ValueError";
}

interface LimitsDeps {
  readonly notice: NoticeDeps;
  readonly clock: Clock;
  readonly env: EnvSource;
  readonly codeDirectory: string;
  readonly cost: CostDeps;
  readonly hostname: string;
  readonly pid: number;
}

/** Typ dotyczy: odpowiedzi modułu reguł potrzebne po wyczerpaniu budżetu. */
interface LimitRules {
  denySubagentTool(tool: string, input: PyDict | null): string | null;
  writeLock(shell: string): string | null;
  lockGit(shell: string): string | null;
  lockProduction(shell: string, set: readonly PyDict[] | null): string | null;
  subagentsLockShell(shell: string): string | null;
}

interface Consumption {
  usd: number;
  turns: number;
  minutes: number;
  tokens_m: number;
}

interface EventResult {
  komunikat: string;
  kontekst: string;
  zmiana: boolean;
}

const text = (deps: LimitsDeps, key: string, values: Record<string, string | number> = {}): string => deps.notice.messages.text(key, values);
const parts = (deps: LimitsDeps, key: string, values: Record<string, string | number> = {}): [string, string] => deps.notice.messages.parts(key, values);
const route = (deps: LimitsDeps, key: string, values: Record<string, string | number> = {}): string => routeNotice(deps.notice, key, values);
const unit = (deps: LimitsDeps, key: Dimension): string => text(deps, `work_mode.limit.unit.${key}`);
const unitEnglish = (deps: LimitsDeps, key: Dimension): string => parts(deps, `work_mode.limit.unit.${key}`)[0];

const nowSeconds = (deps: LimitsDeps): number => deps.clock.now() / 1000;
const isFloat = (value: PyValue | undefined): boolean => value instanceof PythonFloat || (typeof value === "number" && !Number.isInteger(value));
const dictOf = (value: PyValue | undefined): PyDict => (value !== undefined && isDict(value) ? (value as PyDict) : {});
const numberOf = (value: PyValue | undefined): number => (value === null || value === undefined ? 0 : pyNumber(value));

/** `limits.json` obok kodu hooka; zły plik albo wartości dają domyślne. */
function configuration(deps: LimitsDeps): PyDict {
  const result = deepCopy(DEFAULT_LIMITS);
  const file = readGroup(LIMITS, deps.env).CONFIG || joinPath(deps.codeDirectory, "limits.json");
  try {
    const data = parsePythonJson(readTextReplacing(file));
    if (!isDict(data)) throw new LimitError("object has no attribute 'get'");
    const source = data as PyDict;
    const defaults = Object.hasOwn(source, "defaults") ? source["defaults"] : null;
    if (isDict(defaults)) {
      for (const key of DIMENSIONS) {
        const current = (result["defaults"] as PyDict)[key] as PyValue;
        const value = Object.hasOwn(defaults as PyDict, key) ? (defaults as PyDict)[key] : current;
        const positive = (typeof value === "number" || value instanceof PythonFloat) && pyNumber(value) > 0;
        if (value === null || positive) setKey(result["defaults"] as PyDict, key, value as PyValue);
      }
    }
    if (isDict(source["team"]) && Object.hasOwn(source["team"] as PyDict, "usd")) setKey(result["team"] as PyDict, "usd", (source["team"] as PyDict)["usd"] as PyValue);
    const warn = source["warn_at"];
    if ((typeof warn === "number" || warn instanceof PythonFloat) && pyNumber(warn) > 0 && pyNumber(warn) < 1) setKey(result, "warn_at", warn);
  } catch (failure) {
    const failureName = (failure as Error).name;
    const handled = failure instanceof LimitError || failureName === "JSONDecodeError" || failureName === "UnicodeDecodeError" || failureName === "ValueError";
    const system = failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string";
    if (!handled && !system) throw failure;
  }
  return result;
}

function parseNumber(deps: LimitsDeps, raw: string, unitName: string): number {
  const parsed = parseFloatText(raw.replaceAll(",", "."));
  if (parsed === null) throw new LimitError(text(deps, "work_mode.limit.not_number", { name: unitName, text: raw }));
  if (parsed < 0 || Number.isNaN(parsed) || parsed === Number.POSITIVE_INFINITY) throw new LimitError(text(deps, "work_mode.limit.not_positive", { name: unitName }));
  return parsed;
}

/**
 * `[USD]+[tury]+[minuty]+[tokeny mln]`; część pusta to wartość domyślna, `0` to brak limitu
 * wymiaru.
 */
function parseArgument(deps: LimitsDeps, argument: string, config?: PyDict): PyDict {
  const settings = config ?? configuration(deps);
  const result = deepCopy(settings["defaults"] as PyDict);
  const source = pythonStrip(argument || "");
  if (!source) return result;
  const separated = source.includes("+") || source.includes("[") ? null : pythonSplit(source);
  const items = separated === null ? source.split("+").map((item) => pythonStrip(item)) : separated;
  if (items.length > DIMENSIONS.length) throw new LimitError(text(deps, "work_mode.limit.syntax"));
  DIMENSIONS.forEach((key, index) => {
    const item = items[index];
    if (item === undefined) return;
    if (item.startsWith("[") !== item.endsWith("]") || (item.startsWith("[") && item.length < 2)) throw new LimitError(text(deps, "work_mode.limit.syntax"));
    const inner = pythonStrip(pythonStripChars(item, "[]"));
    if (!inner) return;
    const value = parseNumber(deps, inner, unit(deps, key));
    if (key === "turns" && value !== Math.trunc(value)) throw new LimitError(text(deps, "work_mode.limit.turns_integer"));
    const stored: PyValue = key === "turns" ? Math.trunc(value) : pyFloat(value);
    setKey(result, key, pyTruthy(stored) ? stored : null);
  });
  return result;
}

/** Funkcja dotyczy: liczba z przecinkiem dziesiętnym i bez zbędnych zer (15,02; 300). */
function formatNumber(value: number, places = 2): string {
  const fixed = formatFixed(value, places).replace(/0+$/, "").replace(/\.$/, "");
  return (fixed || "0").replace(".", ",");
}

function limitDescription(deps: LimitsDeps, limit: PyDict): string {
  const items = DIMENSIONS.filter((key) => pyTruthy(limit[key])).map((key) => `${formatNumber(pyNumber(limit[key]))} ${unit(deps, key)}`);
  return items.length > 0 ? items.join(", ") : text(deps, "work_mode.limit.no_limit");
}

/** Funkcja dotyczy: katalog sesji `<root>/<konto>/<data>-<id8>`; pusty napis, gdy go brak. */
function sessionDirectory(deps: LimitsDeps, sessionId: string): string {
  const root = readGroup(SESSIONS, deps.env).ROOT || sessionsRoot(deps.hostname, deps.env);
  const pattern = joinPath(joinPath(root, "*"), `*-${Array.from(String(sessionId)).slice(0, 8).join("")}`);
  const matches = globPaths(pattern, false).sort(compareCodePoints);
  return matches[0] ?? "";
}

/** Funkcja dotyczy: raport w katalogu sesji; bez niego w katalogu stanu hooka. */
function reportFile(deps: LimitsDeps, sessionId: string, stateDirectory: string): string {
  const directory = sessionDirectory(deps, sessionId);
  return joinPath(directory || joinPath(joinPath(stateDirectory, "limit"), safeSession(sessionId)), REPORT_NAME);
}

function additionalScopeDirectories(deps: LimitsDeps, sessionId: string): string[] {
  const result: string[] = [];
  const temporary = deps.env["TMPDIR"];
  if (temporary) result.push(temporary);
  const directory = sessionDirectory(deps, sessionId);
  if (directory) result.push(joinPath(directory, "work"));
  return result;
}

/** `danaco-work-scope-on <katalog> [<katalog>]`. */
function enableScope(deps: LimitsDeps, state: PyDict, argument: string, cwd: string): string {
  let words: string[];
  try {
    words = shlexSplit(argument || "", false);
  } catch (failure) {
    if ((failure as Error).name === "ValueError") throw new LimitError(text(deps, "work_mode.limit.scope_bad_paths", { error: (failure as Error).message }));
    throw failure;
  }
  if (words.length === 0) throw new LimitError(text(deps, "work_mode.limit.scope_no_dir"));
  if (words.length > MAX_DIRECTORIES_SCOPE) throw new LimitError(text(deps, "work_mode.limit.scope_too_many", { count: MAX_DIRECTORIES_SCOPE }));
  const directories = words.map((word) => {
    let path = expandUser(word, deps.env["HOME"]);
    if (!path.startsWith("/")) path = joinPath(cwd || process.cwd(), path);
    return realPath(path);
  });
  const scope = dictOf(state["scope"]);
  setKey(scope, "enabled", true);
  setKey(scope, "dirs", [...new Set(directories)]);
  setKey(scope, "since", teraz(deps.clock));
  return text(deps, "work_mode.limit.scope_on", { dirs: (scope["dirs"] as string[]).join(", ") });
}

function disableScope(deps: LimitsDeps, state: PyDict): string {
  const scope = dictOf(state["scope"]);
  if (!pyTruthy(scope["enabled"])) return text(deps, "work_mode.limit.scope_was_off");
  setKey(scope, "enabled", false);
  setKey(scope, "dirs", []);
  setKey(scope, "since", null);
  return text(deps, "work_mode.limit.scope_off");
}

/** Włącza budżet: pomiar rusza od tej chwili. */
function enableLimit(deps: LimitsDeps, state: PyDict, argument: string, transcript: string, now?: number): string {
  const settings = configuration(deps);
  const values = parseArgument(deps, argument, settings);
  if (!DIMENSIONS.some((key) => pyTruthy(values[key]))) throw new LimitError(text(deps, "work_mode.limit.all_zero"));
  const cost = dictOf(state["cost"]);
  if (transcript) {
    const offsets = dictOf(cost["offsets"]);
    if (Object.hasOwn(offsets, transcript)) incrementCost(deps.cost, transcript, cost);
    else setKey(offsets, transcript, transcriptSize(transcript));
  }
  const limit = emptyLimit();
  const initial: PyDict = {};
  for (const key of DIMENSIONS) setKey(initial, key, values[key] as PyValue);
  const base: PyDict = {
    usd: cost["usd"] as PyValue,
    turns: cost["turns"] as PyValue,
    tokens: cost["tokens"] as PyValue,
    epoch: pyFloat(now !== undefined ? now : nowSeconds(deps)),
  };
  setKey(limit, "enabled", true);
  for (const key of DIMENSIONS) setKey(limit, key, values[key] as PyValue);
  setKey(limit, "initial", initial);
  setKey(limit, "since", teraz(deps.clock));
  setKey(limit, "base", base);
  setKey(state, "limit", limit);
  return text(deps, "work_mode.limit.limit_on", {
    limit: limitDescription(deps, limit),
    warn: Math.trunc(numberOf(settings["warn_at"]) * 100),
    report: REPORT_NAME,
    case: ID_ISSUES,
  });
}

function disableLimit(deps: LimitsDeps, state: PyDict): string {
  const limit = dictOf(state["limit"]);
  if (!pyTruthy(limit["enabled"])) return text(deps, "work_mode.limit.limit_was_off");
  const current = limit["case"];
  if (isDict(current) && (current as PyDict)["status"] === "pending") {
    setKey(current as PyDict, "status", "withdrawn");
    setKey(current as PyDict, "resolved_at", teraz(deps.clock));
  }
  const issue = limit["case"] as PyValue;
  const fresh = emptyLimit();
  setKey(fresh, "case", issue ?? null);
  setKey(state, "limit", fresh);
  return text(deps, "work_mode.limit.limit_off");
}

/** Funkcja dotyczy: zużycie od włączenia limitu. */
function consumption(state: PyDict, now: number): Consumption {
  const limit = dictOf(state["limit"]);
  const cost = dictOf(state["cost"]);
  const base = dictOf(limit["base"]);
  const epoch = base["epoch"];
  return {
    usd: Math.max(0, numberOf(cost["usd"]) - (pyTruthy(base["usd"]) ? pyNumber(base["usd"]) : 0)),
    turns: Math.max(0, numberOf(cost["turns"]) - (pyTruthy(base["turns"]) ? pyNumber(base["turns"]) : 0)),
    minutes: Math.max(0, (now - (epoch === null || epoch === undefined ? now : pyNumber(epoch))) / 60),
    tokens_m: Math.max(0, (numberOf(cost["tokens"]) - (pyTruthy(base["tokens"]) ? pyNumber(base["tokens"]) : 0)) / 1e6),
  };
}

/** Funkcja dotyczy: największy ułamek wykorzystania, jego wymiar i zużycie. */
function degree(state: PyDict, now: number): [number, string, Consumption] {
  const limit = dictOf(state["limit"]);
  const used = consumption(state, now);
  let largest = 0;
  let dimension = "";
  for (const key of DIMENSIONS) {
    if (pyTruthy(limit[key])) {
      const fraction = used[key] / pyNumber(limit[key]);
      if (fraction > largest) {
        largest = fraction;
        dimension = key;
      }
    }
  }
  return [largest, dimension, used];
}

function report(deps: LimitsDeps, state: PyDict, sessionId: string, used: Consumption): string {
  const limit = dictOf(state["limit"]);
  const cost = dictOf(state["cost"]);
  const lines = text(deps, "work_mode.limit.report", { session: Array.from(String(sessionId)).slice(0, 8).join(""), time: teraz(deps.clock) }).split("\n");
  for (const key of DIMENSIONS) {
    if (pyTruthy(limit[key])) {
      const max = pyNumber(limit[key]);
      lines.push(`| ${unit(deps, key)} | ${formatNumber(used[key])} | ${formatNumber(max)} | ${formatNumber((used[key] / max) * 100, 1)} % |`);
    }
  }
  const order = pyStr(dictOf(limit["resume"])["zlecenie"] ?? "");
  const orderText = pyTruthy(dictOf(limit["resume"])["zlecenie"]) ? order : "";
  if (orderText) lines.push("", text(deps, "work_mode.limit.report_order", { order: Array.from(pythonStrip(orderText).replaceAll("\n", " ")).slice(0, REPORT_ORDER_LIMIT).join("") }));
  const byModel = dictOf(cost["by_model"]);
  if (Object.keys(byModel).length > 0) {
    lines.push("", text(deps, "work_mode.limit.report_cost_header"), "", "| Model | Tury | Tokeny | USD |", "|---|---:|---:|---:|");
    for (const model of Object.keys(byModel).sort(compareCodePoints)) {
      const row = dictOf(byModel[model]);
      lines.push(`| ${model} | ${pyStr(row["turns"])} | ${pyStr(row["tokens"])} | ${formatNumber(numberOf(row["usd"]))} |`);
    }
  }
  const next = text(deps, "work_mode.limit.report_next", {
    accept: COMMAND_EXTENSION,
    reject: COMMAND_REJECTION,
    case: ID_ISSUES,
    initial: limitDescription(deps, dictOf(limit["initial"])),
  });
  return [...lines, ...next.split("\n")].join("\n");
}

/** Zapis atomowy raportu; false, gdy katalog jest niedostępny. */
function writeReport(deps: LimitsDeps, path: string, content: string): boolean {
  const temporary = `${path}.${deps.pid}.nowy`;
  try {
    mkdirSync(path.slice(0, Math.max(path.lastIndexOf("/"), 0)) || "/", { recursive: true });
    writeFileSync(temporary, content, "utf8");
    renameSync(temporary, path);
    return true;
  } catch (failure) {
    if (!(failure instanceof Error && typeof (failure as NodeJS.ErrnoException).code === "string")) throw failure;
    try {
      unlinkSync(temporary);
    } catch {
      // Brak pliku tymczasowego nie jest błędem.
    }
    return false;
  }
}

/** Funkcja dotyczy: jedyny skutek 100 %: zatrzymanie pracy, raport i sprawa `l1`. */
function reach(deps: LimitsDeps, state: PyDict, sessionId: string, stateDirectory: string, used: Consumption, dimension: Dimension, now?: number): { komunikat: string; kontekst: string } {
  const limit = dictOf(state["limit"]);
  const work = dictOf(state["praca"]);
  setKey(limit, "reached", true);
  if (!isDict(limit["base"])) setKey(limit, "base", {});
  setKey(limit["base"] as PyDict, "stopped_epoch", pyFloat(now !== undefined ? now : nowSeconds(deps)));
  setKey(limit, "resume", { zlecenie: pyTruthy(work["zlecenie"]) ? (work["zlecenie"] as PyValue) : "", bylo_wlaczone: pyTruthy(work["wlaczona"]) });
  setKey(work, "wlaczona", false);
  setKey(work, "oddania", 0);
  const path = reportFile(deps, sessionId, stateDirectory);
  const written = writeReport(deps, path, report(deps, state, sessionId, used));
  const summary = text(deps, "work_mode.limit.case_summary", { used: formatNumber(used[dimension]), limit: formatNumber(pyNumber(limit[dimension])), unit: unit(deps, dimension) });
  setKey(limit, "case", {
    id: ID_ISSUES,
    kind: "limit",
    status: "pending",
    created_at: teraz(deps.clock),
    irreversible: false,
    options: ["accept", "reject"],
    report: written ? path : "",
    summary,
  });
  const [failedEnglish, failedPolish] = written ? ["", ""] : parts(deps, "work_mode.limit.report_failed");
  const message = parts(deps, "work_mode.limit.reached_official", {
    used: formatNumber(used[dimension]),
    unit_en: unitEnglish(deps, dimension),
    unit_pl: unit(deps, dimension),
    limit: formatNumber(pyNumber(limit[dimension])),
    report: REPORT_NAME,
    failed_en: failedEnglish,
    failed_pl: failedPolish,
    accept: COMMAND_EXTENSION,
    case: ID_ISSUES,
  });
  return { komunikat: message.join("\n"), kontekst: route(deps, "work_mode.limit.reached_model", { report: REPORT_NAME }) };
}

/** Pomiar przy zdarzeniu hooka; `zmiana` oznacza stan do zapisania. */
function atEvent(deps: LimitsDeps, state: PyDict, transcript: string, sessionId: string, stateDirectory: string, now?: number): EventResult {
  const result: EventResult = { komunikat: "", kontekst: "", zmiana: false };
  const limit = dictOf(state["limit"]);
  if (!pyTruthy(limit["enabled"]) || pyTruthy(limit["reached"])) return result;
  const increase = incrementCost(deps.cost, transcript, dictOf(state["cost"]));
  result.zmiana = pyTruthy(increase["turns"]) || pyTruthy(increase["usd"]) || pyTruthy(increase["tokens"]);
  const moment = now !== undefined ? now : nowSeconds(deps);
  const [fraction, dimension, used] = degree(state, moment);
  if (fraction >= 1) {
    Object.assign(result, reach(deps, state, sessionId, stateDirectory, used, dimension as Dimension, now));
    result.zmiana = true;
  } else if (fraction >= numberOf(configuration(deps)["warn_at"]) && !pyTruthy(limit["warned"])) {
    setKey(limit, "warned", true);
    result.zmiana = true;
    const values = {
      percent: Math.trunc(fraction * 100 + 1e-6),
      used: formatNumber(used[dimension as Dimension]),
      limit: formatNumber(pyNumber(limit[dimension])),
      unit_en: unitEnglish(deps, dimension as Dimension),
      unit_pl: unit(deps, dimension as Dimension),
    };
    const [english, polish] = parts(deps, "work_mode.limit.warning", values);
    result.komunikat = `${english}\n${polish}`;
    result.kontekst = route(deps, "work_mode.limit.warning_model", { text_en: english, text_pl: polish });
  }
  return result;
}

/** Po wyczerpaniu budżetu odmawia narzędzi zmieniających; odczyt przechodzi. */
function refusalAfterExhaustion(
  deps: LimitsDeps,
  state: PyDict,
  tool: string,
  input: PyDict,
  shell: string | null,
  targets: readonly string[],
  rules: LimitRules,
  productionSet: readonly PyDict[] | null = null,
): string | null {
  const limit = dictOf(state["limit"]);
  if (!(pyTruthy(limit["enabled"]) && pyTruthy(limit["reached"]))) return null;
  const denial = (detailKey: string): string =>
    route(deps, "work_mode.limit.denied", { detail: text(deps, detailKey), report: REPORT_NAME, accept: COMMAND_EXTENSION, case: ID_ISSUES });
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool) || targets.length > 0) return denial("work_mode.limit.detail_write");
  if (rules.denySubagentTool(tool, input)) return denial("work_mode.limit.detail_agents");
  if (shell) {
    const result = rules.writeLock(shell) || rules.lockGit(shell) || rules.lockProduction(shell, productionSet) || rules.subagentsLockShell(shell);
    if (result) return denial("work_mode.limit.detail_shell");
  }
  return null;
}

/** Czy argument `akceptuj`/`odrzuc` wskazuje oczekującą sprawę `l1`. */
function isLimitIssue(state: PyDict, argument: string): boolean {
  const issue = dictOf(state["limit"])["case"];
  return isDict(issue) && (issue as PyDict)["status"] === "pending" && ISSUE_PREFIX.test(argument || "");
}

/**
 * `akceptuj l1` przedłuża budżet o wartość początkową i wznawia pracę; `odrzuc l1` kończy pracę z
 * raportem.
 */
function resolve(deps: LimitsDeps, state: PyDict, accept: boolean, argument: string, now?: number): string {
  const limit = dictOf(state["limit"]);
  const issue = limit["case"] as PyDict;
  setKey(issue, "resolved_at", teraz(deps.clock));
  if (!accept) {
    setKey(issue, "status", "rejected");
    setKey(issue, "note", pythonStrip((argument || "").replace(pythonRegex(`^\\s*${ID_ISSUES}\\b`, { ignoreCase: true, global: true }), "")));
    return text(deps, "work_mode.limit.case_rejected", { case: ID_ISSUES, report: REPORT_NAME });
  }
  setKey(issue, "status", "accepted");
  const initial = dictOf(limit["initial"]);
  for (const key of DIMENSIONS) {
    const start = initial[key];
    if (pyTruthy(limit[key]) && pyTruthy(start)) {
      const sum = pyNumber(limit[key]) + pyNumber(start);
      setKey(limit, key, isFloat(limit[key]) || isFloat(start) ? pyFloat(sum) : sum);
    }
  }
  setKey(limit, "reached", false);
  setKey(limit, "warned", false);
  const base = dictOf(limit["base"]);
  if (base["stopped_epoch"] !== undefined && base["stopped_epoch"] !== null && base["epoch"] !== undefined && base["epoch"] !== null) {
    const stopped = pyNumber(base["stopped_epoch"]);
    const moment = now !== undefined ? now : nowSeconds(deps);
    const epoch = pyNumber(base["epoch"]);
    delete base["stopped_epoch"];
    setKey(base, "epoch", pyFloat(epoch + Math.max(0, moment - stopped)));
  }
  const resume = dictOf(limit["resume"]);
  const work = dictOf(state["praca"]);
  if (pyTruthy(resume["bylo_wlaczone"])) {
    setKey(work, "wlaczona", true);
    setKey(work, "oddania", 0);
    setKey(work, "od", pyTruthy(work["od"]) ? (work["od"] as PyValue) : teraz(deps.clock));
    setKey(work, "zlecenie", pyTruthy(resume["zlecenie"]) ? (resume["zlecenie"] as PyValue) : pyTruthy(work["zlecenie"]) ? (work["zlecenie"] as PyValue) : "");
  }
  setKey(limit, "resume", null);
  return text(deps, pyTruthy(resume["bylo_wlaczone"]) ? "work_mode.limit.case_accepted_resumed" : "work_mode.limit.case_accepted", { case: ID_ISSUES, limit: limitDescription(deps, limit) });
}

/**
 * Funkcja dotyczy: reguły modułu `rules` związane z kontekstem wywołania, w postaci używanej po wyczerpaniu
 * budżetu.
 */
function limitRulesFor(rules: RulesDeps): LimitRules {
  return {
    denySubagentTool: (tool, input) => denySubagentTool(rules, tool, input),
    writeLock: (shell) => writeLock(rules, shell),
    lockGit: (shell) => lockGit(rules, shell),
    lockProduction: (shell, set) => lockProduction(rules, shell, set),
    subagentsLockShell: (shell) => subagentsLockShell(rules, shell),
  };
}

export {
  limitRulesFor, LimitError, LIMITS, DIMENSIONS, DEFAULT_LIMITS, COMMAND_EXTENSION, COMMAND_REJECTION, ID_ISSUES, REPORT_NAME, MAX_DIRECTORIES_SCOPE, configuration, parseNumber,
  parseArgument, formatNumber, limitDescription, sessionDirectory, reportFile, additionalScopeDirectories, enableScope, disableScope, enableLimit, disableLimit,
  consumption, degree, report, writeReport, reach, atEvent, refusalAfterExhaustion, isLimitIssue, resolve,
};
export type { LimitsDeps, LimitRules, Consumption, EventResult };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
