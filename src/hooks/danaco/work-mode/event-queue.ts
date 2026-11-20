// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-queue.
//
// Odpowiedzialność: moduł obsługuje kolejkę wiadomości klienta — stosuje polecenia wpisane w trakcie
// tury, zanim klient je przekaże, dostarcza niewidziane wcześniej wiadomości Danaco Official oraz
// obsługuje pytania do nadzorcy i debugera w tym samym oknie zdarzenia.
//
// Zależności: typ EnvSource, moduł python-format oraz moduły work-mode command-queue, commands,
// event-modes, event-prompt, event-ports, notice oraz moduły pomocnicze wartości.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { EnvSource } from "../../../config/index.ts";
import { pythonStrip } from "../python-format.ts";
import { elapsedTime, messages as queueMessages } from "./command-queue.ts";
import type { QueueEntry } from "./command-queue.ts";
import type { Action } from "./commands.ts";
import { MODEL_FREE_REMOVALS } from "./commands.ts";
import { applyCommands, changeWithLog, reading, route, textEndReading } from "./event-modes.ts";
import type { Additions, Pair } from "./event-modes.ts";
import { changeGroup, changeSummary, claimMessage, emit, locksTexts, messageIds, messageReading, workRules } from "./event-prompt.ts";
import type { PromptStore } from "./event-prompt.ts";
import type { EventContext } from "./event-ports.ts";
import { modelNotice } from "./notice.ts";
import { pythonFloatOrNull } from "./python-digits.ts";
import { isOsError } from "./python-io.ts";
import { dictStrict, subscript } from "./python-string-ops.ts";
import { pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

const SEEN_LIMIT = 200;

/** Sekundy ze zmiennej środowiska; jawne 0 jest wartością, a wartość niepoprawna daje domyślną. */
function seconds(env: EnvSource, name: string, fallback: number, least: number): number {
  const raw = env[name];
  const value = pythonFloatOrNull(raw ? raw : String(fallback));
  if (value === null) return fallback;
  return value > least ? value : least;
}

/** Czas w sekundach, przez jaki polecenie czekające w kolejce klienta zatrzymuje narzędzia; starszy wpis jest nieaktualny. */
function validityCommands(env: EnvSource): number {
  return seconds(env, "DANACO_WORK_COMMAND_VALIDITY", 900, 10);
}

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

/** Zapamiętuje wiadomości już obecne w transkrypcie, aby nie były ponownie dostarczane ani stosowane. */
function initializeQueue(ctx: EventContext, event: PyDict, session: string, store: PromptStore): void {
  void ctx;
  const entries = queueMessages(pyTruthy(event["transcript_path"]) ? pyStr(event["transcript_path"]) : null);
  store.lock(() => {
    const state = store.load(session);
    const work = dictStrict(subscript(state, "praca"));
    if (work["obsluzone"] === null || work["obsluzone"] === undefined) {
      work["obsluzone"] = entries.map((entry) => entry.klucz).slice(-SEEN_LIMIT);
      store.save(state, null);
    }
  });
}

/** Wiadomości Danaco Official z kolejki klienta, których agent jeszcze nie dostał; każda jest dostarczana raz, w każdym trybie. */
function receiveQueue(ctx: EventContext, event: PyDict, session: string, store: PromptStore): string[] {
  const entries = queueMessages(pyTruthy(event["transcript_path"]) ? pyStr(event["transcript_path"]) : null);
  if (entries.length === 0) return [];
  const fresh = store.lock((): QueueEntry[] | null => {
    const state = store.load(session);
    const work = dictStrict(subscript(state, "praca"));
    const seen = work["obsluzone"];
    if (seen === null || seen === undefined) {
      work["obsluzone"] = entries.map((entry) => entry.klucz).slice(-SEEN_LIMIT);
      store.save(state, null);
      return null;
    }
    const known = new Set(seen as string[]);
    const unseen = entries.filter((entry) => !known.has(entry.klucz));
    if (unseen.length === 0) return null;
    work["obsluzone"] = [...(seen as string[]), ...unseen.map((entry) => entry.klucz)].slice(-SEEN_LIMIT);
    store.save(state, null);
    return unseen;
  });
  if (fresh === null) return [];
  return fresh.filter((entry) => entry.oczekuje && ctx.deps.catalog.recognize(entry.tresc).pairs.length === 0).map((entry) => route(ctx, "work_mode.event.queue_message", { text: entry.tresc }));
}

/** Po zastosowaniu poleceń świeżo włączony nadzór albo debuger dostaje czystą skrzynkę i proces w tle. */
function supervisionAfterCommand(ctx: EventContext, event: PyDict, session: string, store: PromptStore, beforeStart: PyValue | undefined, beforeDebugStart?: PyValue | undefined): void {
  const ports = ctx.deps.ports;
  const state = store.load(session);
  const supervision = dictStrict(subscript(state, "nadzor"));
  if (pyTruthy(supervision["wlaczony"]) && (supervision["od"] ?? null) !== (beforeStart ?? null)) {
    ports.supervisor.enable(store, session, event);
    ports.prompt.armSupervisor(event, session, store);
  }
  const debug = dictStrict(subscript(state, "debug"));
  if (pyTruthy(debug["wlaczony"]) && (debug["od"] ?? null) !== (beforeDebugStart ?? null)) {
    ports.debugger.enable(store, session);
    ports.prompt.armDebugger(event, session, store);
  }
}

/** Stosuje polecenia wpisane w trakcie tury, zanim klient je przekaże; zwraca kontekst dla modelu i komunikat dla Danaco Official. */
function commandsWithQueue(ctx: EventContext, event: PyDict, session: string, store: PromptStore): [string, string] {
  const deps = ctx.deps;
  const ports = deps.ports;
  const now = deps.clock.now() / 1000;
  const validity = validityCommands(deps.env);
  const candidates: [string, Pair[], string, string, string][] = [];
  for (const entry of queueMessages(pyTruthy(event["transcript_path"]) ? pyStr(event["transcript_path"]) : null)) {
    if (!entry.oczekuje) continue;
    const moment = elapsedTime(entry.klucz.split("|")[0]);
    if (moment === null || now - moment > validity) continue;
    const { pairs, rest } = deps.catalog.recognize(entry.tresc);
    if (pairs.length > 0) candidates.push([entry.klucz, pairs, rest, entry.uuid ?? "", entry.tresc]);
  }
  if (candidates.length === 0) return ["", ""];
  const changes: string[] = [];
  let startedWork = false;
  const all: Additions = { danaco_official: [], model: [], pytania: [], pytania_debug: [], _sesja: session };
  let supervisionBefore: PyValue | undefined;
  let debugBefore: PyValue | undefined;
  let state: PyDict = {};
  const proceed = store.lock((): boolean => {
    state = store.load(session);
    const work = dictStrict(subscript(state, "praca"));
    const applied = pyTruthy(work["zastosowane"]) ? [...(work["zastosowane"] as string[])] : [];
    const fresh = candidates.filter((candidate) => !applied.includes(candidate[0]));
    if (fresh.length === 0) return false;
    supervisionBefore = dictStrict(subscript(state, "nadzor"))["od"];
    debugBefore = dictStrict(subscript(state, "debug"))["od"];
    for (const [key, pairs, rest, uuid, content] of fresh) {
      if (!claimMessage(ctx, state, messageIds(uuid, content), "queue")) {
        applied.push(key);
        continue;
      }
      const toApply = pairs.filter(([name]) => !["widok", "agenci-tlo", "execute"].includes((deps.catalog.commands.get(name) as Action)[0] as string));
      if (toApply.length > 0) {
        const [changed, started, additions] = applyCommands(ctx, state, session, toApply, rest, text(event, "cwd"), text(event, "transcript_path"));
        changes.push(...changed);
        all.danaco_official.push(...additions.danaco_official);
        all.model.push(...additions.model);
        all.pytania?.push(...(additions.pytania ?? []));
        all.pytania_debug?.push(...(additions.pytania_debug ?? []));
        startedWork = startedWork || started;
      }
      applied.push(key);
    }
    work["zastosowane"] = applied.slice(-SEEN_LIMIT);
    if (changes.length > 0) changeWithLog(ctx, store, state, changes, "kolejka", event["cwd"] as string);
    else store.save(state, null);
    return true;
  });
  if (!proceed) return ["", ""];
  try {
    supervisionAfterCommand(ctx, event, session, store, supervisionBefore, debugBefore);
    for (const question of (all.pytania_debug ?? []).filter(Boolean)) {
      if (pyTruthy(dictStrict(subscript(store.load(session), "debug"))["wlaczony"])) {
        const [, isNew] = ports.supervisor.askQuestion(store, ports.debugger.key(session), question);
        if (isNew) all.danaco_official.push(route(ctx, "work_mode.event.debugger_question_queued", { name: ports.debugger.NAME }));
      } else all.danaco_official.push(route(ctx, "work_mode.event.debugger_off_hint", { name: ports.debugger.NAME }));
    }
    for (const question of (all.pytania ?? []).filter(Boolean)) {
      if (pyTruthy(dictStrict(subscript(store.load(session), "nadzor"))["wlaczony"])) {
        const [, isNew] = ports.supervisor.askQuestion(store, session, question);
        if (isNew) all.danaco_official.push(route(ctx, "work_mode.event.supervisor_question_queued", { name: ports.supervisor.NAME }));
      } else all.danaco_official.push(route(ctx, "work_mode.event.supervisor_off_hint", { name: ports.supervisor.NAME }));
    }
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    deps.diagnostics(`nadzorca: polecenie z kolejki nie zastosowane: ${(failure as Error).message}`);
  }
  if (changes.length === 0 && all.danaco_official.length === 0) return ["", ""];
  const context: string[] = [];
  const message: string[] = [];
  if (changes.length > 0) {
    const group = changeGroup(ctx, changes);
    const [locksEn, locksPl] = locksTexts(state);
    const modelChanges = changes.filter((name) => !MODEL_FREE_REMOVALS.has(name));
    if (modelChanges.length > 0) {
      context.push(modelNotice(deps.messages, "work_mode.notice.modes_changed_during", group, { description: changeSummary(ctx, modelChanges), locks_en: locksEn, locks_pl: locksPl }));
      if (startedWork) {
        context.push("", workRules(ctx));
        const order = dictStrict(subscript(state, "praca"))["zlecenie"];
        if (pyTruthy(order)) context.push("", route(ctx, "work_mode.event.order_line", { order: pyStr(order) }));
      }
      if (reading(state)) context.push("", messageReading(ctx));
      if (modelChanges.includes("danaco-work-readonly-off")) context.push("", textEndReading(ctx, state));
    }
    message.push(deps.official("work_mode.notice.modes_changed_during", group, { description: changeSummary(ctx, changes), locks_en: locksEn, locks_pl: locksPl }));
  }
  for (const item of all.model) context.push("", item);
  for (const item of all.danaco_official) message.push("", item);
  return [pythonStrip(context.join("\n")), pythonStrip(message.join("\n"))];
}

/** `/supervision-question <pytanie>` jako cała wiadomość: hook czeka na odpowiedź nadzorcy i pokazuje ją w tym samym oknie. */
function handleSupervisorQuestion(ctx: EventContext, event: PyDict, session: string, store: PromptStore, state: PyDict, questions: string[]): number {
  const supervisor = ctx.deps.ports.supervisor;
  const settings = dictStrict(subscript(state, "nadzor"));
  if (!pyTruthy(settings["wlaczony"])) {
    emit(ctx, { decision: "block", reason: route(ctx, "work_mode.event.supervisor_question_off", { name: supervisor.NAME }) });
    return 0;
  }
  const question = pythonStrip(questions.filter(Boolean).join("\n"));
  if (!question) {
    emit(ctx, { decision: "block", reason: supervisor.summary(store, session, settings) + route(ctx, "work_mode.event.supervisor_question_hint") });
    return 0;
  }
  ctx.deps.ports.prompt.armSupervisor(event, session, store);
  const [id, isNew] = supervisor.askQuestion(store, session, question);
  if (isNew) {
    try {
      store.appendEntry({ zdarzenie: "nadzor-pytanie", sesja: session, powod: supervisor.shorten(question, 160) });
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }
  const answer = supervisor.waitOnAnswer(store, session, id, supervisor.waitingTime(supervisor.configuration()));
  emit(ctx, { decision: "block", reason: answer === null ? route(ctx, "work_mode.event.supervisor_question_pending", { name: supervisor.NAME }) : route(ctx, "work_mode.event.supervisor_answer", { name: supervisor.NAME, answer }) });
  return 0;
}

/** `/debugger-question <pytanie>`: hook czeka na odpowiedź debugera i pokazuje ją w tym samym oknie. */
function handleDebuggerQuestion(ctx: EventContext, event: PyDict, session: string, store: PromptStore, state: PyDict, questions: string[]): number {
  const ports = ctx.deps.ports;
  const settings = dictStrict(subscript(state, "debug"));
  const question = pythonStrip(questions.filter(Boolean).join("\n"));
  if (!question) {
    emit(ctx, { decision: "block", reason: ports.debugger.summary(store, session, settings) + route(ctx, "work_mode.event.debugger_question_hint") });
    return 0;
  }
  if (!pyTruthy(settings["wlaczony"])) {
    emit(ctx, { decision: "block", reason: route(ctx, "work_mode.event.debugger_question_off", { name: ports.debugger.NAME }) });
    return 0;
  }
  ports.prompt.armDebugger(event, session, store);
  const key = ports.debugger.key(session);
  const [id, isNew] = ports.supervisor.askQuestion(store, key, question);
  if (isNew) {
    try {
      store.appendEntry({ zdarzenie: "debug-pytanie", sesja: session, powod: ports.supervisor.shorten(question, 160) });
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }
  const answer = ports.supervisor.waitOnAnswer(store, key, id, ports.supervisor.waitingTime(ports.debugger.configuration()));
  emit(ctx, { decision: "block", reason: answer === null ? route(ctx, "work_mode.event.debugger_question_pending", { name: ports.debugger.NAME }) : route(ctx, "work_mode.event.debugger_answer", { name: ports.debugger.NAME, answer }) });
  return 0;
}

export { seconds, validityCommands, initializeQueue, receiveQueue, supervisionAfterCommand, commandsWithQueue, handleSupervisorQuestion, handleDebuggerQuestion };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
