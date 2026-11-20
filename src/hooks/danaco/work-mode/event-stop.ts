// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-stop.
//
// Odpowiedzialność: moduł obsługuje zdarzenie zakończenia tury — zamknięcie pracy z dowodem, ocenę
// planu w trybie autonomicznym, weryfikator działający w procesie odłączonym oraz rozstrzygnięcie,
// czy tura może zakończyć się.
//
// Zależności: biblioteki standardowe node:crypto i node:fs, moduły guards/python-os, messages i
// python-format oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { PythonTypeError, PythonValueError } from "../guards/python-os.ts";
import { tagged } from "../messages.ts";
import { pythonStrip, render } from "../python-format.ts";
import { disableWorksAfterEvidence, reading, route, unreadAnswersSupervisor } from "./event-modes.ts";
import { HOOK_LABEL, emit, messageReading } from "./event-prompt.ts";
import type { StopContext } from "./event-stop-ports.ts";
import { pythonIntOrNull } from "./python-digits.ts";
import { isOsError, osErrorName } from "./python-io.ts";
import { dictStrict, isValueError, pyRepr, pyStrOf, pythonBasename, subscript } from "./python-string-ops.ts";
import { deepCopy, pyFloat, pyNumber, pyStr, pythonDumps, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { agentState, safeSession } from "./state.ts";
import type { Store } from "./state.ts";

/** Liczba znaków wyniku dowodu przechowywana w stanie; pełny wynik jest w katalogu wyników dowodów. */
const RESULT_LIMIT_IN_STATE = 1500;
const ORDER_LIMIT_IN_REASON = 1500;
const FAILURE_LIMIT = 300;
const PLAN_ERROR_LIMIT = 200;
const POINT_REASON_LIMIT = 400;
const DEFAULT_PLAN_LIMIT = 3;
const WORK_KEYS: readonly string[] = ["praca", "agenci"];

/** Pierwsze `limit` znaków (punktów kodowych) tekstu. */
function cut(text: string, limit: number): string {
  return Array.from(text).slice(0, limit).join("");
}

/** Odpowiednik `int(value)` dla wartości zapisanych w stanie. */
function intOf(value: unknown): number {
  if (typeof value === "number") return Math.trunc(value);
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const parsed = pythonIntOrNull(value);
    if (parsed === null) throw new PythonValueError(`invalid literal for int() with base 10: '${value}'`);
    return Number(parsed);
  }
  if (value !== null && typeof value === "object" && "value" in value) return Math.trunc(Number((value as { value: number }).value));
  throw new PythonTypeError("int() argument must be a string, a bytes-like object or a real number");
}

/** Odpowiednik `float(value)` dla wartości zapisanych w stanie. */
function floatOf(value: unknown): number {
  const number = pyNumber(value);
  if (!Number.isNaN(number)) return number;
  if (typeof value === "string") return Number(value);
  throw new PythonTypeError("float() argument must be a string or a real number");
}

/** Opis wyjątku w postaci `Nazwa: komunikat`, skrócony do limitu stanu. */
function failureText(failure: unknown): string {
  const error = failure as Error;
  return cut(`${error.name}: ${error.message}`, FAILURE_LIMIT);
}

/** Wartość słownika usunięta z niego (`dict.pop(key, None)`); brak klucza daje `undefined`. */
function pop(container: PyDict, key: string): PyValue | undefined {
  if (!Object.hasOwn(container, key)) return undefined;
  const value = container[key];
  delete container[key];
  return value;
}

/** Odpowiednik `repr(wyjątek)` dla błędów systemu plików: nazwa klasy i komunikat w cudzysłowie. */
function exceptionRepr(failure: unknown): string {
  return `${osErrorName(failure)}(${pyRepr((failure as Error).message)})`;
}

function joinParts(parts: readonly (string | undefined | null | false)[], separator: string): string {
  return parts.filter((part): part is string => typeof part === "string" && part !== "").join(separator);
}

function textOf(value: unknown): string {
  return pyTruthy(value as PyValue) ? pyStr(value) : "";
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Wynik hooka Stop: `block` odbija zakończenie tury, a komunikat widzi Danaco Official. */
function outputStop(ctx: StopContext, block: boolean, reason: string, message: string): number {
  const result: PyDict = {};
  if (block) Object.assign(result, { decision: "block", reason });
  if (message) result["systemMessage"] = message;
  if (Object.keys(result).length > 0) emit(ctx, result);
  return 0;
}

/** Walidator poleceń z planu: polecenie dowodu wykonuje hook, ale reguły twarde go nie omijają. */
function guardCommands(ctx: StopContext, cwd: string): (command: string) => string | null {
  return (command) => {
    const result = ctx.stop.hardRules("Bash", { command }, cwd, command);
    return result ? result[1] : null;
  };
}

function planHash(path: string): string {
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 16);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    return "";
  }
}

function verificationScope(ctx: StopContext, state: PyDict): string | null {
  for (const key of WORK_KEYS) {
    const evidence = ctx.stop.evidence.active(dictStrict(subscript(state, key)));
    if (evidence && pyTruthy(evidence["verification"])) return key;
  }
  return null;
}

/** Awaria procesu albo brak wyniku: kolejna próba, a po wyczerpaniu prób sprawy trafiają do Danaco Official. */
function failureVerifier(ctx: StopContext, evidence: PyDict, points: PyDict[], error: string, config: PyDict): string[] {
  const failures = intOf(evidence["verification_failures"] ?? 0) + 1;
  const limit = ctx.stop.verifier.attemptsNumber(config);
  if (failures < limit) {
    evidence["verification_failures"] = failures;
    return [route(ctx, "work_mode.event.verifier_unavailable_retry", { error, attempt: failures, limit })];
  }
  pop(evidence, "verification_failures");
  const messages: string[] = [];
  for (const point of points) {
    Object.assign(point, { stan: "przekazany", powod: cut(route(ctx, "work_mode.event.verifier_unavailable_reason", { error }), POINT_REASON_LIMIT), escalation: "verifier" });
    messages.push(route(ctx, "work_mode.event.verifier_point_escalated", { number: pyStr(point["nr"]), title: pyStr(point["tytul"]), limit, error }));
  }
  return messages;
}

/** Stosuje ocenę planu w trybie autonomicznym; odpowiedź dla modelu zostaje w `plan_reply`. */
function applyEvaluationPlan(ctx: StopContext, evidence: PyDict, verdict: PyDict, config: PyDict, verification: PyDict | null): string[] {
  const evidencePort = ctx.stop.evidence;
  const limit = Math.max(1, intOf(config["limit_planu"] ?? DEFAULT_PLAN_LIMIT));
  const attempts = ctx.stop.verifier.attemptsNumber(config);
  let error = pyTruthy(verdict["error"]) ? pyStr(verdict["error"]) : "";
  let evaluation: [string, string[], number[]] | null = null;
  if (!error) {
    try {
      evaluation = evidencePort.processEvaluationPlan(pyTruthy(verdict["answer"]) ? dictStrict(verdict["answer"]) : {});
    } catch (failure) {
      if (!isValueError(failure)) throw failure;
      error = (failure as Error).message;
    }
  }
  if (error) {
    const failures = intOf(evidence["plan_failures"] ?? 0) + 1;
    evidence["plan_reply"] = { block: false, reason: "" };
    const shortError = cut(error, PLAN_ERROR_LIMIT);
    if (failures < attempts) {
      evidence["plan_failures"] = failures;
      return [route(ctx, "work_mode.event.plan_verifier_unavailable_retry", { error: shortError, attempt: failures, limit: attempts })];
    }
    pop(evidence, "plan_failures");
    Object.assign(evidence, { plan_escalated: true, plan_uwagi: [route(ctx, "work_mode.event.plan_verifier_unavailable_reason", { error: shortError })] });
    return [route(ctx, "work_mode.event.plan_verifier_escalated", { limit: attempts, error: shortError })];
  }
  pop(evidence, "plan_failures");
  if (verification && pyTruthy(verification["plan_sha"]) && verification["plan_sha"] !== planHash(pyStr(subscript(evidence, "plan_plik")))) {
    evidence["plan_reply"] = { block: false, reason: "" };
    return [route(ctx, "work_mode.event.plan_changed")];
  }
  const [decision, remarks, required] = evaluation as [string, string[], number[]];
  if (decision === "zatwierdzony") {
    let points: PyDict[];
    try {
      points = evidencePort.loadPlanFile(pyStr(subscript(evidence, "plan_plik")));
    } catch (failure) {
      if (!isOsError(failure) && !isValueError(failure)) throw failure;
      evidence["plan_reply"] = { block: false, reason: "" };
      return [route(ctx, "work_mode.event.plan_load_failed", { error: (failure as Error).message })];
    }
    for (const number of required) {
      const point = evidencePort.find({ punkty: points }, number);
      if (point !== null) point["dowod"] = "akceptacja";
    }
    Object.assign(evidence, { etap: "wykonanie", punkty: points, przypomnienia: 0, plan_ready: false, plan_escalated: false, plan_zwroty: 0, plan_uwagi: [] });
    const acceptances = points.filter((point) => point["dowod"] === "akceptacja").length;
    const notes = remarks.join("; ");
    evidence["plan_reply"] = {
      block: true,
      reason: route(ctx, "work_mode.event.plan_approved_model", { count: points.length, plan: evidencePort.planDescription(evidence), instruction: evidencePort.EXECUTION_GUIDANCE })
        + (remarks.length > 0 ? ctx.deps.messages.appended("work_mode.event.plan_approved_notes_model", { notes }) : ""),
    };
    return [route(ctx, "work_mode.event.plan_approved", { count: points.length, acceptances }) + (remarks.length > 0 ? ctx.deps.messages.appended("work_mode.event.plan_approved_notes", { notes }) : "")];
  }
  evidence["plan_zwroty"] = intOf(evidence["plan_zwroty"] ?? 0) + 1;
  evidence["plan_uwagi"] = remarks.length > 0 ? remarks : [route(ctx, "work_mode.event.plan_returned_no_notes")];
  const list = (evidence["plan_uwagi"] as string[]).map((remark) => `- ${remark}`).join("\n");
  const returns = evidence["plan_zwroty"] as number;
  if (returns >= limit) {
    evidence["plan_escalated"] = true;
    evidence["plan_reply"] = { block: false, reason: "" };
    return [route(ctx, "work_mode.event.plan_returned_escalated", { count: returns, notes: list })];
  }
  evidence["plan_reply"] = { block: true, reason: route(ctx, "work_mode.event.plan_returned_model", { round: returns, limit, notes: list, path: pyStr(subscript(evidence, "plan_plik")) }) };
  return [route(ctx, "work_mode.event.plan_returned", { round: returns, limit, notes: list })];
}

/** Stosuje zapisany przez proces werdykt pod blokadą magazynu; stanu nie zapisuje. */
function applyPendingVerdict(ctx: StopContext, store: Store, session: string, state: PyDict, key: string, config: PyDict): [boolean, string[]] {
  const { evidence: evidencePort, verifier } = ctx.stop;
  const evidence = evidencePort.active(dictStrict(subscript(state, key)));
  const verification = evidence ? evidence["verification"] : undefined;
  if (!pyTruthy(verification) || evidence === null) return [false, []];
  const header = dictStrict(verification);
  const path = verifier.verdictPath(store.katalog, session, pyStr(header["id"]));
  const verdict = verifier.loadVerdict(path);
  if (verdict === null || verdict["id"] !== header["id"]) return [false, []];
  verifier.removeVerdict(path);
  pop(evidence, "verification");
  if (header["kind"] === "plan") return [true, applyEvaluationPlan(ctx, evidence, verdict, config, header)];
  evidence["etap"] = "wykonanie";
  const current = new Map(evidencePort.pointsToCheck(evidence).map((point) => [point["nr"] as number, point]));
  const numbers = Array.isArray(header["points"]) ? (header["points"] as number[]) : [];
  const evaluated = numbers.filter((number) => current.has(number)).map((number) => current.get(number) as PyDict);
  if (pyTruthy(verdict["error"])) return [true, failureVerifier(ctx, evidence, evaluated, cut(pyStr(verdict["error"]), FAILURE_LIMIT), config)];
  pop(evidence, "verification_failures");
  const results = verifier.resultsWithVerdict(verdict);
  for (const point of evaluated) {
    const result = results.get(point["nr"] as number) ?? {};
    point["zrzut"] = (Object.hasOwn(result, "zrzut") ? result["zrzut"] : "") as PyValue;
    point["wynik"] = cut(textOf(result["tekst"]), RESULT_LIMIT_IN_STATE);
  }
  return [true, evaluated.length > 0 ? evidencePort.applyVerdicts(evidence, evaluated, pyTruthy(verdict["answer"]) ? dictStrict(verdict["answer"]) : {}, config) : []];
}

/** Koniec zamknięcia pracy pod blokadą magazynu, po zapisaniu werdyktów w punktach. */
function resultAfterVerdicts(ctx: StopContext, store: Store, session: string, state: PyDict, key: string, evidence: PyDict, passed: string[], commandContext: string, commandMessage: string, cwd: string): number {
  const evidencePort = ctx.stop.evidence;
  const points = evidence["punkty"] as PyDict[];
  store.appendEntry({ zdarzenie: "dowod", sesja: session, punkty: Object.fromEntries(points.map((point) => [pyStr(point["nr"]), point["stan"] as PyValue])) });
  const earlier = (pop(evidence, "notices") as string[] | undefined) ?? [];
  const message = joinParts([commandMessage, ...earlier, ...passed], "\n\n");
  if (evidencePort.everythingFinished(evidence)) {
    disableWorksAfterEvidence(state, dictStrict(subscript(state, key)));
    store.save(state, { zdarzenie: "dowod-koniec", polecenia: [], zrodlo: "Stop", cwd });
    return outputStop(ctx, false, "", joinParts([message, route(ctx, "work_mode.event.evidence_finished", { table: evidencePort.table(evidence) })], "\n\n"));
  }
  store.save(state, null);
  if (points.some((point) => point["stan"] === "niezaliczony")) {
    return outputStop(ctx, true, joinParts([commandContext, evidencePort.reasonRejections(evidence)], "\n\n"), message);
  }
  const waiting = evidencePort.waitsOnDanacoOfficial(evidence);
  const list = waiting.map((point) => `- ${pyStr(point["nr"])}. ${pyStr(point["tytul"])} (${pyStr(point["stan"])}): ${pyTruthy(point["powod"]) ? pyStr(point["powod"]) : route(ctx, "work_mode.event.decided_by_official")}`).join("\n");
  return outputStop(ctx, false, "", joinParts([message, route(ctx, "work_mode.event.evidence_waiting", { list, table: evidencePort.table(evidence) })], "\n\n"));
}

/** Czy Stop ma zająć się oceną planu: plan gotowy w pliku, ocena trwa albo jej wynik czeka na dostarczenie. */
function planToEvaluations(ctx: StopContext, store: Store, session: string, key: string): boolean {
  const evidencePort = ctx.stop.evidence;
  const evidence = evidencePort.active(dictStrict(subscript(store.load(session), key)));
  if (evidence === null || !pyTruthy(evidence["auto"])) return false;
  if (pyTruthy(evidence["plan_reply"])) return true;
  if (evidence["etap"] !== "plan") return false;
  const verification = evidence["verification"];
  if (pyTruthy(verification)) return dictStrict(verification)["kind"] === "plan";
  if (pyTruthy(evidence["plan_escalated"])) return false;
  const path = pyStr(subscript(evidence, "plan_plik"));
  try {
    return isFile(path) && evidencePort.loadPlanFile(path).length > 0;
  } catch (failure) {
    if (!isOsError(failure) && !isValueError(failure)) throw failure;
    return false;
  }
}

/** Wynik oceny planu w odpowiedzi na Stop: odbicie z uwagami albo z planem, albo sam komunikat. */
function deliverEvaluationPlan(ctx: StopContext, store: Store, session: string, state: PyDict, evidence: PyDict, commandContext: string, commandMessage: string): number {
  const popped = pop(evidence, "plan_reply");
  const answer = pyTruthy(popped as PyValue) ? dictStrict(popped) : { block: false, reason: "" };
  pop(evidence, "delivery_pending");
  const earlier = (pop(evidence, "notices") as string[] | undefined) ?? [];
  store.save(state, null);
  const message = joinParts([commandMessage, ...earlier], "\n\n");
  return outputStop(ctx, pyTruthy(answer["block"]), joinParts([commandContext, pyStr(answer["reason"])], "\n\n"), message);
}

/** Zapisuje werdykt z błędem, gdy proces weryfikatora nie żyje albo weryfikacja przekroczyła czas. */
function writeTimeoutVerdict(ctx: StopContext, store: Store, session: string, verification: PyDict, config: PyDict, path: string, reasons: { timeout: string; died?: string }): void {
  const { verifier, process } = ctx.stop;
  if (existsSync(path)) return;
  const dead = ctx.deps.clock.now() / 1000 - floatOf(verification["start"] ?? 0) > verifier.deadThresholdSeconds() && !process.verifierAlive(store, session);
  if (dead || verifier.expired(verification, config)) {
    verifier.writeVerdict(path, { id: verification["id"] as PyValue, error: dead && reasons.died !== undefined ? reasons.died : reasons.timeout });
  }
}

function armVerifier(ctx: StopContext, event: PyDict, session: string, store: Store, description: string): void {
  try {
    ctx.stop.process.arm(event, session, store, "weryfikator", ctx.stop.verifier.processVerifier());
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    ctx.deps.diagnostics(`${description}: ${exceptionRepr(failure)}`);
  }
}

/** Stop w trybie autonomicznym przy gotowym planie: weryfikator planu w procesie odłączonym albo synchronicznie. */
function planEvaluation(ctx: StopContext, event: PyDict, store: Store, session: string, key: string, config: PyDict, commandContext: string, commandMessage: string): number {
  const { evidence: evidencePort, verifier } = ctx.stop;
  let arm = false;
  let toEvaluate: [PyDict, PyDict[], string] | null = null;
  let count = 0;
  const early = store.lock((): number | null => {
    const state = store.load(session);
    const evidence = evidencePort.active(dictStrict(subscript(state, key)));
    if (evidence === null) return 0;
    if (pyTruthy(evidence["plan_reply"])) return deliverEvaluationPlan(ctx, store, session, state, evidence, commandContext, commandMessage);
    const verification = evidence["verification"];
    if (pyTruthy(verification)) {
      const header = dictStrict(verification);
      writeTimeoutVerdict(ctx, store, session, header, config, verifier.verdictPath(store.katalog, session, pyStr(header["id"])), { timeout: route(ctx, "work_mode.event.verifier_timeout_plan") });
      const [applied, messages] = applyPendingVerdict(ctx, store, session, state, key, config);
      if (applied) {
        evidence["notices"] = [...((evidence["notices"] as string[] | undefined) ?? []), ...messages];
        return deliverEvaluationPlan(ctx, store, session, state, evidence, commandContext, commandMessage);
      }
      if (!pyTruthy(header["bounced"])) {
        header["bounced"] = true;
        store.save(state, null);
        return outputStop(ctx, true, joinParts([commandContext, route(ctx, "work_mode.event.plan_review_model")], "\n\n"), joinParts([commandMessage, route(ctx, "work_mode.event.plan_review_official")], "\n"));
      }
      header["quiet_stop"] = true;
      store.save(state, null);
      return outputStop(ctx, false, "", commandMessage);
    }
    const planPath = pyStr(subscript(evidence, "plan_plik"));
    const points = evidencePort.loadPlanFile(planPath);
    const preliminary = evidencePort.checkPreliminaryPlan(points);
    if (preliminary.length > 0) {
      evidence["notices"] = applyEvaluationPlan(ctx, evidence, { answer: { werdykt: "zwrocony", uwagi: preliminary } }, config, null);
      return deliverEvaluationPlan(ctx, store, session, state, evidence, commandContext, commandMessage);
    }
    if (!verifier.modeDetached()) {
      toEvaluate = [deepCopy(evidence), deepCopy(points), planHash(planPath)];
    } else {
      const created = verifier.newVerification(points.map((point) => point["nr"] as number), intOf(evidence["plan_failures"] ?? 0) + 1, key, "plan");
      Object.assign(created, { cwd: textOf(event["cwd"]), bounced: true, plan_sha: planHash(planPath) });
      evidence["verification"] = created;
      store.save(state, null);
      arm = true;
      count = points.length;
    }
    return null;
  });
  if (early !== null) return early;
  if (toEvaluate !== null) {
    const [snapshot, points, digest] = toEvaluate as [PyDict, PyDict[], string];
    const verdict: PyDict = { id: "sync" };
    try {
      verdict["answer"] = evidencePort.evaluatePlan(snapshot, points, config);
    } catch (failure) {
      verdict["error"] = failureText(failure);
    }
    return store.lock((): number => {
      const state = store.load(session);
      const evidence = evidencePort.active(dictStrict(subscript(state, key)));
      if (evidence === null) return 0;
      evidence["notices"] = applyEvaluationPlan(ctx, evidence, verdict, config, { plan_sha: digest });
      return deliverEvaluationPlan(ctx, store, session, state, evidence, commandContext, commandMessage);
    });
  }
  if (arm) armVerifier(ctx, event, session, store, "uzbrojenie weryfikatora planu nie powiodlo sie");
  return outputStop(ctx, true, joinParts([commandContext, route(ctx, "work_mode.event.plan_review_model")], "\n\n"), joinParts([commandMessage, route(ctx, "work_mode.event.plan_review_official_count", { count })], "\n"));
}

/** Eksport spraw czekających na Danaco Official po poleceniu i po Stop, gdy lista się zmieniła. */
function exportDecisions(ctx: StopContext, event: PyDict): void {
  const raw = textOf(event["session_id"]);
  const session = safeSession(raw);
  const store = ctx.deps.openStore();
  const { decisions } = ctx.stop;
  store.lock(() => {
    const state = store.load(session);
    let issues = decisions.collect(state, unreadAnswersSupervisor(ctx, store, session));
    const known = pyTruthy(state["decisions"]) ? dictStrict(state["decisions"]) : {};
    if (issues.length === 0 && !pyTruthy(known["seen"])) return;
    const before = pythonDumps(state["decisions"], true);
    issues = decisions.sync(state, issues);
    const env = ctx.deps.env;
    decisions.exportIssues(state, raw || session, issues, ctx.stop.evidence.accountCurrent(), env["DANACO_PROFILE"] ?? "", pythonBasename(textOf(event["cwd"]).replace(/\/+$/u, "")), env["DANACO_SESSION"] ?? "");
    if (pythonDumps(state["decisions"], true) !== before) store.save(state, null);
  });
}

/** Pierwsze zdarzenie po zapisaniu werdyktu: stan punktów jest aktualizowany, a komunikaty czekają na Stop. */
function applyVerdictsAtEvent(ctx: StopContext, event: PyDict): void {
  const session = safeSession(event["session_id"]);
  const store = ctx.deps.openStore();
  const prefix = `werdykt-${session}-`;
  let files: string[] = [];
  try {
    files = readdirSync(store.katalog);
  } catch {
    files = [];
  }
  if (!files.some((name) => name.startsWith(prefix) && name.endsWith(".json"))) return;
  const config = ctx.stop.evidence.configuration();
  store.lock(() => {
    const state = store.load(session);
    let changed = false;
    for (const key of WORK_KEYS) {
      const [applied, messages] = applyPendingVerdict(ctx, store, session, state, key, config);
      if (applied) {
        const evidence = dictStrict(dictStrict(subscript(state, key))["dowod"]);
        evidence["notices"] = [...((evidence["notices"] as string[] | undefined) ?? []), ...messages];
        evidence["delivery_pending"] = true;
        changed = true;
      }
    }
    if (changed) store.save(state, null);
  });
}

/** Zamknięcie pracy w trybie odłączonym: Stop wraca od razu, a dowody i weryfikatora liczy proces w tle. */
function verificationDetached(ctx: StopContext, event: PyDict, store: Store, session: string, key: string, config: PyDict, commandContext: string, commandMessage: string): number {
  const { evidence: evidencePort, verifier } = ctx.stop;
  const cwd = textOf(event["cwd"]);
  let arm = false;
  let points = "";
  const early = store.lock((): number | null => {
    const state = store.load(session);
    const evidence = evidencePort.active(dictStrict(subscript(state, key)));
    if (evidence === null) return 0;
    const verification = evidence["verification"];
    if (pyTruthy(pop(evidence, "delivery_pending") as PyValue)) return resultAfterVerdicts(ctx, store, session, state, key, evidence, [], commandContext, commandMessage, cwd);
    if (pyTruthy(verification)) {
      const header = dictStrict(verification);
      writeTimeoutVerdict(ctx, store, session, header, config, verifier.verdictPath(store.katalog, session, pyStr(header["id"])), {
        timeout: route(ctx, "work_mode.event.verifier_timeout"),
        died: route(ctx, "work_mode.event.verifier_process_died"),
      });
      const [applied, passed] = applyPendingVerdict(ctx, store, session, state, key, config);
      if (applied) return resultAfterVerdicts(ctx, store, session, state, key, evidence, passed, commandContext, commandMessage, cwd);
      const numbers = (header["points"] as PyValue[]).map((number) => pyStr(number)).join(", ");
      if (!pyTruthy(header["bounced"])) {
        header["bounced"] = true;
        store.save(state, null);
        return outputStop(ctx, true, joinParts([commandContext, route(ctx, "work_mode.event.verification_in_background_model")], "\n\n"), joinParts([commandMessage, route(ctx, "work_mode.event.verification_in_background_official", { points: numbers })], "\n"));
      }
      header["quiet_stop"] = true;
      store.save(state, null);
      return outputStop(ctx, false, "", commandMessage);
    }
    const toEvaluate = evidencePort.pointsToCheck(evidence);
    if (toEvaluate.length === 0) return resultAfterVerdicts(ctx, store, session, state, key, evidence, [], commandContext, commandMessage, cwd);
    const created = verifier.newVerification(toEvaluate.map((point) => point["nr"] as number), intOf(evidence["verification_failures"] ?? 0) + 1, key);
    Object.assign(created, { cwd, bounced: true });
    evidence["verification"] = created;
    evidence["etap"] = "weryfikacja";
    store.save(state, null);
    points = (created["points"] as PyValue[]).map((number) => pyStr(number)).join(", ");
    arm = true;
    return null;
  });
  if (early !== null) return early;
  if (arm) armVerifier(ctx, event, session, store, "uzbrojenie weryfikatora nie powiodlo sie");
  return outputStop(ctx, true, joinParts([commandContext, route(ctx, "work_mode.event.verification_in_background_model")], "\n\n"), joinParts([commandMessage, route(ctx, "work_mode.event.verification_in_background_official", { points })], "\n"));
}

/** Zamknięcie pracy z dowodem przy próbie zakończenia tury: dowody, weryfikator, werdykty i tabela końcowa. */
function closeEvidence(ctx: StopContext, event: PyDict, store: Store, session: string, agent: boolean, commandContext = "", commandMessage = ""): number {
  const { evidence: evidencePort, verifier } = ctx.stop;
  const config = evidencePort.configuration();
  const key = agent ? "agenci" : "praca";
  const cwd = textOf(event["cwd"]);
  if (!verifier.processVerifier() && planToEvaluations(ctx, store, session, key)) return planEvaluation(ctx, event, store, session, key, config, commandContext, commandMessage);
  let snapshot: PyDict = {};
  let toEvaluate: PyDict[] = [];
  let inProgress = false;
  const early = store.lock((): number | null => {
    const state = store.load(session);
    const evidence = evidencePort.active(dictStrict(subscript(state, key)));
    if (evidence === null) return 0;
    if (evidence["etap"] === "plan") {
      let points: PyDict[] = [];
      let error = "";
      const planPath = pyStr(subscript(evidence, "plan_plik"));
      try {
        points = isFile(planPath) ? evidencePort.loadPlanFile(planPath) : [];
        error = points.length > 0 ? "" : route(ctx, "work_mode.event.plan_file_missing", { path: planPath });
      } catch (failure) {
        if (!isOsError(failure) && !isValueError(failure)) throw failure;
        points = [];
        error = (failure as Error).message;
      }
      if (points.length > 0) {
        evidence["przypomnienia"] = 0;
        evidence["plan_ready"] = true;
        store.save(state, null);
        const table = points.map((point) => route(ctx, "work_mode.event.plan_row", { nr: pyStr(point["nr"]), title: pyStr(point["tytul"]), criterion: pyStr(point["kryterium"]), evidence: pyStr(point["dowod"]) })).join("\n");
        const ready = route(ctx, "work_mode.event.plan_ready", { path: planPath, count: points.length, table });
        return outputStop(ctx, false, "", joinParts([commandMessage, ready], "\n"));
      }
      evidence["przypomnienia"] = intOf(evidence["przypomnienia"] ?? 0) + 1;
      store.save(state, null);
      if ((evidence["przypomnienia"] as number) > intOf(config["limit_odbic"])) return outputStop(ctx, false, "", route(ctx, "work_mode.event.plan_not_created", { error }));
      const guidance = render(pyTruthy(evidence["auto"]) ? evidencePort.PLAN_GUIDANCE_AUTO : evidencePort.PLAN_GUIDANCE, { file: planPath });
      return outputStop(ctx, true, joinParts([commandContext, route(ctx, "work_mode.event.plan_not_ready", { error }), guidance], "\n\n"), commandMessage);
    }
    evidencePort.refreshExplanations(evidence);
    toEvaluate = evidencePort.pointsToCheck(evidence);
    snapshot = deepCopy(evidence);
    inProgress = pyTruthy(evidence["verification"]) || pyTruthy(evidence["delivery_pending"]);
    store.save(state, null);
    return null;
  });
  if (early !== null) return early;
  if (verifier.modeDetached() && !verifier.processVerifier() && (toEvaluate.length > 0 || inProgress)) {
    return verificationDetached(ctx, event, store, session, key, config, commandContext, commandMessage);
  }
  let results = new Map<number, PyDict>();
  let answer: PyDict = {};
  let verifierError = "";
  if (toEvaluate.length > 0) {
    try {
      [results, answer] = evidencePort.checkPoints(store, session, snapshot, deepCopy(toEvaluate), cwd, guardCommands(ctx, cwd));
    } catch (failure) {
      verifierError = failureText(failure);
    }
  }
  return store.lock((): number => {
    const state = store.load(session);
    const evidence = evidencePort.active(dictStrict(subscript(state, key)));
    if (evidence === null) return 0;
    if (verifierError) {
      store.save(state, null);
      return outputStop(ctx, false, "", joinParts([commandMessage, route(ctx, "work_mode.event.verifier_unavailable_sync", { error: verifierError })], "\n"));
    }
    const current = new Map(evidencePort.pointsToCheck(evidence).map((point) => [point["nr"] as number, point]));
    const evaluated = [...results.keys()].filter((number) => current.has(number)).map((number) => current.get(number) as PyDict);
    for (const point of evaluated) {
      const result = results.get(point["nr"] as number) as PyDict;
      point["zrzut"] = (Object.hasOwn(result, "zrzut") ? result["zrzut"] : "") as PyValue;
      point["wynik"] = cut(textOf(result["tekst"]), RESULT_LIMIT_IN_STATE);
    }
    const passed = evaluated.length > 0 ? evidencePort.applyVerdicts(evidence, evaluated, answer, config) : [];
    return resultAfterVerdicts(ctx, store, session, state, key, evidence, passed, commandContext, commandMessage, cwd);
  });
}

/** Treść procesu weryfikatora: dowody i weryfikator dla punktów z `dowod["verification"]`, werdykt do pliku i wznowienie tury. */
function loopVerifier(ctx: StopContext, event: PyDict, client: number | null, store: Store, session: string, diagnostics: (text: string) => void): number {
  const { evidence: evidencePort, verifier, process } = ctx.stop;
  const prepared = store.lock((): [string, PyDict, PyDict, PyDict[]] | null => {
    const state = store.load(session);
    const key = verificationScope(ctx, state);
    if (!key) return null;
    const evidence = dictStrict(dictStrict(subscript(state, key))["dowod"]);
    const verification = deepCopy(dictStrict(evidence["verification"]));
    const numbers = (verification["points"] as number[]) ?? [];
    return [key, verification, deepCopy(evidence), deepCopy(evidencePort.pointsToCheck(evidence).filter((point) => numbers.includes(point["nr"] as number)))];
  });
  if (prepared === null) return 0;
  const [, verification, snapshot, points] = prepared;
  const cwd = pyTruthy(verification["cwd"]) ? pyStr(verification["cwd"]) : textOf(event["cwd"]);
  const payload: PyDict = { id: verification["id"] as PyValue, finished: pyFloat(ctx.deps.clock.now() / 1000), results: {}, answer: {}, error: "" };
  try {
    if (verification["kind"] === "plan") {
      payload["answer"] = evidencePort.evaluatePlan(snapshot, evidencePort.loadPlanFile(pyStr(snapshot["plan_plik"])), evidencePort.configuration());
    } else {
      const [results, answer] = evidencePort.checkPoints(store, session, snapshot, points, cwd, guardCommands(ctx, cwd));
      payload["results"] = Object.fromEntries([...results.entries()].map(([number, result]) => [String(number), result]));
      payload["answer"] = answer;
    }
  } catch (failure) {
    payload["error"] = failureText(failure);
  }
  verifier.writeVerdict(verifier.verdictPath(store.katalog, session, pyStr(verification["id"])), payload);
  diagnostics(`weryfikator: werdykt ${pyStr(verification["id"])} zapisany, blad=${pyStr(pyTruthy(payload["error"]))}`);
  const waiting = store.lock((): boolean => {
    const state = store.load(session);
    const work = dictStrict(subscript(state, "praca"));
    const current = (evidencePort.active(work) ?? {})["verification"];
    return pyTruthy(current) && dictStrict(current)["id"] === verification["id"] && pyTruthy(dictStrict(current)["quiet_stop"]) && pyTruthy(work["wlaczona"]) && verification["scope"] === "praca";
  });
  if (waiting && client) diagnostics(`weryfikator: wznowienie tury=${pyStrOf(process.resumeTurn(client, route(ctx, "work_mode.event.verdict_ready_model", { label: HOOK_LABEL }), session) as PyValue)}`);
  return 0;
}

/** Proces weryfikatora (tryb `weryfikuj`): jedna blokada na sesję, jednorazowa praca i koniec. */
function handleVerifier(ctx: StopContext, event: PyDict, client: number | null = null): number {
  ctx.stop.verifier.setProcessFlag();
  return ctx.stop.process.handle(event, client, "weryfikator", (inner, innerClient, store, session, diagnostics) => loopVerifier(ctx, inner, innerClient, store, session, diagnostics));
}

function orderSuffix(ctx: StopContext, order: string): string {
  return order ? route(ctx, "work_mode.event.order_suffix", { order: cut(order, ORDER_LIMIT_IN_REASON) }) : "";
}

/** Praca ciągła: Stop nie pozwala agentowi zakończyć tury z własnej woli. */
function handleStop(ctx: StopContext, event: PyDict): number {
  const { stop, deps } = ctx;
  let session = safeSession(event["session_id"]);
  let store = deps.openStore();
  const requesting = stop.sessionStateRequesting();
  if (pyTruthy(event["agent_id"]) || requesting) {
    if (requesting) [store, session] = requesting;
    const full = store.load(session);
    if (stop.evidence.active(dictStrict(subscript(full, "agenci")))) return closeEvidence(ctx, event, store, session, true);
    if (pyTruthy(dictStrict(subscript(agentState(full), "praca"))["wlaczona"])) {
      const order = pythonStrip(textOf(dictStrict(subscript(full, "agenci"))["zlecenie"]));
      let reason = route(ctx, "work_mode.event.agent_work_continue", { order: orderSuffix(ctx, order) });
      if (pyTruthy(dictStrict(subscript(agentState(full), "praca"))["czytanie"])) reason = stop.forSubagents(messageReading(ctx)) + "\n\n" + reason;
      emit(ctx, { decision: "block", reason });
    }
    return 0;
  }
  let commandContext = "";
  let commandMessage = "";
  try {
    [commandContext, commandMessage] = stop.commandsWithQueue(event, session, store);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    deps.diagnostics(`polecenia z kolejki niedostepne: ${exceptionRepr(failure)}`);
  }
  const [, fromLimit] = stop.limitMeasurement(event, session, store, store.load(session));
  if (pyTruthy(fromLimit["komunikat"])) commandMessage = joinParts([commandMessage, tagged("GUARD", pyStr(fromLimit["komunikat"]))], "\n\n");
  if (!stop.evidence.active(dictStrict(subscript(store.load(session), "praca")))) {
    const [, fromLoop] = stop.loopAtEvent(event, session, store, store.load(session), true);
    if (pyTruthy(fromLoop["komunikat"])) commandMessage = joinParts([commandMessage, tagged("GUARD", pyStr(fromLoop["komunikat"]))], "\n\n");
  }
  if (!stop.isSubagent() && !stop.processSupervisor()) {
    let fromChat: PyDict | null = null;
    try {
      fromChat = stop.chatOnStop(event, store, session);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      deps.diagnostics(`czat: stan niedostepny: ${exceptionRepr(failure)}`);
    }
    if (fromChat) {
      if (commandContext) fromChat["reason"] = commandContext + "\n\n" + pyStr(fromChat["reason"]);
      fromChat["systemMessage"] = joinParts([commandMessage, deps.official("work_mode.chat.stop_violation", "GUARD", {})], "\n\n");
      emit(ctx, fromChat, false);
      return 0;
    }
  }
  if (!pyTruthy(dictStrict(subscript(store.load(session), "praca"))["wlaczona"])) {
    if (commandMessage) emit(ctx, { systemMessage: commandMessage });
    return 0;
  }
  if (stop.evidence.active(dictStrict(subscript(store.load(session), "praca")))) {
    stop.armObserverSafely(event, session, store);
    return closeEvidence(ctx, event, store, session, false, commandContext, commandMessage);
  }
  let notes: string[] = [];
  try {
    notes = stop.receiveQueue(event, session, store);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    deps.diagnostics(`kolejka niedostepna: ${exceptionRepr(failure)}`);
  }
  stop.armObserverSafely(event, session, store);
  let returns = 0;
  let state: PyDict = {};
  const disabled = store.lock((): boolean => {
    state = store.load(session);
    const work = dictStrict(subscript(state, "praca"));
    if (!pyTruthy(work["wlaczona"])) {
      emit(ctx, { systemMessage: route(ctx, "work_mode.event.work_disabled_on_stop", { label: HOOK_LABEL }) });
      return true;
    }
    returns = intOf(work["oddania"] ?? 0) + 1;
    work["oddania"] = returns;
    store.save(state, null);
    return false;
  });
  if (disabled) return 0;
  const work = dictStrict(subscript(state, "praca"));
  const order = pythonStrip(textOf(work["zlecenie"]));
  let reason = route(ctx, "work_mode.event.work_continue", { order: orderSuffix(ctx, order) });
  reason += "\n\n" + stop.extraText("work_mode.stop.work_continue_extra", session);
  if (reading(state)) reason = messageReading(ctx) + "\n\n" + reason;
  if (notes.length > 0) reason = [stop.headerQueue(), ...notes, reason].join("\n\n");
  [commandContext, commandMessage] = stop.withNotices(store, session, [commandContext, commandMessage]);
  if (commandContext) reason = commandContext + "\n\n" + reason;
  const fromPassword = stop.notificationAboutPassword(event, store, session);
  if (fromPassword) reason = fromPassword + "\n\n" + reason;
  const banner = returns === 1 || returns % 10 === 0 ? deps.official("work_mode.notice.work_continue_banner", "GUARD", { attempt: returns }) : "";
  const result: PyDict = { decision: "block", reason };
  const message = joinParts([commandMessage, banner], "\n\n");
  if (message) result["systemMessage"] = message;
  emit(ctx, result, false);
  return 0;
}

export {
  RESULT_LIMIT_IN_STATE, outputStop, guardCommands, planHash, verificationScope, failureVerifier, applyEvaluationPlan, applyPendingVerdict, resultAfterVerdicts, planToEvaluations,
  deliverEvaluationPlan, planEvaluation, exportDecisions, applyVerdictsAtEvent, verificationDetached, closeEvidence, loopVerifier, handleVerifier, handleStop,
};

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
