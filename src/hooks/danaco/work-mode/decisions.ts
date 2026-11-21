// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/decisions.
//
// Odpowiedzialność: moduł składa listę spraw czekających na rozstrzygnięcie przez Danaco Official —
// na podstawie stanu sesji i skrzynki nadzorcy — udostępnia widok spraw oraz eksportuje je w
// ustalonym formacie na potrzeby prezentacji. Stan przechowuje jedynie to, czego nie da się
// odtworzyć: moment rozpoczęcia oczekiwania sprawy oraz sposób jej rozstrzygnięcia.
//
// Zależności: biblioteki standardowe node:crypto, node:fs i node:path, moduł config, typy Clock i
// HookMessages, moduły python-format i python-regex oraz moduły work-mode python-io, state i
// python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { closeSync, constants, fchmodSync, openSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import type { HookMessages } from "../messages.ts";
import type { MessageValues } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { hostPath } from "../host-slots.ts";
import { dataHome } from "../../../config/platform.ts";
import { headCodePoints, isOsError } from "./python-io.ts";
import { AttributeFailure } from "./state.ts";
import { PythonFloat, isPyDict, pyNumber, pyStr, pyTruthy, pythonDumps, pythonDumpsIndented, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Stała dotyczy: wersja formatu eksportu. */
const VERSION = 1;

/** Położenie domyślnego katalogu eksportu względem katalogu podręcznego; `off` w zmiennej wyłącza eksport. */
const SYSTEM_RELATIVE_DIRECTORY = "system/work-decisions";

/** Stała dotyczy: grupa DECISIONS: katalog eksportu. */
const DECISIONS = defineGroup("DECISIONS", { DIR: { kind: "optional" } });

/** Stała dotyczy: liczba rozstrzygniętych spraw w eksporcie. */
const RESOLVED_LIMIT = 20;

/** Stała dotyczy: prawa plików eksportu. */
const PERMISSIONS_FILE = 0o640;

/** Stała dotyczy: rodzaje spraw. */
const KINDS: readonly string[] = ["plan", "point-acceptance", "point-escalated", "verifier-unavailable", "supervisor-question",
  "supervisor-escalation", "limit", "loop", "resume"];

/** Stała dotyczy: stany punktów uznane za zakończone (moduł `evidence`). */
const STATES_FINISHED: readonly string[] = ["zaliczony", "zaakceptowany"];

/** Stała dotyczy: słowa wskazujące zmianę nieodwracalną. */
const IRREVERSIBLE = pythonRegex("wdro[żz]|usun|usuń|push|migrac|klucz|płatno|platno|produkcj", { ignoreCase: true });

/** Typ dotyczy: źródło sprawy z innego modułu trybów. */
interface IssueSource<T> {
  readonly ID_ISSUES: string;
  issue(argument: T): PyDict | null;
}

/** Typ dotyczy: zależności listy spraw: komunikaty, środowisko, proces, zegar i źródła spraw. */
interface DecisionDeps {
  readonly messages: HookMessages;
  readonly env: EnvSource;
  readonly pid: number;
  readonly clock: Clock;
  readonly supervisor: IssueSource<PyDict>;
  readonly loopGuard: IssueSource<PyDict>;
  readonly resume: IssueSource<string>;
}

/** Klasa dotyczy: błąd odpowiadający KeyError Pythona. */
class PythonKeyError extends Error {
  override name = "KeyError";
}

/** Wartość klucza słownika; brak zgłasza KeyError. */
function need(target: PyValue | undefined, key: string): PyValue {
  if (!isPyDict(target)) throw new AttributeFailure("object has no attribute 'get'");
  if (!Object.hasOwn(target, key)) throw new PythonKeyError(key);
  return target[key] as PyValue;
}

/** Funkcja dotyczy: wartość klucza słownika albo undefined. */
function pick(target: PyValue | undefined, key: string): PyValue | undefined {
  if (!isPyDict(target)) throw new AttributeFailure("object has no attribute 'get'");
  return Object.hasOwn(target, key) ? target[key] : undefined;
}

/** Napis z wartości; inny typ zgłasza TypeError. */
function textOf(value: PyValue | undefined): string {
  if (typeof value !== "string") throw new TypeError("object is not subscriptable");
  return value;
}

/** Komunikat z wartościami; liczby całkowite zostają liczbami, reszta w postaci str(). */
function say(deps: DecisionDeps, key: string, values: Record<string, PyValue | undefined> = {}): string {
  const converted: MessageValues = {};
  for (const [name, value] of Object.entries(values)) {
    converted[name] = typeof value === "number" && Number.isInteger(value) ? value : pyStr(value);
  }
  return deps.messages.text(key, converted);
}

/** Funkcja dotyczy: aktywny dowód w pojemniku `praca` albo `agenci`. */
function activeEvidence(container: PyValue | undefined): PyDict | null {
  const evidence = pick(container, "dowod");
  return isPyDict(evidence) && pyTruthy(evidence["aktywny"]) ? evidence : null;
}

/** Funkcja dotyczy: aktywny dowód stanu sesji: najpierw tryb pracy, potem agenci. */
function stateEvidence(state: PyDict): PyDict | null {
  const containers = [need(state, "praca"), need(state, "agenci")];
  return activeEvidence(containers[0]) ?? activeEvidence(containers[1]);
}

/** Funkcja dotyczy: sprawa w postaci słownika eksportu. */
function makeIssue(id: string, kind: string, number: number | null, title: string, summary: string, command: string,
  irreversible = false, options: readonly string[] = ["accept", "reject"]): PyDict {
  return { id, kind, point_nr: number, title: headCodePoints(title, 200), summary: headCodePoints(summary, 400), irreversible, options: [...options], command };
}

/** Funkcja dotyczy: sprawy z faz eskalacji nadzorcy, wykrywacza pętli i wznowienia bez postępu. */
function issuesLater(deps: DecisionDeps, state: PyDict): PyDict[] {
  const result: PyDict[] = [];
  const escalation = deps.supervisor.issue(state);
  if (escalation && pyTruthy(escalation)) {
    const summary = pyStr(pick(escalation, "summary") ?? "");
    result.push(makeIssue(deps.supervisor.ID_ISSUES, "supervisor-escalation", null, say(deps, "work_mode.decisions.escalation_title"), summary,
      say(deps, "work_mode.decisions.cmd_escalation", { id: deps.supervisor.ID_ISSUES })));
  }
  const loop = deps.loopGuard.issue(state);
  if (loop && pyTruthy(loop)) {
    const summary = pyStr(pick(loop, "summary") ?? "");
    result.push(makeIssue(deps.loopGuard.ID_ISSUES, "loop", null, say(deps, "work_mode.decisions.loop_title"), summary,
      say(deps, "work_mode.decisions.cmd_loop", { id: deps.loopGuard.ID_ISSUES })));
  }
  const resume = deps.resume.issue(pyStr(pyTruthy(state["sesja"]) ? state["sesja"] : ""));
  if (resume && pyTruthy(resume)) {
    const summary = pyStr(pick(resume, "summary") ?? "");
    result.push(makeIssue(deps.resume.ID_ISSUES, "resume", null, say(deps, "work_mode.decisions.resume_title"), summary,
      say(deps, "work_mode.decisions.cmd_resume", { id: deps.resume.ID_ISSUES })));
  }
  return result;
}

/** Funkcja dotyczy: sprawy czekające na Danaco Official wynikające ze stanu sesji. */
function collectIssues(deps: DecisionDeps, state: PyDict, unreadAnswers = 0): PyDict[] {
  const issues: PyDict[] = [];
  const evidence = stateEvidence(state);
  if (evidence && pyTruthy(evidence)) {
    if (evidence["etap"] === "plan") {
      if (pyTruthy(evidence["plan_escalated"])) {
        const notes = pyTruthy(evidence["plan_uwagi"]) ? (evidence["plan_uwagi"] as string[]) : [];
        const remarks = notes.slice(-1).join(" ");
        issues.push(makeIssue("plan", "plan", null, say(deps, "work_mode.decisions.plan_escalated_title"),
          remarks || say(deps, "work_mode.decisions.plan_escalated_summary"), say(deps, "work_mode.decisions.cmd_plan")));
      } else if (pyTruthy(evidence["plan_ready"]) && !pyTruthy(evidence["auto"])) {
        const summary = Object.hasOwn(evidence, "a") ? textOf(evidence["a"]) : "";
        issues.push(makeIssue("plan", "plan", null, say(deps, "work_mode.decisions.plan_ready_title"), summary, say(deps, "work_mode.decisions.cmd_plan")));
      }
    } else {
      const points = need(evidence, "punkty") as PyDict[];
      const failure = points.filter((p) => need(p, "stan") === "przekazany" && pick(p, "escalation") === "verifier");
      if (failure.length > 0) {
        const list = failure.map((p) => pyStr(need(p, "nr"))).join(", ");
        issues.push(makeIssue("w1", "verifier-unavailable", null, say(deps, "work_mode.decisions.verifier_title"),
          say(deps, "work_mode.decisions.verifier_summary", { points: list }), say(deps, "work_mode.decisions.cmd_verifier")));
      }
      for (const p of points) {
        const stateOfPoint = need(p, "stan");
        if (STATES_FINISHED.includes(stateOfPoint as string)) continue;
        const number = need(p, "nr");
        const command = (): string => say(deps, "work_mode.decisions.cmd_point", { nr: number });
        if (stateOfPoint === "przekazany" && pick(p, "escalation") !== "verifier") {
          const reason = need(p, "powod");
          const summary = pyTruthy(reason) ? reason : need(p, "kryterium");
          issues.push(makeIssue(`p${pyStr(number)}`, "point-escalated", number as number, textOf(need(p, "tytul")), textOf(summary), command()));
        } else if (need(p, "dowod") === "akceptacja" && stateOfPoint === "oczekuje") {
          const criterion = need(p, "kryterium");
          const irreversible = IRREVERSIBLE.test(`${pyStr(need(p, "tytul"))} ${pyStr(criterion)}`);
          issues.push(makeIssue(`p${pyStr(number)}`, "point-acceptance", number as number, textOf(need(p, "tytul")), textOf(criterion), command(), irreversible));
        }
      }
    }
  }
  const limit = pyTruthy(state["limit"]) ? (state["limit"] as PyDict) : {};
  const limitCase = pyTruthy(limit["case"]) ? (limit["case"] as PyDict) : {};
  if (pick(limitCase, "status") === "pending") {
    const id = Object.hasOwn(limitCase, "id") ? textOf(limitCase["id"]) : "l1";
    issues.push(makeIssue(id, "limit", null, say(deps, "work_mode.decisions.limit_title"), pyStr(pick(limitCase, "summary") ?? ""),
      say(deps, "work_mode.decisions.cmd_limit")));
  }
  issues.push(...issuesLater(deps, state));
  if (unreadAnswers) {
    issues.push(makeIssue("s1", "supervisor-question", null, say(deps, "work_mode.decisions.supervisor_answer_title"),
      say(deps, "work_mode.decisions.supervisor_answer_summary", { count: unreadAnswers }), say(deps, "work_mode.decisions.cmd_supervisor_answer"), false, ["accept"]));
  }
  return issues;
}

/** Rejestr spraw w stanie: `seen`, `actions`, `resolved` i `digest`. */
function issuesState(state: PyDict): PyDict {
  const empty = (): PyDict => ({ seen: {}, actions: {}, resolved: [], digest: "" });
  if (!Object.hasOwn(state, "decisions")) setKey(state, "decisions", empty());
  const result = state["decisions"];
  if (!isPyDict(result)) throw new AttributeFailure("object has no attribute 'setdefault'");
  for (const [key, value] of Object.entries(empty())) if (!Object.hasOwn(result, key)) setKey(result, key, value);
  return result;
}

/** Funkcja dotyczy: czas UTC w formacie ISO 8601 z sufiksem Z. */
function nowIso(clock: Clock): string {
  return new Date(Math.floor(clock.now() / 1000) * 1000).toISOString().slice(0, 19) + "Z";
}

/** Zapamiętuje, jak rozstrzygnięto sprawy. */
function noteAction(state: PyDict, ids: readonly string[], action: string): void {
  const actions = issuesState(state)["actions"] as PyDict;
  for (const id of ids) setKey(actions, id, action);
}

/** Uzupełnia `created_at` spraw i przenosi do `resolved` te, które przestały czekać. */
function syncIssues(deps: DecisionDeps, state: PyDict, issues: PyDict[], now?: string): PyDict[] {
  const time = now || nowIso(deps.clock);
  const registry = issuesState(state);
  const seen = registry["seen"] as PyDict;
  const actions = registry["actions"] as PyDict;
  const current = new Set(issues.map((issue) => issue["id"] as string));
  for (const issue of issues) {
    const id = issue["id"] as string;
    if (!Object.hasOwn(seen, id)) setKey(seen, id, { created_at: time, kind: issue["kind"] as string, title: issue["title"] as string });
    setKey(issue, "created_at", (seen[id] as PyDict)["created_at"] as PyValue);
  }
  for (const id of Object.keys(seen).filter((key) => !current.has(key))) {
    const entry = seen[id] as PyDict;
    delete seen[id];
    const resolution = Object.hasOwn(actions, id) ? (actions[id] as string) : "closed";
    delete actions[id];
    (registry["resolved"] as PyDict[]).push({ id, kind: entry["kind"] as string, title: entry["title"] as string, resolution, resolved_at: time });
  }
  registry["resolved"] = (registry["resolved"] as PyDict[]).slice(-RESOLVED_LIMIT);
  for (const id of Object.keys(actions).filter((key) => !current.has(key) && !Object.hasOwn(seen, key))) delete actions[id];
  return issues;
}

/** Funkcja dotyczy: odpowiedź na `/supervision-decisions`: tabela spraw z poleceniami. */
function textView(deps: DecisionDeps, issues: readonly PyDict[]): string {
  if (issues.length === 0) return say(deps, "work_mode.decisions.view_empty");
  const rows = [say(deps, "work_mode.decisions.view_header", { count: issues.length }), say(deps, "work_mode.decisions.view_columns")];
  for (const issue of issues) {
    const summary = pyTruthy(issue["summary"]) ? ` — ${pyStr(issue["summary"])}` : "";
    const created = Object.hasOwn(issue, "created_at") ? pyStr(issue["created_at"]) : "";
    rows.push(`${pyStr(issue["id"])} | ${pyStr(issue["kind"])} | ${pyStr(issue["title"])}${summary} | ${created} | /${pyStr(issue["command"])}`);
  }
  rows.push(say(deps, "work_mode.decisions.view_range"));
  return rows.join("\n");
}

/** Funkcja dotyczy: dokument eksportu w formacie v1. */
function exportDocument(state: PyDict, session: string, issues: readonly PyDict[], account: string, profile: string, title: string, time: string): PyDict {
  const work = pyTruthy(need(state["praca"], "wlaczona")) || pyTruthy(pick(need(state, "agenci"), "praca"));
  const status = issues.length > 0 ? "waiting-for-operator" : work ? "working" : "idle";
  const pending = issues.map((issue) => Object.fromEntries(Object.entries(issue).filter(([key]) => key !== "command")) as PyDict);
  return {
    version: VERSION,
    updated_at: time,
    session: { id: session, account, place: profile, title, status },
    pending,
    resolved_recent: [...(issuesState(state)["resolved"] as PyValue[]).slice(-RESOLVED_LIMIT)],
  };
}

/** Funkcja dotyczy: skrót treści dokumentu bez `updated_at`. */
function fingerprint(document: PyDict): string {
  const withoutTime = Object.fromEntries(Object.entries(document).filter(([key]) => key !== "updated_at")) as PyDict;
  return createHash("sha256").update(Buffer.from(pythonDumps(withoutTime, true, false), "utf8")).digest("hex").slice(0, 16);
}

/** Funkcja dotyczy: zapis atomowy dokumentu z jawnymi prawami pliku. */
function writeAtomically(deps: Pick<DecisionDeps, "pid">, path: string, document: PyDict, permissions = PERMISSIONS_FILE): void {
  const temporary = join(dirname(path), `.${basename(path)}.${deps.pid}.tmp`);
  const descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC, permissions);
  try {
    try {
      fchmodSync(descriptor, permissions);
      writeSync(descriptor, Buffer.from(pythonDumpsIndented(document, 1, false) + "\n", "utf8"));
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, path);
  } catch (failure) {
    try {
      unlinkSync(temporary);
    } catch (inner) {
      if (!isOsError(inner)) throw inner;
    }
    throw failure;
  }
}

/** Funkcja dotyczy: katalog eksportu spraw. */
function directorySystem(env: EnvSource): string {
  const slot = hostPath("server", `danaco-cache/${SYSTEM_RELATIVE_DIRECTORY}`, env);
  return readGroup(DECISIONS, env).DIR ?? (slot !== "" ? slot : join(dataHome({ env }), "work-decisions"));
}

/** Funkcja dotyczy: nazwa pliku eksportu konta i sesji. */
function exportFileName(account: string, session: string): string {
  return `${account}-${headCodePoints(session.replace(/[^A-Za-z0-9]/g, ""), 8) || "sesja"}.json`;
}

/** Czy ścieżka jest katalogiem. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function exportIssues(deps: DecisionDeps, state: PyDict, session: string, issues: readonly PyDict[], account: string, profile = "",
  title = "", sessionDirectory = ""): string[] {
  const document = exportDocument(state, session, issues, account, profile, title, nowIso(deps.clock));
  const registry = issuesState(state);
  const digest = fingerprint(document);
  if (registry["digest"] === digest) return [];
  const written: string[] = [];
  const targets: string[] = [];
  const system = directorySystem(deps.env);
  if (system && system !== "off" && isDirectory(system)) targets.push(join(system, exportFileName(account, session)));
  if (sessionDirectory && isDirectory(sessionDirectory)) targets.push(join(sessionDirectory, "decyzje.json"));
  for (const path of targets) {
    try {
      writeAtomically(deps, path, document);
      written.push(path);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }
  registry["digest"] = digest;
  return written;
}

/** Funkcja dotyczy: odpowiednik repr() Pythona dla wartości JSON. */
function pyRepr(value: PyValue | undefined): string {
  if (typeof value === "string") {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    const body = value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, (c) => "\\x" + c.charCodeAt(0).toString(16).padStart(2, "0"));
    return quote + (quote === "'" ? body.replace(/'/g, "\\'") : body) + quote;
  }
  if (Array.isArray(value)) return "[" + value.map((item) => pyRepr(item)).join(", ") + "]";
  if (isPyDict(value)) return "{" + Object.entries(value).map(([key, item]) => `${pyRepr(key)}: ${pyRepr(item)}`).join(", ") + "}";
  return pyStr(value);
}

/** Funkcja dotyczy: równość wartości jak `==` Pythona (1 == 1.0 == True). */
function pyEquals(left: PyValue | undefined, right: PyValue | undefined): boolean {
  const numeric = (value: PyValue | undefined): boolean => typeof value === "number" || typeof value === "boolean" || value instanceof PythonFloat;
  if (numeric(left) && numeric(right)) return pyNumber(left) === pyNumber(right);
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((item, index) => pyEquals(item, right[index]));
  if (isPyDict(left) && isPyDict(right)) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && pyEquals(left[key], right[key]));
  }
  return left === right;
}

/** Czy wartość ma typ schematu. */
function typeMatches(value: PyValue | undefined, type: string): boolean {
  const isInteger = typeof value === "number" && Number.isInteger(value);
  const isNumber = typeof value === "number" || value instanceof PythonFloat;
  if (type === "integer") return isInteger;
  if (type === "number") return isNumber;
  const matches: Record<string, boolean> = {
    object: isPyDict(value),
    array: Array.isArray(value),
    string: typeof value === "string",
    boolean: typeof value === "boolean",
    null: value === null,
  };
  if (!Object.hasOwn(matches, type)) throw new PythonKeyError(type);
  return matches[type] as boolean;
}

/** Błędy walidacji wartości względem podzbioru JSON Schema; pusta lista oznacza zgodność. */
function validate(deps: DecisionDeps, value: PyValue | undefined, schema: PyDict, path = "$", root?: PyDict): string[] {
  const top = root && pyTruthy(root) ? root : schema;
  let current = schema;
  if (Object.hasOwn(schema, "$ref")) current = need(need(top, "$defs"), (schema["$ref"] as string).split("/").at(-1) as string) as PyDict;
  const errors: string[] = [];
  const declared = pick(current, "type");
  if (declared !== undefined && declared !== null) {
    const types = typeof declared === "string" ? [declared] : (declared as string[]);
    if (!types.some((type) => typeMatches(value, type))) return [`${path}: oczekiwano typu ${types.join("/")}`];
  }
  if (Object.hasOwn(current, "const") && !pyEquals(value, current["const"])) errors.push(`${path}: oczekiwano ${pyRepr(current["const"])}`);
  if (Object.hasOwn(current, "enum") && !(current["enum"] as PyValue[]).some((item) => pyEquals(value, item))) {
    errors.push(deps.messages.text("work_mode.decisions.schema_enum", { path, values: pyRepr(current["enum"]) }));
  }
  if (typeof value === "string") {
    if (Object.hasOwn(current, "pattern") && !pythonRegex(current["pattern"] as string).test(value)) {
      errors.push(`${path}: nie pasuje do wzorca ${current["pattern"] as string}`);
    }
    if (Array.from(value).length < pyNumber(Object.hasOwn(current, "minLength") ? current["minLength"] : 0)) {
      errors.push(deps.messages.text("work_mode.decisions.schema_short", { path }));
    }
  }
  if (typeof value === "number" && Number.isInteger(value) && Object.hasOwn(current, "minimum") && value < pyNumber(current["minimum"])) {
    errors.push(deps.messages.text("work_mode.decisions.schema_minimum", { path }));
  }
  if (isPyDict(value)) {
    for (const key of (Object.hasOwn(current, "required") ? (current["required"] as string[]) : [])) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}: brak pola ${key}`);
    }
    const properties = Object.hasOwn(current, "properties") ? (current["properties"] as PyDict) : {};
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) errors.push(...validate(deps, item, properties[key] as PyDict, `${path}.${key}`, top));
      else if (current["additionalProperties"] === false) errors.push(`${path}: nieznane pole ${key}`);
    }
  }
  if (Array.isArray(value)) {
    const maxItems = Object.hasOwn(current, "maxItems") ? pyNumber(current["maxItems"]) : value.length;
    if (value.length > maxItems) errors.push(deps.messages.text("work_mode.decisions.schema_items", { path }));
    if (Object.hasOwn(current, "items")) value.forEach((item, index) => errors.push(...validate(deps, item, current["items"] as PyDict, `${path}[${index}]`, top)));
  }
  return errors;
}

export { VERSION, SYSTEM_RELATIVE_DIRECTORY, DECISIONS, RESOLVED_LIMIT, PERMISSIONS_FILE, KINDS, STATES_FINISHED, IRREVERSIBLE };
export { collectIssues, issuesState, nowIso, noteAction, syncIssues, textView, exportDocument, fingerprint, writeAtomically };
export { directorySystem, exportFileName, exportIssues, validate };
export type { DecisionDeps, IssueSource };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
