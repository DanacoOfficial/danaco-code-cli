// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/team.
//
// Odpowiedzialność: moduł obsługuje zespół ról, w którym sesja główna pełni rolę koordynatora agentów
// działających w tle; plik stanu zespołu oraz eksport zleceń zapisywane są wyłącznie przez obsługę
// zdarzeń.
//
// Zależności: biblioteki standardowe node:crypto, node:fs i node:path, typ EnvSource oraz moduły
// pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import { pythonStrip } from "../python-format.ts";
import type { MessageValues } from "../python-format.ts";
import { joinPath } from "../python-path.ts";
import { pythonRegex } from "../python-regex.ts";
import { pyRepr, pyStr, pyTypeName } from "../gate/python.ts";
import { hostPath } from "../host-slots.ts";
import { dataHome } from "../../../config/platform.ts";
import { PythonTypeError, PythonValueError, pythonErrorText } from "../python-os.ts";
import { exportFileName, validate as validateDecisions, writeAtomically } from "./decisions.ts";
import type { DecisionDeps } from "./decisions.ts";
import { PythonAttributeError, isOsErrorKind, isValueErrorKind } from "./python-errors.ts";
import { headCodePoints, osErrorName } from "./python-io.ts";
import { formatFixed, parseFloatText, toInteger } from "./python-number.ts";
import { decodeText, makeDirectories, readPythonFile } from "./python-process.ts";
import { formatG, isPyDict, parsePythonJson, pyFloat, pyNumber, pyTruthy, pythonDumps, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { emptyTeam, safeSession } from "./state.ts";

/** Operacje modułu agentów w tle (serwer MCP agentów); `null` oznacza, że modułu nie ma. */
interface AgentsPort {
  sessionAgents(session: string): PyDict[];
  agentCost(agent: PyDict): number;
  shortModel(model: PyValue): string;
  git(args: readonly string[], path: string): string;
  seconds(value: PyValue): number | null;
  launch(session: string, task: string, title: string, options: PyDict): PyDict;
  message(session: string, number: number, text: string, from: string): PyDict;
  stopAgent(session: string, number: number): void;
  roleId(name: string): string;
  previewText(session: string, number: number, lines: number): string;
}

interface TeamDeps {
  readonly messages: HookMessages;
  readonly route: (key: string, params?: MessageValues, group?: string | null) => string;
  readonly env: EnvSource;
  readonly clock: Clock;
  readonly workModeDirectory: string;
  readonly account: () => string;
  readonly randomBytes: (length: number) => Uint8Array;
  readonly agents: () => AgentsPort | null;
  readonly limitsSessionDirectory: (session: string) => string;
  readonly stateDirectory: () => string;
  readonly decisions: DecisionDeps;
  readonly pid: number;
}

class TeamError extends PythonValueError {
  override name = "TeamError";
}

const FILE_NAME = "zespol.json";
const VERSION = 1;
const REFRESH_INTERVAL_SECONDS = 10;
const BUDGET_DEFAULT = 30.0;
const BUDGET_MAX = 1000.0;
const EXPORT_RELATIVE_DIRECTORY = "system/work-orders";
const FROM_DEBUGGER = "Danaco Agent (debuger)";
const STATES: Readonly<Record<string, string>> = { uruchamianie: "starting", pracuje: "working", gotowy: "ready", zakonczony: "done", blad: "error", zatrzymany: "stopped" };
const NAMES_STATES: Readonly<Record<string, string>> = { starting: "uruchamianie", working: "pracuje", ready: "gotowy", done: "zakończony", error: "błąd", stopped: "zatrzymany" };
const ROLE_DEFAULT: PyDict = {
  researcher: { label: "badacz", type: "rozpoznanie", model: "sonnet-5-5", effort: "low", max_turns: 40, budget_usd: 4 },
  executor: { label: "wykonawca", type: "wykonawca", model: "sonnet-5-5", effort: "medium", max_turns: 120, budget_usd: 8, worktree: true },
  controller: { label: "kontroler", type: "weryfikator", model: "opus-5-5", effort: "medium", max_turns: 60, budget_usd: 10 },
  debugger: { label: "debuger", type: "ogolny", model: "opus-5-5", effort: "medium", max_turns: 80, budget_usd: 6, worktree: true, branch_prefix: "debugowanie" },
};
const ARGUMENT = pythonRegex("^\\s*\\[(?P<a>.*?)\\]\\s*(?:\\+\\s*\\[(?P<b>[^\\]]*)\\])?\\s*(?:\\+\\s*\\[(?P<c>.*)\\])?\\s*$", { dotAll: true });

function msg(deps: TeamDeps, key: string, values: MessageValues = {}): string {
  return deps.messages.text(key, values);
}

function dictOf(value: PyValue | undefined): PyDict {
  if (isPyDict(value)) return value;
  throw new PythonAttributeError(`'${pyTypeName(value)}' object has no attribute 'get'`);
}

/** Rozwinięcie `**wartość` w literale słownika: niesłownik nie jest odwzorowaniem. */
function spread(target: PyDict, source: PyValue | undefined): void {
  if (source === undefined || source === null || (isPyDict(source) && Object.keys(source).length === 0)) return;
  if (!isPyDict(source)) throw new PythonTypeError(`'${pyTypeName(source)}' object is not a mapping`);
  for (const [key, value] of Object.entries(source)) setKey(target, key, value);
}

function utcStamp(deps: TeamDeps): string {
  return new Date(Math.floor(deps.clock.now() / 1000) * 1000).toISOString().slice(0, 19) + "Z";
}

function nowSeconds(deps: TeamDeps): number {
  return deps.clock.now() / 1000;
}

function pad(text: string, width: number): string {
  const length = Array.from(text).length;
  return length >= width ? text : text + " ".repeat(width - length);
}

/**
 * Budżet zespołu z `limits.json` (`team.usd`); wartość spoza zakresu albo nieczytelny plik daje
 * wartość domyślną.
 */
function defaultBudget(deps: TeamDeps): number {
  try {
    const document = dictOf(parsePythonJson(decodeText(readPythonFile(joinPath(deps.workModeDirectory, "limits.json")))));
    if (!Object.hasOwn(document, "team")) throw new PythonValueError("KeyError");
    const team = dictOf(document["team"]);
    if (!Object.hasOwn(team, "usd")) throw new PythonValueError("KeyError");
    const raw = team["usd"];
    const value = typeof raw === "string" ? parseFloatText(raw) : typeof raw === "number" || typeof raw === "boolean" || (raw !== null && typeof raw === "object" && !Array.isArray(raw) && !isPyDict(raw)) ? pyNumber(raw) : null;
    if (value === null) throw new PythonTypeError("float() argument must be a string or a real number");
    return value > 0 && value <= BUDGET_MAX ? value : BUDGET_DEFAULT;
  } catch (failure) {
    if (isOsErrorKind(failure) || isValueErrorKind(failure) || failure instanceof PythonTypeError || failure instanceof PythonAttributeError) return BUDGET_DEFAULT;
    throw failure;
  }
}

/**
 * Konfiguracja ról z `roles.json` uzupełniona wartościami domyślnymi; nieczytelny plik daje same
 * wartości domyślne.
 */
function rolesConfig(deps: TeamDeps): PyDict {
  let data: PyValue;
  try {
    data = parsePythonJson(decodeText(readPythonFile(joinPath(deps.workModeDirectory, "roles.json"))));
  } catch (failure) {
    if (!isOsErrorKind(failure) && !isValueErrorKind(failure)) throw failure;
    data = {};
  }
  if (!isPyDict(data) || !isPyDict(data["roles"])) data = { roles: {} };
  const configured = (data as PyDict)["roles"] as PyDict;
  const roles: PyDict = {};
  for (const [key, defaults] of Object.entries(ROLE_DEFAULT)) {
    const merged: PyDict = {};
    spread(merged, defaults);
    spread(merged, configured[key]);
    setKey(roles, key, merged);
  }
  for (const [key, value] of Object.entries(configured)) if (!Object.hasOwn(roles, key)) setKey(roles, key, value);
  const team: PyDict = { default_roles: ["researcher", "executor", "controller"], max_agents: 0, debugger_after_stage: true, debugger_delay_s: 60, work_dir: "work/team" };
  spread(team, (data as PyDict)["team"]);
  setKey(team, "budget_usd", pyFloat(defaultBudget(deps)));
  return { roles, team };
}

/** Funkcja dotyczy: zlecenie, budżet i uwagi z `[zlecenie]+[budżet USD]+[uwagi]` albo z samego zlecenia. */
function parse(deps: TeamDeps, argument: string, defaultBudgetValue: number = BUDGET_DEFAULT): PyDict {
  let text = pythonStrip(argument || "");
  if (!text) throw new TeamError(msg(deps, "work_mode.team.no_order"));
  let budgetText = "";
  let notes = "";
  if (text.startsWith("[")) {
    const match = ARGUMENT.exec(text);
    if (!match) throw new TeamError(msg(deps, "work_mode.team.syntax"));
    [text, budgetText, notes] = [pythonStrip(match[1] ?? ""), pythonStrip(match[2] ?? ""), pythonStrip(match[3] ?? "")];
    if (!text) throw new TeamError(msg(deps, "work_mode.team.empty_order"));
  }
  let budget = defaultBudgetValue;
  if (budgetText) {
    try {
      budget = parseFloatText(pythonStrip(budgetText.toLowerCase().replaceAll("usd", "").replaceAll("$", "").replaceAll(",", ".")));
    } catch (failure) {
      if (isValueErrorKind(failure)) throw new TeamError(msg(deps, "work_mode.team.budget_not_number", { value: pyRepr(budgetText) }));
      throw failure;
    }
    if (!(budget > 0 && budget <= BUDGET_MAX)) throw new TeamError(msg(deps, "work_mode.team.budget_range", { max: formatG(BUDGET_MAX) }));
  }
  return { task: headCodePoints(text, 4000), budget_usd: pyFloat(Number(formatFixed(budget, 2))), notes: headCodePoints(notes, 2000) };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function sessionDirectory(deps: TeamDeps, session: string): string {
  const explicit = pythonStrip(deps.env["DANACO_SESSION"] ?? "");
  const base = explicit.replace(/\/+$/, "");
  if (explicit && isDirectory(explicit) && base.slice(base.lastIndexOf("/") + 1).endsWith(headCodePoints(session, 8))) return explicit;
  return deps.limitsSessionDirectory(session);
}

/**
 * Funkcja dotyczy: plik stanu zespołu: w katalogu sesji, a bez niego w katalogu stanu hooka, poza zasięgiem
 * modelu.
 */
function teamFile(deps: TeamDeps, session: string): string {
  const directory = sessionDirectory(deps, session);
  if (directory) return joinPath(directory, FILE_NAME);
  return joinPath(joinPath(joinPath(deps.stateDirectory(), "zespol"), `${safeSession(session)}.json`), "").replace(/\/$/, "");
}

function load(deps: TeamDeps, session: string): PyDict | null {
  try {
    const data = parsePythonJson(decodeText(readPythonFile(teamFile(deps, session))));
    return isPyDict(data) && data["version"] === VERSION ? data : null;
  } catch (failure) {
    if (isOsErrorKind(failure) || isValueErrorKind(failure)) return null;
    throw failure;
  }
}

function save(deps: TeamDeps, session: string, doc: PyDict): string {
  const path = teamFile(deps, session);
  makeDirectories(dirname(path), 0o700);
  writeAtomically(deps.decisions, path, doc, 0o600);
  return path;
}

function workDir(deps: TeamDeps, session: string, settings?: PyDict): string {
  const config = settings && pyTruthy(settings) ? settings : rolesConfig(deps);
  const directory = sessionDirectory(deps, session);
  return directory ? joinPath(directory, pyStr(dictOf(config["team"])["work_dir"])) : joinPath(dirname(teamFile(deps, session)), "praca");
}

function roleText(id: string, role: PyDict): string {
  const parts = [`role="${id}"`, `(typ ${pyStr(role["type"] ?? null)}, model ${pyStr(role["model"] ?? null)}, effort ${pyStr(role["effort"] ?? null)}, max_turns ${pyStr(role["max_turns"] ?? null)}, budget_usd ${pyStr(role["budget_usd"] ?? null)}`];
  if (pyTruthy(role["worktree"])) parts.push(", worktree=true");
  return parts.join(" ") + ")";
}

/** Funkcja dotyczy: instrukcja koordynatora (sesja główna) dla modelu. */
function instruction(deps: TeamDeps, doc: PyDict, config: PyDict): string {
  const roles = dictOf(config["roles"]);
  const configured = dictOf(config["team"])["default_roles"];
  const defaults = (pyTruthy(configured) ? (configured as string[]) : []).filter((role) => Object.hasOwn(roles, role));
  const lines = msg(deps, "work_mode.team.instruction", { id: doc["id"] as string, budget: formatG(doc["budget_usd"]), order: doc["task"] as string }).split("\n");
  if (pyTruthy(doc["notes"])) lines.push(msg(deps, "work_mode.team.instruction_notes", { notes: doc["notes"] as string }));
  lines.push(...msg(deps, "work_mode.team.instruction_steps", {
    work_dir: doc["work_dir"] as string, budget: formatG(doc["budget_usd"]), roles: defaults.map((role) => roleText(role, roles[role] as PyDict)).join("; "),
  }).split("\n"));
  return lines.join("\n");
}

/**
 * `/team`: zapisuje `zespol.json` i `stan["team"]`; zwraca tekst dla Danaco Official i instrukcję
 * dla modelu.
 */
function start(deps: TeamDeps, state: PyDict, session: string, argument: string, cwd: string): [string, string] {
  const config = rolesConfig(deps);
  if (!Object.hasOwn(state, "team")) setKey(state, "team", emptyTeam());
  const team = state["team"] as PyDict;
  const current = load(deps, session);
  const teamSettings = dictOf(config["team"]);
  const data = parse(deps, argument, pyNumber(pyTruthy(teamSettings["budget_usd"]) ? teamSettings["budget_usd"] : BUDGET_DEFAULT));
  if (pyTruthy(team["active"]) && current && current["state"] === "active") {
    if (current["task"] === data["task"]) return [msg(deps, "work_mode.team.already_running_same", { id: current["id"] as string }), instruction(deps, current, config)];
    throw new TeamError(msg(deps, "work_mode.team.already_running", { id: current["id"] as string }));
  }
  const directory = workDir(deps, session, config);
  makeDirectories(directory, 0o700);
  const roles: PyDict = {};
  for (const [key, role] of Object.entries(dictOf(config["roles"]))) {
    const copy: PyDict = {};
    for (const property of ["label", "type", "model", "effort", "max_turns", "budget_usd", "worktree"]) setKey(copy, property, (dictOf(role)[property] ?? null) as PyValue);
    setKey(roles, key, copy);
  }
  const doc: PyDict = {
    version: VERSION, id: Buffer.from(deps.randomBytes(4)).toString("hex"), session, account: deps.account(), state: "active", task: data["task"] as string, notes: data["notes"] as string,
    budget_usd: data["budget_usd"] as PyValue, since: utcStamp(deps), stopped_at: null, cwd, work_dir: directory, orders: [], cost_usd: pyFloat(0), debugger: { started: {}, reported: {} }, roles, updated_at: utcStamp(deps),
  };
  save(deps, session, doc);
  for (const [key, value] of [["active", true], ["id", doc["id"]], ["since", doc["since"]], ["budget_usd", doc["budget_usd"]], ["stopped_at", null], ["refreshed_at", pyFloat(0)]] as [string, PyValue][]) setKey(team, key, value);
  const roleConfig = dictOf(config["roles"]);
  const configuredRoles = teamSettings["default_roles"];
  const labels = (pyTruthy(configuredRoles) ? (configuredRoles as string[]) : []).filter((role) => Object.hasOwn(roleConfig, role)).map((role) => pyStr(dictOf(roleConfig[role])["label"]));
  const text = msg(deps, "work_mode.team.started", { count: labels.length, roles: labels.join(", "), budget: formatG(doc["budget_usd"]), file: teamFile(deps, session) });
  exportOrders(deps, session, doc);
  return [text, instruction(deps, doc, config)];
}

function teamAgents(deps: TeamDeps, session: string, port?: AgentsPort | null): PyDict[] {
  const agents = port ?? deps.agents();
  if (agents === null) return [];
  try {
    return agents.sessionAgents(session).filter((agent) => pyTruthy(agent["rola"]));
  } catch {
    return [];
  }
}

function orderOf(agent: PyDict, port: AgentsPort): PyDict {
  const tree = pyTruthy(agent["worktree"]) ? dictOf(agent["worktree"]) : {};
  return {
    id: toInteger(agent["nr"]), role: pyStr(pyTruthy(agent["rola"]) ? agent["rola"] : ""), role_label: pyStr(pyTruthy(agent["rola_nazwa"]) ? agent["rola_nazwa"] : ""),
    state: STATES[pyStr(agent["stan"] ?? null)] ?? "error", title: headCodePoints(pyStr(pyTruthy(agent["opis"]) ? agent["opis"] : ""), 200),
    cost_usd: pyFloat(Number(formatFixed(port.agentCost(agent), 4))), budget_usd: pyFloat(pyNumber(pyTruthy(agent["budget_usd"]) ? agent["budget_usd"] : 0)),
    model: port.shortModel(agent["model"] ?? null), effort: pyTruthy(agent["effort"]) ? (agent["effort"] as string) : "", max_turns: toInteger(pyTruthy(agent["max_turns"]) ? agent["max_turns"] : 0),
    write_scope: (pyTruthy(agent["write_scope"]) ? (agent["write_scope"] as PyValue[]) : []) as PyValue[], worktree_branch: (tree["branch"] ?? null) as PyValue,
    started_at: (agent["start"] ?? null) as PyValue, ended_at: (agent["koniec"] ?? null) as PyValue, turns: toInteger(pyTruthy(agent["tur"]) ? agent["tur"] : 0), stop_reason: (agent["powod_zatrzymania"] ?? null) as PyValue,
  };
}

function fingerprint(doc: PyDict): string {
  const rest: PyDict = {};
  for (const [key, value] of Object.entries(doc)) if (!["updated_at", "refreshed_ts", "export_digest"].includes(key)) setKey(rest, key, value);
  return createHash("sha256").update(pythonDumps(rest, true, false), "utf-8").digest("hex").slice(0, 16);
}

/**
 * Odświeża `zespol.json` i eksport z danych agentów zespołu, uruchamia i rozlicza debugera po
 * etapie; zwraca wiersze dla koordynatora.
 */
function refresh(deps: TeamDeps, session: string, force = false, profile = ""): string[] {
  const doc = load(deps, session);
  if (!doc) return [];
  if (!force && nowSeconds(deps) - pyNumber(pyTruthy(doc["refreshed_ts"]) ? doc["refreshed_ts"] : 0) < REFRESH_INTERVAL_SECONDS) return [];
  const port = deps.agents();
  if (port === null) return [];
  const before = fingerprint(doc);
  const agents = teamAgents(deps, session, port);
  const orders = agents.map((agent) => orderOf(agent, port));
  setKey(doc, "orders", orders);
  setKey(doc, "cost_usd", orders.length === 0 ? 0 : pyFloat(Number(formatFixed(orders.reduce((sum, order) => sum + pyNumber(order["cost_usd"]), 0), 4))));
  let messages: string[] = [];
  if (doc["state"] === "active") messages = debuggerAfterStage(deps, session, doc, agents, port);
  setKey(doc, "refreshed_ts", pyFloat(nowSeconds(deps)));
  if (fingerprint(doc) !== before || messages.length > 0) setKey(doc, "updated_at", utcStamp(deps));
  save(deps, session, doc);
  exportOrders(deps, session, doc, profile);
  return messages;
}

/** Dokument work-orders v1, z którego korzysta rdzeń i panel. */
function exportDocument(deps: TeamDeps, doc: PyDict, profile = ""): PyDict {
  const orders = pyTruthy(doc["orders"]) ? (doc["orders"] as PyDict[]) : [];
  const working = orders.some((order) => order["state"] === "starting" || order["state"] === "working");
  const status = doc["state"] === "stopped" ? "stopped" : working ? "working" : "idle";
  return {
    version: VERSION, updated_at: pyTruthy(doc["updated_at"]) ? (doc["updated_at"] as string) : utcStamp(deps),
    session: { id: doc["session"] as string, account: pyTruthy(doc["account"]) ? (doc["account"] as string) : deps.account(), place: profile || deps.env["DANACO_PROFILE"] || "", title: headCodePoints(pyStr(pyTruthy(doc["task"]) ? doc["task"] : ""), 200), status },
    team: {
      id: doc["id"] as string, state: Object.hasOwn(doc, "state") ? (doc["state"] as string) : "active", task: headCodePoints(pyStr(pyTruthy(doc["task"]) ? doc["task"] : ""), 4000),
      budget_usd: pyFloat(pyNumber(pyTruthy(doc["budget_usd"]) ? doc["budget_usd"] : 0)), cost_usd: pyFloat(pyNumber(pyTruthy(doc["cost_usd"]) ? doc["cost_usd"] : 0)), started_at: (doc["since"] ?? null) as PyValue, stopped_at: (doc["stopped_at"] ?? null) as PyValue,
    },
    orders: [...orders],
  };
}

function exportDirectory(deps: TeamDeps): string {
  const slot = hostPath("server", `danaco-cache/${EXPORT_RELATIVE_DIRECTORY}`, deps.env);
  return deps.env["DANACO_WORK_ORDERS_DIR"] ?? (slot !== "" ? slot : join(dataHome({ env: deps.env }), "work-orders"));
}

/**
 * Zapis atomowy `<konto>-<sesja8>.json` w katalogu systemowym, gdy treść się zmieniła; pusty
 * napis bez katalogu albo bez zmian.
 */
function exportOrders(deps: TeamDeps, session: string, doc: PyDict, profile = ""): string {
  const directory = exportDirectory(deps);
  if (!directory || directory === "off" || !isDirectory(directory)) return "";
  const document = exportDocument(deps, doc, profile);
  const withoutTime: PyDict = {};
  for (const [key, value] of Object.entries(document)) if (key !== "updated_at") setKey(withoutTime, key, value);
  const digest = createHash("sha256").update(pythonDumps(withoutTime, true, true), "utf-8").digest("hex").slice(0, 16);
  const path = joinPath(directory, exportFileName(pyStr((document["session"] as PyDict)["account"]), doc["session"] as string));
  if (doc["export_digest"] === digest && existsSync(path)) return "";
  try {
    writeAtomically(deps.decisions, path, document);
  } catch (failure) {
    if (isOsErrorKind(failure)) return "";
    throw failure;
  }
  setKey(doc, "export_digest", digest);
  try {
    save(deps, session, doc);
  } catch (failure) {
    if (!isOsErrorKind(failure)) throw failure;
  }
  return path;
}

/** Funkcja dotyczy: błędy dokumentu eksportu względem schematu `work-orders.schema.json` z podkatalogu `contracts`. */
function validate(deps: TeamDeps, document: PyDict): string[] {
  const schema = parsePythonJson(decodeText(readPythonFile(joinPath(joinPath(deps.workModeDirectory, "contracts"), "work-orders.schema.json"))));
  return validateDecisions(deps.decisions, document, dictOf(schema));
}

function commitsOf(port: AgentsPort, path: string, from: string): string[] {
  try {
    return port.git(["log", "--format=%h %s", `${from}..HEAD`], path).split(/\r\n|[\n\r\x0b\x0c\x1c-\x1e]/).filter((line) => pythonStrip(line) !== "");
  } catch {
    return [];
  }
}

function changedFiles(port: AgentsPort, path: string, from: string): string[] {
  let tracked: string[];
  let others: string[];
  try {
    tracked = port.git(["diff", "--name-only", `${from}..HEAD`], path).split(/\r\n|[\n\r\x0b\x0c\x1c-\x1e]/);
    others = port.git(["ls-files", "--others", "--exclude-standard"], path).split(/\r\n|[\n\r\x0b\x0c\x1c-\x1e]/);
  } catch {
    return [];
  }
  return [...new Set([...tracked, ...others])].filter((file) => pythonStrip(file) !== "");
}

function debuggerTask(deps: TeamDeps, executor: PyDict, files: string[], tree: PyDict): string {
  return msg(deps, "work_mode.team.debugger_task", { executor: executor["nr"] as number, branch: tree["branch"] as string, base: headCodePoints(pyStr(tree["base"]), 10), files: files.slice(0, 200).map((file) => `- ${file}`).join("\n") });
}

/**
 * Wykonawca gotowy od `debugger_delay_s` dostaje debugera na osobnej gałęzi; gotowy debuger
 * zgłasza wykonawcy listę commitów.
 */
function debuggerAfterStage(deps: TeamDeps, session: string, doc: PyDict, agents: PyDict[], port: AgentsPort): string[] {
  const config = rolesConfig(deps);
  const team = dictOf(config["team"]);
  if (!pyTruthy(team["debugger_after_stage"])) return [];
  if (!Object.hasOwn(doc, "debugger")) setKey(doc, "debugger", { started: {}, reported: {} });
  const registry = dictOf(doc["debugger"]);
  if (!Object.hasOwn(registry, "started")) setKey(registry, "started", {});
  if (!Object.hasOwn(registry, "reported")) setKey(registry, "reported", {});
  const started = registry["started"] as PyDict;
  const reported = registry["reported"] as PyDict;
  const messages: string[] = [];
  const delay = pyNumber(pyTruthy(team["debugger_delay_s"]) ? team["debugger_delay_s"] : 60);
  const byNumber = new Map<string, PyDict>(agents.map((agent) => [pyStr(agent["nr"]), agent]));
  for (const agent of agents) {
    if (agent["rola"] !== "executor" || !(agent["stan"] === "gotowy" || agent["stan"] === "zakonczony") || !pyTruthy(agent["worktree"])) continue;
    const key = `${pyStr(agent["nr"])}:${pyStr(pyTruthy(agent["tur"]) ? agent["tur"] : 0)}`;
    if (Object.hasOwn(started, key)) continue;
    const end = port.seconds(agent["koniec"] ?? null);
    if (end === null || nowSeconds(deps) - end < delay) continue;
    const tree = dictOf(agent["worktree"]);
    const files = changedFiles(port, pyStr(tree["path"]), pyStr(tree["base"]));
    if (files.length === 0) {
      setKey(started, key, { debugger: null, reason: "bez zmian" });
      continue;
    }
    let launched: PyDict;
    try {
      launched = port.launch(session, debuggerTask(deps, agent, files, tree), `debuger po etapie wykonawcy #${pyStr(agent["nr"])}`, { working_directory: pyStr(tree["path"]), role: "debugger", worktree: true, wait_seconds: 0, worktree_base: pyStr(tree["branch"]) });
    } catch (failure) {
      setKey(started, key, { debugger: null, reason: headCodePoints(pythonErrorText(failure), 300) });
      messages.push(msg(deps, "work_mode.team.debugger_failed", { executor: agent["nr"] as number, error: headCodePoints(pythonErrorText(failure), 200) }));
      continue;
    }
    setKey(started, key, { debugger: launched["nr"] as PyValue, executor: agent["nr"] as number, files: files.length });
    const branch = (pyTruthy(launched["worktree"]) ? dictOf(launched["worktree"]) : {})["branch"] ?? null;
    messages.push(msg(deps, "work_mode.team.debugger_started", { number: launched["nr"] as number, executor: agent["nr"] as number, files: files.length, branch: pyStr(branch) }));
  }
  for (const entry of Object.values(started)) {
    const record = pyTruthy(entry) ? dictOf(entry) : {};
    const debuggerNumber = record["debugger"];
    if (!pyTruthy(debuggerNumber) || Object.hasOwn(reported, pyStr(debuggerNumber))) continue;
    const debuggerAgent = byNumber.get(pyStr(debuggerNumber));
    if (!debuggerAgent || !["gotowy", "zakonczony", "blad", "zatrzymany"].includes(pyStr(debuggerAgent["stan"] ?? null))) continue;
    const tree = pyTruthy(debuggerAgent["worktree"]) ? dictOf(debuggerAgent["worktree"]) : {};
    const commits = pyTruthy(debuggerAgent["worktree"]) ? commitsOf(port, pyStr(Object.hasOwn(tree, "path") ? tree["path"] : ""), pyStr(Object.hasOwn(tree, "base") ? tree["base"] : "HEAD")) : [];
    const executor = record["executor"];
    setKey(reported, pyStr(debuggerNumber), { commits, at: utcStamp(deps) });
    if (commits.length > 0) {
      const report = deps.route("work_mode.team.debugger_report", { branch: pyStr(tree["branch"] ?? null), count: commits.length, commits: commits.slice(0, 30).map((commit) => `- ${commit}`).join("\n") });
      let delivery: string;
      try {
        port.message(session, toInteger(executor), report, FROM_DEBUGGER);
        delivery = msg(deps, "work_mode.team.report_sent", { executor: pyStr(executor) });
      } catch (failure) {
        delivery = msg(deps, "work_mode.team.report_not_sent", { executor: pyStr(executor), error: headCodePoints(pythonErrorText(failure), 120) });
      }
      messages.push(msg(deps, "work_mode.team.debugger_fixes", { number: pyStr(debuggerNumber), count: commits.length, branch: pyStr(tree["branch"] ?? null), delivery }));
    } else {
      messages.push(msg(deps, "work_mode.team.debugger_clean", { number: pyStr(debuggerNumber), executor: pyStr(executor), state: pyStr(debuggerAgent["stan"] ?? null) }));
    }
  }
  return messages;
}

/** Funkcja dotyczy: koszt per rola w tekście dla Danaco Official. */
function costsByRole(deps: TeamDeps, doc: PyDict): string {
  const sums = new Map<string, [number, number]>();
  for (const order of (pyTruthy(doc["orders"]) ? (doc["orders"] as PyDict[]) : [])) {
    const key = pyStr(pyTruthy(order["role_label"]) ? order["role_label"] : order["role"] ?? null);
    const entry = sums.get(key) ?? [0, 0];
    entry[0] += pyNumber(pyTruthy(order["cost_usd"]) ? order["cost_usd"] : 0);
    entry[1] += pyNumber(pyTruthy(order["budget_usd"]) ? order["budget_usd"] : 0);
    sums.set(key, entry);
  }
  if (sums.size === 0) return msg(deps, "work_mode.team.cost_none");
  return [...sums.entries()].map(([role, [cost, budget]]) => msg(deps, "work_mode.team.cost_role", { role, cost: formatFixed(cost, 2), budget: formatG(budget) })).join("; ")
    + msg(deps, "work_mode.team.cost_total", { cost: formatFixed(pyNumber(Object.hasOwn(doc, "cost_usd") ? doc["cost_usd"] : 0), 2) });
}

/** `/team-stop`: zatrzymuje agentów zespołu i zamyka zespół; tekst z kosztem per rola. */
function stop(deps: TeamDeps, state: PyDict, session: string): string {
  let doc = load(deps, session);
  if (!Object.hasOwn(state, "team")) setKey(state, "team", emptyTeam());
  const team = state["team"] as PyDict;
  if (!doc) {
    setKey(team, "active", false);
    return msg(deps, "work_mode.team.not_running");
  }
  const port = deps.agents();
  const stopped: string[] = [];
  for (const agent of teamAgents(deps, session, port)) {
    if (agent["stan"] === "uruchamianie" || agent["stan"] === "pracuje") {
      try {
        (port as AgentsPort).stopAgent(session, toInteger(agent["nr"]));
        stopped.push(`#${pyStr(agent["nr"])}`);
      } catch {
        continue;
      }
    }
  }
  setKey(doc, "state", "stopped");
  setKey(doc, "stopped_at", utcStamp(deps));
  save(deps, session, doc);
  refresh(deps, session, true);
  doc = load(deps, session) ?? doc;
  setKey(team, "active", false);
  setKey(team, "stopped_at", doc["stopped_at"] as PyValue);
  const agentsText = stopped.length > 0 ? msg(deps, "work_mode.team.stopped_agents", { list: stopped.join(", ") }) : msg(deps, "work_mode.team.stopped_none");
  return msg(deps, "work_mode.team.stopped", { id: doc["id"] as string, agents: agentsText, costs: costsByRole(deps, doc) });
}

/** Funkcja dotyczy: widok `/team-list`: nagłówek zespołu i wiersz na agenta. */
function listText(deps: TeamDeps, session: string): string {
  refresh(deps, session, true);
  const doc = load(deps, session);
  if (!doc) return msg(deps, "work_mode.team.none_in_session");
  const lines = [msg(deps, "work_mode.team.list_header", {
    id: doc["id"] as string, state: msg(deps, doc["state"] === "active" ? "work_mode.team.state_active" : "work_mode.team.state_stopped"), budget: formatG(doc["budget_usd"]),
    cost: formatFixed(pyNumber(Object.hasOwn(doc, "cost_usd") ? doc["cost_usd"] : 0), 2), order: headCodePoints(pyStr(doc["task"]), 120),
  })];
  if (!pyTruthy(doc["orders"])) lines.push(msg(deps, "work_mode.team.no_agents"));
  for (const order of (pyTruthy(doc["orders"]) ? (doc["orders"] as PyDict[]) : [])) {
    const branch = pyTruthy(order["worktree_branch"]) ? pyStr(order["worktree_branch"]) : (headCodePoints((order["write_scope"] as string[]).join(", "), 80) || "-");
    lines.push(`  #${pyStr(order["id"])}  ${pad(pyStr(pyTruthy(order["role_label"]) ? order["role_label"] : order["role"]), 10)} ${pad(NAMES_STATES[order["state"] as string] ?? pyStr(order["state"]), 11)} `
      + `${pad(pyStr(order["model"]), 10)} ${pad(pyTruthy(order["effort"]) ? pyStr(order["effort"]) : "-", 6)} ${formatFixed(pyNumber(order["cost_usd"]), 2)}/${formatG(order["budget_usd"])} USD  ${branch}`);
  }
  lines.push(msg(deps, "work_mode.team.list_footer"));
  return lines.join("\n");
}

/** Numery agentów wskazane numerem, nazwą roli albo `#numer`. */
function numbers(deps: TeamDeps, session: string, designation: string): number[] {
  const name = pythonStrip(designation || "").replace(/^#+/, "").toLowerCase();
  const agents = teamAgents(deps, session);
  if (/^\p{Nd}+$/u.test(name) && name !== "") {
    const number = toInteger(name);
    return agents.some((agent) => agent["nr"] === number) ? [number] : [];
  }
  const port = deps.agents();
  let role: string;
  try {
    if (port === null) throw new PythonAttributeError("'NoneType' object has no attribute 'role_id'");
    role = port.roleId(name);
  } catch {
    return [];
  }
  return agents.filter((agent) => agent["rola"] === role).map((agent) => agent["nr"] as number);
}

function previewText(deps: TeamDeps, session: string, argument: string): string {
  const port = deps.agents();
  if (port === null) return msg(deps, "work_mode.team.module_unavailable");
  const designation = pythonStrip(argument || "");
  const selected = designation ? numbers(deps, session, designation) : teamAgents(deps, session, port).filter((agent) => agent["stan"] === "uruchamianie" || agent["stan"] === "pracuje").map((agent) => agent["nr"] as number);
  if (selected.length === 0) return designation ? msg(deps, "work_mode.team.no_agent_named", { name: designation }) : msg(deps, "work_mode.team.no_agent_working");
  const lines = selected.length === 1 ? 12 : 4;
  return selected.map((number) => port.previewText(session, number, lines)).join("\n\n");
}

function writeText(deps: TeamDeps, session: string, argument: string): string {
  const port = deps.agents();
  if (port === null) return msg(deps, "work_mode.team.module_unavailable");
  const stripped = pythonStrip(argument || "");
  const parts = stripped === "" ? [] : (() => {
    const found = new RegExp("^(\\S+)\\s+([\\s\\S]*)$", "u").exec(stripped);
    return found ? [found[1] as string, found[2] as string] : [stripped];
  })();
  if (parts.length < 2 || !pythonStrip(parts[1] as string)) return msg(deps, "work_mode.team.write_usage");
  const selected = numbers(deps, session, parts[0] as string);
  if (selected.length === 0) return msg(deps, "work_mode.team.no_agent", { name: parts[0] as string });
  const results: string[] = [];
  for (const number of selected) {
    try {
      const data = port.message(session, number, parts[1] as string, "Danaco Official");
      const resumed = pyTruthy(data["_wznowiony"]);
      results.push(`#${String(number)}: ` + msg(deps, resumed ? "work_mode.team.resumed" : "work_mode.team.next_step"));
    } catch (failure) {
      results.push(`#${String(number)}: ${pythonErrorText(failure)}`);
    }
  }
  return msg(deps, "work_mode.team.message_result", { results: results.join("; ") });
}

/** Funkcja dotyczy: widoki `/team-list`, `/team-preview` i `/team-write`; wynik tylko dla Danaco Official. */
function view(deps: TeamDeps, session: string, action: string, argument: string): string {
  try {
    if (action === "zespol-lista") return listText(deps, session);
    if (action === "zespol-podglad") return previewText(deps, session, argument);
    return writeText(deps, session, argument);
  } catch (failure) {
    if (isOsErrorKind(failure)) return msg(deps, "work_mode.team.state_unavailable", { error: osErrorName(failure) });
    throw failure;
  }
}

/**
 * Funkcja dotyczy: zakres zapisu agenta z `DANACO_WRITE_SCOPE`: lista JSON albo ścieżki rozdzielone dwukropkiem.
 */
function writeScopeFromEnv(deps: TeamDeps): string[] {
  const raw = pythonStrip(deps.env["DANACO_WRITE_SCOPE"] ?? "");
  if (!raw) return [];
  try {
    const data = parsePythonJson(raw);
    if (Array.isArray(data)) return data.map((item) => pyStr(item)).filter((item) => pythonStrip(item) !== "");
  } catch (failure) {
    if (!isValueErrorKind(failure)) throw failure;
  }
  return raw.split(":").filter((item) => pythonStrip(item) !== "");
}

export {
  FILE_NAME, VERSION, REFRESH_INTERVAL_SECONDS, BUDGET_DEFAULT, BUDGET_MAX, FROM_DEBUGGER, STATES, NAMES_STATES, ROLE_DEFAULT, TeamError, defaultBudget, rolesConfig, parse, sessionDirectory,
  teamFile, load, save, workDir, instruction, start, teamAgents, orderOf, refresh, exportDocument, exportDirectory, exportOrders, validate, debuggerAfterStage, costsByRole, stop, listText,
  previewText, writeText, view, writeScopeFromEnv,
};
export type { AgentsPort, TeamDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
