// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-modes.
//
// Odpowiedzialność: moduł stosuje polecenia Danaco Official do stanu sesji podczas obsługi
// wiadomości — obejmuje tryb odczytu, tryby agentów, rozstrzygnięcia dotyczące dowodów i spraw,
// nadzór, debuger, zakres i limit oraz flagi agentów kontroli.
//
// Zależności: biblioteki standardowe node:fs i node:path, moduły python-os i python-format
// oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PythonTypeError, pythonErrorText } from "../python-os.ts";
import { pythonSplit, pythonStrip } from "../python-format.ts";
import { command as chatCommand, workStarted as chatWorkStarted, workStopped as chatWorkStopped } from "./chat-silence.ts";
import type { EventContext } from "./event-ports.ts";
import { routeNotice } from "./notice.ts";
import { pythonFloatOrNull, pythonIntOrNull } from "./python-digits.ts";
import { isOsError, osErrorName } from "./python-io.ts";
import { dictOrEmpty, dictStrict, isValueError, pyEquals, pyStrOf, pythonSplitFirst, subscript } from "./python-string-ops.ts";
import { formatG, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { agentState, agentsDescription, descriptionWhole, grantApproval, LOCKS, overrideAgents, removeOverridesAgents, revertApproval, setAgents, startupLocks, stateDescription, teraz, timeIso, APPROVAL_DEFAULT_MINUTES, safeSession } from "./state.ts";
import { applyFlag } from "./command-exec.ts";
import type { Action } from "./commands.ts";
import { TASK_COMMANDS, DECISIONS, SUPERVISION, DEBUG, COMMANDS_WORK } from "./commands.ts";

/** Blokady zakładane przez tryb odczytu: zostaje samo czytanie plików. */
const LOCKS_READING: readonly string[] = ["bash", "python", "masowe", "reczne", "podagenci", "sudo", "siec", "zapis"];
const ORDER_LIMIT = 4000;
const SAME_SETTINGS_WINDOW_S = 600;
const REQUEST_AGENT_DIR = "dcc-request-agent";
const COMPLIANCE_AGENT_DIR = "dcc-compliance-agent";
const BREVITY_AGENT_DIR = "dcc-brevity-agent";

/** Typ dotyczy: teksty dla Danaco Official i modelu zebrane podczas stosowania poleceń. */
interface Additions {
  danaco_official: string[];
  model: string[];
  _sesja: string;
  autopilot?: boolean;
  nadzor_start?: boolean;
  zadanie?: boolean;
  weryfikacja_dorazna?: PyDict;
  pytania?: string[];
  pytania_debug?: string[];
}

type Pair = [string, string];

function route(ctx: EventContext, key: string, params: Record<string, string | number> = {}, group?: string | null): string {
  return routeNotice(ctx.deps.notice, key, params, group);
}

function nowSeconds(ctx: EventContext): number {
  return ctx.deps.clock.now() / 1000;
}

function cut(text: string, limit: number): string {
  return Array.from(text).slice(0, limit).join("");
}

function praca(state: PyDict): PyDict {
  return dictStrict(subscript(state, "praca"));
}

function orderReading(ctx: EventContext): string {
  return route(ctx, "work_mode.event.read_only_order");
}

function reading(state: PyDict): boolean {
  return pyTruthy(praca(state)["czytanie"]);
}

/**
 * Zapamiętuje stan sprzed trybu odczytu, żeby wyłączenie trybu przywróciło blokady i pracę
 * ciągłą.
 */
function rememberBeforeReading(container: PyDict, locks: PyDict, work: PyDict | null): void {
  if (pyTruthy(container["czytanie"])) return;
  const saved: PyDict = { blokady: Object.fromEntries(LOCKS_READING.map((key) => [key, pyTruthy(locks[key])])) };
  if (work !== null) Object.assign(saved, { wlaczona: pyTruthy(work["wlaczona"]), zlecenie: pyTruthy(work["zlecenie"]) ? work["zlecenie"] : "", od: Object.hasOwn(work, "od") ? work["od"] : null });
  container["przed_czytaniem"] = saved;
}

/**
 * Koniec trybu odczytu: blokady wracają do wartości sprzed niego, a praca ciągła do stanu i
 * zlecenia sprzed odczytu.
 */
function restoreAfterReading(ctx: EventContext, container: PyDict, locks: PyDict, work: PyDict | null): void {
  const saved = Object.hasOwn(container, "przed_czytaniem") ? container["przed_czytaniem"] : null;
  delete container["przed_czytaniem"];
  const old = pyTruthy(saved) ? dictStrict(saved) : {};
  const oldLocks = Object.hasOwn(old, "blokady") ? dictStrict(old["blokady"]) : {};
  for (const key of LOCKS_READING) locks[key] = pyTruthy(locks[key]) ? pyTruthy(oldLocks[key]) : false;
  if (work === null) return;
  if (saved !== null && pyTruthy(dictStrict(saved)["wlaczona"])) {
    const start = dictStrict(saved)["od"];
    Object.assign(work, { wlaczona: true, oddania: 0, od: pyTruthy(start) ? start : teraz(ctx.deps.clock), zlecenie: pyTruthy(dictStrict(saved)["zlecenie"]) ? dictStrict(saved)["zlecenie"] : "" });
  } else Object.assign(work, { wlaczona: false, oddania: 0, od: null, zlecenie: "" });
}

/** Zmiana trybu agentów w tle; pierwsza zmiana przejmuje tryby domyślne nowej sesji. */
function applyAgentsMode(ctx: EventContext, state: PyDict, kind: Action, argument = ""): void {
  const agents = setAgents(state);
  const keys = ["czytanie", ...LOCKS_READING];
  const flag = kind[1] as boolean;
  if (kind[0] === "agent-praca") {
    agents["praca"] = flag;
    agents["zlecenie"] = flag ? cut(argument || "", ORDER_LIMIT) : "";
  } else if (kind[0] === "agent-czytanie") {
    if (flag) {
      if (!pyTruthy(agents["czytanie"]) || !Object.hasOwn(agents, "przed_czytaniem")) {
        const overridden = dictOrEmpty(agents["nadpisane"]);
        agents["przed_czytaniem"] = {
          nadpisane: Object.fromEntries(keys.filter((key) => Object.hasOwn(overridden, key)).map((key) => [key, overridden[key] as PyValue])),
          praca_agentow: { praca: pyTruthy(agents["praca"]), zlecenie: pyTruthy(agents["zlecenie"]) ? (agents["zlecenie"] as PyValue) : "" },
        };
      }
      for (const key of keys) overrideAgents(state, key, true);
      agents["praca"] = true;
      agents["zlecenie"] = cut(argument || orderReading(ctx), ORDER_LIMIT);
    } else if (pyTruthy(agents["czytanie"]) || Object.hasOwn(agents, "przed_czytaniem")) {
      const saved = Object.hasOwn(agents, "przed_czytaniem") ? agents["przed_czytaniem"] : null;
      delete agents["przed_czytaniem"];
      if (saved === null) {
        for (const key of keys) overrideAgents(state, key, false);
        agents["praca"] = false;
        agents["zlecenie"] = "";
      } else {
        const savedDict = dictStrict(saved);
        removeOverridesAgents(state, keys);
        const overridden = Object.hasOwn(savedDict, "nadpisane") ? dictStrict(savedDict["nadpisane"]) : {};
        for (const [key, value] of Object.entries(overridden)) overrideAgents(state, key, pyTruthy(value));
        agents["czytanie"] = pyTruthy(overridden["czytanie"]);
        const effective = dictStrict(agentState(state)["blokady"]);
        for (const key of LOCKS_READING) dictStrict(agents["blokady"])[key] = effective[key] as PyValue;
        const oldWork = pyTruthy(savedDict["praca_agentow"]) ? dictStrict(savedDict["praca_agentow"]) : {};
        agents["praca"] = pyTruthy(oldWork["praca"]);
        agents["zlecenie"] = pyTruthy(agents["praca"]) ? (Object.hasOwn(oldWork, "zlecenie") ? (oldWork["zlecenie"] as PyValue) : "") : "";
      }
    }
  } else if (kind[0] === "agent-start") {
    for (const key of startupLocks(ctx.deps.stateDeps)) overrideAgents(state, key, flag);
  } else if (kind[0] === "agent-wszystko") {
    for (const key of Object.keys(LOCKS)) overrideAgents(state, key, !flag);
    if (flag) {
      overrideAgents(state, "czytanie", false);
      delete agents["przed_czytaniem"];
    }
  } else overrideAgents(state, kind[1] as string, kind[2] as boolean);
}

/** Tabela trybów do komunikatu po zmianie: zestaw, który zmieniono (oba, gdy zmieniono oba). */
function descriptionChanges(ctx: EventContext, state: PyDict, changes: string[]): string {
  const agentLike = changes.map((name) => (ctx.deps.catalog.commands.get(name) as Action)[0]?.toString().startsWith("agent-") === true);
  if (agentLike.length > 0 && agentLike.every(Boolean)) return agentsDescription(state, ctx.deps.messages);
  return agentLike.some(Boolean) ? descriptionWhole(state, ctx.deps.stateDeps) : stateDescription(state, ctx.deps.stateDeps);
}

/** Czy wiadomość to wyłącznie polecenia wyłączenia trybu, bez zadania i innych poleceń. */
function sameRemovals(ctx: EventContext, pairs: readonly Pair[], rest: string | null, removals: ReadonlySet<string>): boolean {
  void ctx;
  return pairs.length > 0 && pythonStrip(rest || "") === "" && pairs.every(([name]) => removals.has(name));
}

function textEndReading(ctx: EventContext, state: PyDict): string {
  const work = praca(state);
  if (pyTruthy(work["wlaczona"])) {
    const order = pyTruthy(work["zlecenie"]) ? route(ctx, "work_mode.event.read_only_end_order", { order: cut(work["zlecenie"] as string, 300) }) : "";
    return route(ctx, "work_mode.event.read_only_end_work", { order });
  }
  return route(ctx, "work_mode.event.read_only_end");
}

/** Wszystkie punkty zaliczone albo zaakceptowane: praca ciągła zdejmuje się sama. */
function disableWorksAfterEvidence(state: PyDict, container: PyDict): void {
  dictStrict(container["dowod"])["aktywny"] = false;
  if (container === praca(state)) Object.assign(praca(state), { wlaczona: false, oddania: 0, od: null, zlecenie: "", czytanie: false });
  else container["praca"] = false;
}

/** Pokazuje i oznacza jako przeczytane odpowiedzi nadzorcy czekające w skrzynce (sprawa s1). */
function readAnswersSupervisor(ctx: EventContext, session: string): string {
  if (!session) return "";
  const store = ctx.deps.openStore();
  return ctx.deps.ports.supervisor.change(store, session, (data) => ctx.deps.ports.supervisor.answersWithData(data));
}

/** Liczba odpowiedzi nadzorcy, których Danaco Official jeszcze nie widział (sprawa s1). */
function unreadAnswersSupervisor(ctx: EventContext, store: unknown, session: string): number {
  try {
    const questions = subscript(ctx.deps.ports.supervisor.load(store, session), "pytania");
    if (!Array.isArray(questions)) throw new PythonTypeError("object is not iterable");
    let count = 0;
    for (const question of questions) {
      const item = dictStrict(question);
      if (pyTruthy(subscript(item, "odpowiedz")) && !pyTruthy(subscript(item, "pokazana"))) count += 1;
    }
    return count;
  } catch (failure) {
    const name = failure instanceof Error ? failure.name : "";
    if (isOsError(failure) || name === "KeyError" || name === "TypeError") return 0;
    throw failure;
  }
}

function resolveIssuesA6A9(ctx: EventContext, state: PyDict, accept: boolean, argument: string, additions: Additions): boolean {
  const ports = ctx.deps.ports;
  const action = accept ? "accepted" : "rejected";
  if (ports.supervisorDefault.isIssue(state, argument)) {
    const [forOfficial, forModel] = ports.supervisorDefault.resolve(state, accept, argument);
    additions.danaco_official.push(forOfficial);
    additions.model.push(forModel);
    ports.decisions.noteAction(state, [ports.supervisorDefault.ID_ISSUES], action);
    return true;
  }
  if (ports.loopGuard.isIssue(state, argument)) {
    additions.danaco_official.push(ports.loopGuard.resolve(state, accept, argument));
    ports.decisions.noteAction(state, [ports.loopGuard.ID_ISSUES], action);
    return true;
  }
  if (ports.resume.isIssue(additions._sesja, argument)) {
    try {
      additions.danaco_official.push(ports.resume.resolve(additions._sesja, accept));
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      additions.danaco_official.push(route(ctx, "work_mode.event.resume_unavailable", { error: osErrorName(failure) }));
      return false;
    }
    ports.decisions.noteAction(state, [ports.resume.ID_ISSUES], action);
    return true;
  }
  return false;
}

/**
 * `/akceptuj` i `/odrzuc`: dotyczą trybu z dowodem agenta głównego, a gdy go nie ma, agentów w
 * tle.
 */
function applyEvidenceDecisions(ctx: EventContext, state: PyDict, kind: Action, argument: string, additions: Additions): boolean {
  const ports = ctx.deps.ports;
  const accept = kind[0] === "akceptuj";
  if (ports.limits.isLimitIssue(state, argument)) {
    additions.danaco_official.push(ports.limits.resolve(state, accept, argument));
    return true;
  }
  if (resolveIssuesA6A9(ctx, state, accept, argument, additions)) return true;
  let container: PyDict | null = praca(state);
  if (ports.evidence.active(container) === null) {
    container = dictStrict(subscript(state, "agenci"));
    if (ports.evidence.active(container) === null) container = null;
  }
  const text = pythonStrip(argument || "");
  let scope = "";
  let note = "";
  if (accept) scope = text;
  else if (text) {
    const parts = pythonSplitFirst(text);
    scope = parts[0] ?? "";
    note = parts[1] ?? "";
  }
  const [numbers, plan, ids, error] = ports.evidence.parseScope(scope);
  if (error) {
    additions.danaco_official.push(error);
    return false;
  }
  let changed = false;
  for (const id of ids) {
    if (id === "s1") {
      if (!accept) {
        additions.danaco_official.push(route(ctx, "work_mode.event.case_s1_reject"));
        continue;
      }
      const answers = readAnswersSupervisor(ctx, additions._sesja);
      additions.danaco_official.push(answers || route(ctx, "work_mode.event.case_s1_empty"));
      ports.decisions.noteAction(state, ["s1"], "read");
    } else if (id === "w1") {
      const proof = container ? dictStrict(container["dowod"]) : null;
      const points = proof ? (proof["punkty"] as PyDict[]) : [];
      if (proof === null || !points.some((point) => point["stan"] === "przekazany" && point["escalation"] === "verifier")) {
        additions.danaco_official.push(route(ctx, "work_mode.event.case_w1_missing"));
        continue;
      }
      if (accept) {
        const retried = ports.evidence.retryVerification(proof);
        additions.danaco_official.push(route(ctx, "work_mode.event.case_w1_retry", { points: retried.join(", ") }));
        ports.decisions.noteAction(state, ["w1"], "retried");
      } else if (!note) {
        additions.danaco_official.push(route(ctx, "work_mode.event.case_w1_note_required"));
        continue;
      } else {
        const returned = ports.evidence.returnFailuresVerifier(proof, note);
        const pointsText = returned.join(", ");
        additions.danaco_official.push(route(ctx, "work_mode.event.case_w1_returned", { points: pointsText, note }));
        additions.model.push(route(ctx, "work_mode.event.case_w1_returned_model", { points: pointsText, note }));
        ports.decisions.noteAction(state, ["w1"], "rejected");
      }
      changed = true;
    } else additions.danaco_official.push(route(ctx, "work_mode.event.case_missing", { case: id }));
  }
  if (numbers.length === 0 && !plan) {
    if (ids.length === 0) {
      additions.danaco_official.push(container === null ? route(ctx, "work_mode.event.no_evidence_mode") : route(ctx, accept ? "work_mode.event.accept_usage" : "work_mode.event.reject_usage"));
    }
    return changed;
  }
  if (container === null) {
    additions.danaco_official.push(route(ctx, "work_mode.event.no_evidence_mode"));
    return changed;
  }
  let target = plan ? "plan" : numbers.map(String).join(",");
  if (!accept) target = pythonStrip(`${target} ${note}`);
  const [ok, forOfficial, forModel] = (accept ? ports.evidence.accept : ports.evidence.reject).call(ports.evidence, container, target);
  additions.danaco_official.push(forOfficial);
  if (forModel) additions.model.push(forModel);
  if (ok) ports.decisions.noteAction(state, plan ? ["plan"] : numbers.map((number) => `p${number}`), accept ? "accepted" : "rejected");
  if (ok && ports.evidence.everythingFinished(dictStrict(container["dowod"]))) {
    additions.danaco_official.push(route(ctx, "work_mode.event.evidence_all_done", { table: ports.evidence.table(dictStrict(container["dowod"])) }));
    disableWorksAfterEvidence(state, container);
  }
  return ok || changed;
}

/**
 * Funkcja obsługuje polecenia `/danaco-team-consent-on <liczba> [minuty]` i `-off`, które dają jednorazową zgodę na start agentów w tle
 * ponad limit w oknie.
 */
function applyApprovalAgents(ctx: EventContext, state: PyDict, enable: boolean, argument: string, additions: Additions): boolean {
  if (!enable) {
    if (revertApproval(state)) {
      additions.danaco_official.push(route(ctx, "work_mode.event.consent_revoked"));
      return true;
    }
    additions.danaco_official.push(route(ctx, "work_mode.event.consent_none"));
    return false;
  }
  const parts = pythonSplit(argument || "");
  const usage = (): boolean => {
    additions.danaco_official.push(route(ctx, "work_mode.event.consent_usage"));
    return false;
  };
  if (parts.length === 0) return usage();
  const count = pythonIntOrNull(parts[0] as string);
  if (count === null) return usage();
  let minutes: number = APPROVAL_DEFAULT_MINUTES;
  if (parts.length > 1) {
    const parsed = pythonFloatOrNull((parts[1] as string).replaceAll(",", "."));
    if (parsed === null) return usage();
    minutes = parsed;
  }
  if (count < 1n || count > 1000n || minutes <= 0 || minutes > 1440 || parts.length > 2) return usage();
  grantApproval(state, Number(count), nowSeconds(ctx), minutes);
  additions.danaco_official.push(route(ctx, "work_mode.event.consent_granted", { count: Number(count), minutes: formatG(minutes) }));
  additions.model.push(route(ctx, "work_mode.event.consent_granted_model", { count: Number(count), minutes: formatG(minutes) }));
  return true;
}

/** Odpowiednik `time.time() - (S.time_iso(value) or 0) < 600`. */
function recent(ctx: EventContext, value: PyValue | undefined): boolean {
  return nowSeconds(ctx) - (timeIso(value) || 0) < SAME_SETTINGS_WINDOW_S;
}

/**
 * `/danaco-supervision-on [minuty]+[model]+[wytyczne]` i `-off`; prawda, gdy stan się zmienił.
 */
function applySupervision(ctx: EventContext, state: PyDict, enable: boolean, argument: string, additions: Additions): boolean {
  const supervisor = ctx.deps.ports.supervisor;
  const supervision = dictStrict(subscript(state, "nadzor"));
  if (!enable) {
    if (!pyTruthy(supervision["wlaczony"])) {
      additions.danaco_official.push(route(ctx, recent(ctx, supervision["wylaczony"]) ? "work_mode.event.supervisor_already_off" : "work_mode.event.supervisor_was_not_on"));
      return false;
    }
    supervision["wlaczony"] = false;
    supervision["wylaczony"] = teraz(ctx.deps.clock);
    additions.danaco_official.push(route(ctx, "work_mode.event.supervisor_off", { name: supervisor.NAME }));
    return true;
  }
  let settings: PyDict;
  try {
    settings = supervisor.parseArgument(argument);
  } catch (failure) {
    if (!isValueError(failure)) throw failure;
    additions.danaco_official.push(route(ctx, "work_mode.event.supervisor_on_error", { error: (failure as Error).message }));
    return false;
  }
  const current = Object.fromEntries(Object.keys(settings).map((key) => [key, Object.hasOwn(supervision, key) ? (supervision[key] as PyValue) : null]));
  if (pyTruthy(supervision["wlaczony"]) && pyEquals(current, settings) && pyTruthy(supervision["od"]) && recent(ctx, supervision["od"])) {
    additions.danaco_official.push(route(ctx, "work_mode.event.supervisor_same", { name: supervisor.NAME, settings: supervisor.settingsDescription(settings) }));
    return false;
  }
  Object.assign(supervision, { wlaczony: true, ...settings, od: teraz(ctx.deps.clock) });
  additions.nadzor_start = true;
  additions.danaco_official.push(route(ctx, "work_mode.event.supervisor_on", { name: supervisor.NAME, settings: supervisor.settingsDescription(settings) }));
  return true;
}

/**
 * `/danaco-debugger-on [model]+[uwagi lub zakres]` i `-off`; debuger rusza w repozytorium git
 * katalogu roboczego sesji.
 */
function applyDebug(ctx: EventContext, state: PyDict, enable: boolean, argument: string, additions: Additions, cwd: string): boolean {
  const debugger_ = ctx.deps.ports.debugger;
  const debug = dictStrict(subscript(state, "debug"));
  if (!enable) {
    if (!pyTruthy(debug["wlaczony"])) {
      additions.danaco_official.push(route(ctx, recent(ctx, debug["wylaczony"]) ? "work_mode.event.debugger_already_off" : "work_mode.event.debugger_was_not_on"));
      return false;
    }
    debug["wlaczony"] = false;
    debug["wylaczony"] = teraz(ctx.deps.clock);
    additions.danaco_official.push(route(ctx, "work_mode.event.debugger_off", { name: debugger_.NAME }));
    return true;
  }
  let settings: PyDict;
  try {
    settings = debugger_.parseArgument(argument);
  } catch (failure) {
    if (!isValueError(failure)) throw failure;
    additions.danaco_official.push(route(ctx, "work_mode.event.debugger_on_error", { error: (failure as Error).message }));
    return false;
  }
  const root = debugger_.rootRepo(cwd);
  if (!root) {
    additions.danaco_official.push(route(ctx, "work_mode.event.debugger_not_git"));
    return false;
  }
  settings["repo"] = root;
  const current = Object.fromEntries(Object.keys(settings).map((key) => [key, Object.hasOwn(debug, key) ? (debug[key] as PyValue) : null]));
  if (pyTruthy(debug["wlaczony"]) && pyEquals(current, settings) && pyTruthy(debug["od"]) && recent(ctx, debug["od"])) {
    additions.danaco_official.push(route(ctx, "work_mode.event.debugger_same", { name: debugger_.NAME, settings: debugger_.settingsDescription(settings) }));
    return false;
  }
  if (pyTruthy(debug["wlaczony"])) {
    additions.danaco_official.push(route(ctx, "work_mode.event.debugger_running", { name: debugger_.NAME }));
    return false;
  }
  Object.assign(debug, { wlaczony: true, ...settings, od: teraz(ctx.deps.clock) });
  additions.danaco_official.push(route(ctx, "work_mode.event.debugger_on", { name: debugger_.NAME, settings: debugger_.settingsDescription(settings), repo: root }));
  return true;
}

/** Polecenia czytające tekst po nazwie; pozostałym tekst w tym samym wierszu jest pomijany. */
function commandsWithArgument(): ReadonlySet<string> {
  return new Set([
    ...TASK_COMMANDS, "danaco-subagent-work-on", ...Object.keys(DECISIONS), ...Object.keys(SUPERVISION), ...Object.keys(DEBUG), "danaco-work-scope-on",
    "danaco-work-limit-on", "danaco-subagent-readonly-on", "danaco-team-consent-on", "report", "session-active", "work-goal", "supervision-verify", "team",
    "team-preview", "team-write",
  ]);
}

/**
 * Ostrzeżenia: tekst po poleceniu bez argumentu zostaje pominięty, a praca agentów bez planu nic
 * nie wymusza.
 */
function remarksToArguments(ctx: EventContext, pairs: readonly Pair[], additions: Additions): void {
  const withArgument = commandsWithArgument();
  for (const [command, argument] of pairs) {
    const kind = (ctx.deps.catalog.commands.get(command) as Action)[0];
    if (argument && !withArgument.has(command) && kind !== "flag" && kind !== "execute") {
      additions.danaco_official.push(route(ctx, "work_mode.event.argument_ignored", { command, text: cut(argument, 80) }));
    }
    if (command === "danaco-subagent-work-on" && !ctx.deps.ports.evidence.withEvidence(argument)) additions.danaco_official.push(route(ctx, "work_mode.event.agent_work_without_plan"));
  }
}

/** `/danaco-work-scope-on|off` i `/danaco-work-limit-on|off`; prawda, gdy stan się zmienił. */
function applyScopeLimit(ctx: EventContext, state: PyDict, kind: Action, argument: string, additions: Additions, cwd: string, transcript: string): boolean {
  const limits = ctx.deps.ports.limits;
  let text: string;
  try {
    if (kind[0] === "zakres") text = kind[1] ? limits.enableScope(state, argument, cwd) : limits.disableScope(state);
    else text = kind[1] ? limits.enableLimit(state, argument, transcript) : limits.disableLimit(state);
  } catch (failure) {
    if (!isValueError(failure)) throw failure;
    additions.danaco_official.push(route(ctx, "work_mode.event.scope_limit_error", { command: kind[0] === "zakres" ? "danaco-work-scope-on" : "danaco-work-limit-on", error: (failure as Error).message }));
    return false;
  }
  additions.danaco_official.push(text);
  return true;
}

/**
 * Stosuje polecenia zmieniające tryby na `state` (bez zapisu); zwraca zmienione polecenia,
 * informację o włączeniu pracy i dodatki.
 */
function applyCommands(ctx: EventContext, state: PyDict, session: string, pairsIn: readonly Pair[], rest: string, cwd = "", transcript = ""): [string[], boolean, Additions] {
  const deps = ctx.deps;
  const ports = deps.ports;
  let pairs: Pair[] = pairsIn.map((pair) => [pair[0], pair[1]]);
  let workOrder = "";
  for (const [command, argument] of pairs) if (TASK_COMMANDS.includes(command) && argument && !ports.evidence.withEvidence(argument)) workOrder = argument;
  const changes: string[] = [];
  let startedWork = false;
  const additions: Additions = { danaco_official: [], model: [], _sesja: session };
  remarksToArguments(ctx, pairs, additions);
  if (pairs.some(([name]) => name === "work-autopilot")) {
    const expanded: Pair[] = [];
    for (const [command, argument] of pairs) {
      if (command !== "work-autopilot") {
        expanded.push([command, argument]);
        continue;
      }
      const [pack, notes] = ports.autopilot.expand(argument, cwd);
      expanded.push(...pack);
      additions.danaco_official.push(...notes);
      additions.autopilot = true;
    }
    pairs = expanded;
  }
  for (const [command, argument] of pairs) {
    const kind = deps.catalog.commands.get(command) as Action;
    const type = kind[0] as string;
    const work = (): PyDict => praca(state);
    if (type === "akceptuj" || type === "odrzuc") {
      if (applyEvidenceDecisions(ctx, state, kind, argument, additions)) changes.push(command);
    } else if (type === "praca-auto") {
      let order = pythonStrip(argument || "");
      if (!order) {
        additions.danaco_official.push(route(ctx, "work_mode.event.auto_usage"));
        delete additions.autopilot;
        continue;
      }
      ports.goal.setWithWork(session, order);
      if (!ports.evidence.withEvidence(order)) order = "[" + order.replaceAll("[", "(").replaceAll("]", ")") + "]";
      const [ok, forOfficial, forModel] = ports.evidence.initialize(work(), order, session, cwd, { auto: true });
      additions.danaco_official.push(forOfficial);
      if (ok) {
        additions.model.push(forModel);
        Object.assign(work(), { wlaczona: true, oddania: 0, czytanie: false, zlecenie: cut(route(ctx, "work_mode.event.order_auto_prefix") + pyStrOf(dictStrict(work()["dowod"])["a"]), ORDER_LIMIT) });
        work()["od"] = pyTruthy(work()["od"]) ? (work()["od"] as PyValue) : teraz(deps.clock);
        startedWork = true;
        changes.push(command);
      }
    } else if (type === "praca" && kind[1] && ports.evidence.withEvidence(argument)) {
      const [ok, forOfficial, forModel] = ports.evidence.initialize(work(), argument, session, cwd);
      additions.danaco_official.push(forOfficial);
      if (ok) {
        additions.model.push(forModel);
        Object.assign(work(), { wlaczona: true, oddania: 0, czytanie: false, zlecenie: cut(route(ctx, "work_mode.event.order_evidence_prefix") + pyStrOf(dictStrict(work()["dowod"])["a"]), ORDER_LIMIT) });
        work()["od"] = pyTruthy(work()["od"]) ? (work()["od"] as PyValue) : teraz(deps.clock);
        startedWork = true;
        changes.push(command);
      }
    } else if (type === "agent-praca" && kind[1] && ports.evidence.withEvidence(argument)) {
      const agents = setAgents(state);
      const [ok, forOfficial, forModel] = ports.evidence.initialize(agents, argument, session, cwd, { agent: true });
      additions.danaco_official.push(forOfficial);
      if (ok) {
        additions.model.push(route(ctx, "work_mode.event.agents_scope_prefix") + forModel);
        agents["praca"] = true;
        changes.push(command);
      }
    } else if (type === "praca") {
      const on = kind[1] as boolean;
      if (!on) {
        const table = ports.evidence.finish(work());
        if (table) additions.danaco_official.push(table);
      } else if (pyTruthy(work()["dowod"])) dictStrict(work()["dowod"])["aktywny"] = false;
      work()["wlaczona"] = on;
      work()["oddania"] = 0;
      if (on) {
        chatWorkStarted(state);
        const body = [workOrder, rest].filter(Boolean).join("\n");
        if (body) ports.goal.setWithWork(session, body);
        if (body || !pyTruthy(work()["od"])) work()["zlecenie"] = cut(body, ORDER_LIMIT);
        work()["od"] = pyTruthy(work()["od"]) ? (work()["od"] as PyValue) : teraz(deps.clock);
        const saved = work()["przed_czytaniem"];
        if (saved !== undefined && saved !== null && pyTruthy(work()["czytanie"])) {
          const savedDict = dictStrict(saved);
          Object.assign(savedDict, { wlaczona: true, od: pyTruthy(savedDict["od"]) ? savedDict["od"] : work()["od"], zlecenie: body ? cut(body, ORDER_LIMIT) : pyTruthy(savedDict["zlecenie"]) ? savedDict["zlecenie"] : "" });
        }
        startedWork = true;
      } else {
        work()["od"] = null;
        work()["zlecenie"] = "";
        work()["czytanie"] = false;
        delete work()["przed_czytaniem"];
        chatWorkStopped(state, deps.chat);
      }
      changes.push(command);
    } else if (type === "start") {
      const locks = dictStrict(subscript(state, "blokady"));
      for (const key of startupLocks(deps.stateDeps)) locks[key] = kind[1] as boolean;
      removeOverridesAgents(state, startupLocks(deps.stateDeps));
      changes.push(command);
    } else if (type === "czytanie") {
      removeOverridesAgents(state, ["czytanie", ...LOCKS_READING]);
      const locks = dictStrict(subscript(state, "blokady"));
      if (kind[1]) {
        rememberBeforeReading(work(), locks, work());
        Object.assign(work(), { czytanie: true, wlaczona: true, oddania: 0 });
        for (const key of LOCKS_READING) locks[key] = true;
        const body = [workOrder, rest].filter(Boolean).join("\n") || orderReading(ctx);
        work()["zlecenie"] = cut(body, ORDER_LIMIT);
        work()["od"] = pyTruthy(work()["od"]) ? (work()["od"] as PyValue) : teraz(deps.clock);
        startedWork = true;
      } else if (!pyTruthy(work()["czytanie"])) {
        additions.danaco_official.push(route(ctx, "work_mode.event.read_only_not_enabled"));
        continue;
      } else {
        work()["czytanie"] = false;
        restoreAfterReading(ctx, work(), locks, work());
        if (!pyTruthy(work()["wlaczona"])) chatWorkStopped(state, deps.chat);
      }
      changes.push(command);
    } else if (type === "wszystko") {
      const locks = dictStrict(subscript(state, "blokady"));
      if (kind[1] && pyTruthy(work()["czytanie"])) {
        work()["czytanie"] = false;
        restoreAfterReading(ctx, work(), locks, work());
      }
      for (const key of Object.keys(LOCKS)) locks[key] = !kind[1];
      removeOverridesAgents(state, [...Object.keys(LOCKS), "czytanie"]);
      changes.push(command);
    } else if (type === "blok") {
      dictStrict(subscript(state, "blokady"))[kind[1] as string] = kind[2] as boolean;
      removeOverridesAgents(state, [kind[1] as string]);
      changes.push(command);
    } else if (type === "zakres" || type === "limit") {
      if (applyScopeLimit(ctx, state, kind, argument, additions, cwd, transcript)) changes.push(command);
    } else if (type === "zespol" || type === "zespol-stop") {
      let text: string;
      try {
        if (type === "zespol") {
          const [started, guidance] = ports.team.start(state, session, argument, cwd);
          text = started;
          additions.model.push(guidance);
          additions.zadanie = true;
        } else text = ports.team.stop(state, session);
      } catch (failure) {
        if (!ports.team.isTeamError(failure) && !isOsError(failure)) throw failure;
        additions.danaco_official.push(route(ctx, "work_mode.event.team_error", { command, error: isOsError(failure) ? pythonErrorText(failure) : (failure as Error).message }));
        continue;
      }
      additions.danaco_official.push(text);
      changes.push(command);
    } else if (type === "zgoda-agentow") {
      if (applyApprovalAgents(ctx, state, kind[1] as boolean, argument, additions)) changes.push(command);
    } else if (type === "czat") {
      chatCommand(state, kind[1] as string, deps.chat);
      changes.push(command);
    } else if (type === "request-agent") {
      additions.danaco_official.push(setRequestAgent(ctx, session, kind[1] as boolean));
      changes.push(command);
    } else if (type === "compliance-agent") {
      additions.danaco_official.push(setComplianceAgent(ctx, session, kind[1] as boolean));
      changes.push(command);
    } else if (type === "brevity-agent") {
      additions.danaco_official.push(setBrevityAgent(ctx, session, kind[1] as boolean));
      changes.push(command);
    } else if (type === "cel") {
      const [changed, forOfficial, forModel] = ports.goal.command(session, argument);
      additions.danaco_official.push(forOfficial);
      if (forModel) additions.model.push(forModel);
      if (changed) changes.push(command);
    } else if (type === "wznowienie") {
      additions.danaco_official.push(kind[1] ? ports.resume.enable(state, session, cwd) : ports.resume.disable(state, session, cwd));
      changes.push(command);
    } else if (type === "weryfikuj-dorazna") {
      additions.weryfikacja_dorazna = ports.adhoc.prepare(state, session, argument, cwd);
      changes.push(command);
    } else if (type === "nadzor") {
      if (applySupervision(ctx, state, kind[1] as boolean, argument, additions)) changes.push(command);
    } else if (type === "nadzor-pytanie") {
      (additions.pytania ??= []).push(argument);
    } else if (type === "debug") {
      if (applyDebug(ctx, state, kind[1] as boolean, argument, additions, cwd)) changes.push(command);
    } else if (type === "debug-pytanie") {
      (additions.pytania_debug ??= []).push(argument);
    } else if (type === "flag") {
      const [changed, text] = applyFlag(state, kind[1] as string, argument, deps.catalog.label(command), deps.exec);
      additions.danaco_official.push(text);
      if (changed) changes.push(command);
    } else if (["agent-praca", "agent-start", "agent-czytanie", "agent-blok", "agent-wszystko"].includes(type)) {
      if (type === "agent-praca" && !kind[1]) {
        const table = ports.evidence.finish(setAgents(state));
        if (table) additions.danaco_official.push(route(ctx, "work_mode.event.agents_table_prefix") + table);
      }
      applyAgentsMode(ctx, state, kind, argument);
      changes.push(command);
    }
  }
  if (additions.autopilot && startedWork) ports.autopilot.setState(state);
  if (startedWork && pairs.some(([name]) => COMMANDS_WORK.includes(name))) {
    const standard = ports.supervisorDefault.shouldEnable(state);
    if (standard && applySupervision(ctx, state, true, standard, additions)) changes.push("danaco-supervision-on");
  }
  if (changes.includes("danaco-work-off")) delete state["autopilot"];
  return [changes, startedWork, additions];
}

function changeWithLog(ctx: EventContext, store: { save(state: PyDict, entry?: PyDict | null): void }, state: PyDict, changes: string[], source: string, cwd: string): void {
  void ctx;
  store.save(state, { zdarzenie: "polecenie", polecenia: changes, zrodlo: source, cwd });
}

/** Ścieżka pliku-flagi agenta kontroli dla sesji; obecność pliku oznacza agenta zwolnionego. */
function requestAgentFlag(ctx: EventContext, session: string, directory = REQUEST_AGENT_DIR): string {
  return join(ctx.deps.stateDirectory(), directory, safeSession(session) + ".off");
}

function agentMessage(ctx: EventContext, key: string, name: readonly [string, string], values: Record<string, string> = {}): string {
  return ctx.deps.official(key, "SUPERVISION", { name_en: name[0], name_pl: name[1], ...values });
}

/**
 * Włącza (kasuje flagę) albo zwalnia (tworzy flagę) agenta kontroli; zmienna `variable=off`
 * wyłącza agenta niezależnie od flagi.
 */
function setAgentFlag(ctx: EventContext, session: string, enabled: boolean, directory: string, variable: string, name: readonly [string, string]): string {
  const flag = requestAgentFlag(ctx, session, directory);
  try {
    if (enabled) {
      try {
        rmSync(flag);
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== "ENOENT") throw failure;
      }
    } else {
      mkdirSync(dirname(flag), { recursive: true });
      writeFileSync(flag, teraz(ctx.deps.clock) + "\n", "utf8");
    }
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    return agentMessage(ctx, "work_mode.agent.error", name, { error: osErrorName(failure) });
  }
  const legacy = "DCC_" + (variable.startsWith("DANACO_CODE_CLI_") ? variable.slice("DANACO_CODE_CLI_".length) : variable);
  for (const key of [variable, legacy]) if ((ctx.deps.env[key] ?? "").toLowerCase() === "off") return agentMessage(ctx, "work_mode.agent.env_off", name, { variable: key });
  if (enabled) return agentMessage(ctx, "work_mode.agent.active", name);
  return agentMessage(ctx, "work_mode.agent.released", name, { note: "" });
}

function setRequestAgent(ctx: EventContext, session: string, enabled: boolean): string {
  return setAgentFlag(ctx, session, enabled, REQUEST_AGENT_DIR, "DANACO_CODE_CLI_REQUEST_AGENT", ["security and integrity control", "kontroli bezpieczeństwa i integralności"]);
}

function setComplianceAgent(ctx: EventContext, session: string, enabled: boolean): string {
  return setAgentFlag(ctx, session, enabled, COMPLIANCE_AGENT_DIR, "DANACO_CODE_CLI_COMPLIANCE_AGENT", ["Operator command execution control", "kontroli wykonania poleceń Operatora"]);
}

/** Plik-flaga włączenia agenta zwięzłości: obecność pliku oznacza agenta aktywnego. */
function brevityAgentFlag(ctx: EventContext, session: string): string {
  return join(ctx.deps.stateDirectory(), BREVITY_AGENT_DIR, safeSession(session) + ".on");
}

function setBrevityAgent(ctx: EventContext, session: string, enabled: boolean): string {
  const flag = brevityAgentFlag(ctx, session);
  const name: [string, string] = ["response brevity control", "zwięzłości odpowiedzi"];
  try {
    if (enabled) {
      mkdirSync(dirname(flag), { recursive: true });
      writeFileSync(flag, teraz(ctx.deps.clock) + "\n", "utf8");
    } else if (existsSync(flag)) rmSync(flag);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    return agentMessage(ctx, "work_mode.agent.error", name, { error: osErrorName(failure) });
  }
  return agentMessage(ctx, enabled ? "work_mode.agent.active" : "work_mode.agent.disabled", name);
}

export {
  LOCKS_READING, REQUEST_AGENT_DIR, COMPLIANCE_AGENT_DIR, BREVITY_AGENT_DIR, orderReading, reading, rememberBeforeReading, restoreAfterReading, applyAgentsMode,
  descriptionChanges, sameRemovals, textEndReading, disableWorksAfterEvidence, applyEvidenceDecisions, resolveIssuesA6A9, readAnswersSupervisor,
  unreadAnswersSupervisor, applyApprovalAgents, applySupervision, applyDebug, commandsWithArgument, remarksToArguments, applyScopeLimit, applyCommands,
  changeWithLog, requestAgentFlag, setRequestAgent, setComplianceAgent, brevityAgentFlag, setBrevityAgent, route,
};
export type { Additions, Pair };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
