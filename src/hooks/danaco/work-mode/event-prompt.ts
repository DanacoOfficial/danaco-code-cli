// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-prompt.
//
// Odpowiedzialność: moduł obsługuje wiadomości z poleceniami przesłane przez Danaco Official — składa
// obiekt wyjścia obsługi zdarzenia, kontroluje powtórzenia wiadomości oraz składa komunikat dla
// Danaco Official i kontekst dla modelu po zastosowaniu poleceń.
//
// Zależności: biblioteka standardowa node:crypto, moduły python-format i messages oraz moduły
// work-mode chat-silence, command-queue, commands, event-modes, event-ports, notice, python-io,
// python-string-ops, python-value i state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { pythonStrip } from "../python-format.ts";
import { cleanSeparator } from "../messages.ts";
import type { HookOutput } from "../messages.ts";
import { afterCommands, operatorMessageEvent } from "./chat-silence.ts";
import { SYSTEM_CONTENT } from "./command-queue.ts";
import type { Action } from "./commands.ts";
import { ACCOUNT_BILLING_IDS, MODEL_FREE_REMOVALS } from "./commands.ts";
import { applyCommands, changeWithLog, reading, route, sameRemovals, textEndReading, unreadAnswersSupervisor } from "./event-modes.ts";
import type { Additions, Pair } from "./event-modes.ts";
import type { EventContext } from "./event-ports.ts";
import { hasMarker, modelNotice, normalizeNotice, wrapOutput } from "./notice.ts";
import { isOsError } from "./python-io.ts";
import { dictOrEmpty, dictStrict, encodeReplace, subscript } from "./python-string-ops.ts";
import { isPyDict, pyFloat, pyNumber, pyStr, pythonDumps, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { descriptionWhole, LOCKS, safeSession } from "./state.ts";

const HOOK_LABEL = "danaco-work";
const SEEN_LIMIT = 200;
const LOCK_KINDS: readonly string[] = ["blok", "wszystko", "start", "agent-blok", "agent-wszystko", "agent-start"];

/** Zapisuje obiekt wyjścia hooka: dołącza dodatki nadzorcy, banery Danaco Official i nazwy bieżące poleceń. */
function emit(ctx: EventContext, data: PyDict, attach = true): void {
  const addition = ctx.addition;
  if (addition.kontekst || addition.komunikat) {
    if (addition.komunikat) data["systemMessage"] = [data["systemMessage"], addition.komunikat].filter((part) => pyTruthy(part as PyValue)).join("\n");
    if (addition.kontekst) {
      if (!Object.hasOwn(data, "hookSpecificOutput")) data["hookSpecificOutput"] = { hookEventName: "UserPromptSubmit" };
      const output = dictStrict(data["hookSpecificOutput"]);
      output["additionalContext"] = [output["additionalContext"], addition.kontekst].filter((part) => pyTruthy(part as PyValue)).join("\n\n");
    }
    addition.kontekst = "";
    addition.komunikat = "";
  }
  const attached = attach ? ctx.deps.messages.attachOfficial(data as HookOutput) : data;
  const result = attached as unknown as PyDict;
  const containers: [PyDict, string[]][] = [[result, ["systemMessage", "reason"]], [dictOrEmpty(result["hookSpecificOutput"]), ["additionalContext", "permissionDecisionReason"]]];
  for (const [container, fields] of containers) {
    for (const field of fields) {
      if (typeof container[field] === "string") container[field] = ctx.deps.catalog.modernize(normalizeNotice(container[field] as string));
    }
  }
  ctx.output.push(pythonDumps(cleanSeparator(result) as PyValue, false, false));
}

/** Grupa standardu DANACO NOTICE polecenia (znacznik komunikatu); brak wpisu daje GUARD. */
function groupById(directory: PyDict): Map<string, string> {
  const result = new Map<string, string>();
  const items = [...(Array.isArray(directory["commands"]) ? (directory["commands"] as PyDict[]) : []), ...(Array.isArray(directory["removed_commands"]) ? (directory["removed_commands"] as PyDict[]) : [])];
  for (const item of items) {
    const group = pyTruthy(item["notice_group"]) ? pyStr(item["notice_group"]) : "GUARD";
    const variants = isPyDict(item["variants"]) ? Object.values(item["variants"]) : [];
    const legacy = isPyDict(item["legacy_ids"]) ? Object.values(item["legacy_ids"]) : [];
    const routes = isPyDict(item["arg_routes"]) ? Object.values(item["arg_routes"]) : [];
    for (const id of [item["id"], ...variants, ...legacy, ...routes]) if (pyTruthy(id as PyValue) && !result.has(pyStr(id))) result.set(pyStr(id), group);
  }
  return result;
}

/**
 * Wyznacza grupę znacznika komunikatu dla polecenia o zadanym identyfikatorze.
 *
 * @param ctx Kontekst obsługi zdarzenia.
 * @param commandId Identyfikator polecenia.
 * @returns Nazwa grupy znacznika; grupa domyślna, gdy polecenie nie określa grupy.
 */
function commandGroup(ctx: EventContext, commandId: string): string {
  return groupById(ctx.deps.catalog.directory).get(commandId) ?? "GUARD";
}

/** Wyliczenie aktywnych blokad do banera po angielsku i po polsku; bez blokad: none i brak. */
function locksTexts(state: PyDict): [string, string] {
  const names = Object.entries(dictStrict(subscript(state, "blokady"))).filter(([key, value]) => pyTruthy(value) && Object.hasOwn(LOCKS, key)).map(([key]) => LOCKS[key] as string);
  return [names.join(", ") || "none", names.join(", ") || "brak"];
}

/**
 * Wyznacza grupę znacznika komunikatu dla zbioru zmian trybu.
 *
 * @param ctx Kontekst obsługi zdarzenia.
 * @param changes Lista nazw poleceń zmieniających stan.
 * @returns Nazwa grupy znacznika zależna od tego, czy zmiany obejmują blokady trybu.
 */
function changeGroup(ctx: EventContext, changes: string[]): string {
  return changes.some((name) => LOCK_KINDS.includes((ctx.deps.catalog.commands.get(name) as Action)[0] as string)) ? "MODE" : "GUARD";
}

/**
 * Składa tekstowe podsumowanie zbioru zmian trybu z etykietami poleceń.
 *
 * @param ctx Kontekst obsługi zdarzenia.
 * @param changes Lista nazw poleceń zmieniających stan.
 * @returns Tekstowe podsumowanie zmian z etykietami poleceń.
 */
function changeSummary(ctx: EventContext, changes: string[]): string {
  return changes.map((name) => `\`${ctx.deps.catalog.label(name)}\``).join(", ");
}

/** Identyfikatory wiadomości do kontroli powtórzeń: uuid aplikacji (bez limitu czasu) i skrót treści (20 s). */
function messageIds(uuid: string, text: string | null): [string, number][] {
  const ids: [string, number][] = uuid ? [["u:" + uuid, 86400.0]] : [];
  ids.push(["h:" + createHash("sha1").update(encodeReplace(pythonStrip(text || ""))).digest("hex").slice(0, 16), 20.0]);
  return ids;
}

/**
 * Prawda, gdy wiadomość jest nowa i jej identyfikatory zapisano w stanie; fałsz, gdy ta sama wiadomość trafiła już inną
 * ścieżką. Skrót treści porównuje się tylko z poprzednią wiadomością z innej ścieżki, więc to samo polecenie wpisane
 * dwa razy tą samą drogą jest nową wiadomością.
 */
function claimMessage(ctx: EventContext, state: PyDict, ids: [string, number][], source = "prompt"): boolean {
  const now = ctx.deps.clock.now() / 1000;
  const work = dictStrict(subscript(state, "praca"));
  if (!Object.hasOwn(work, "zastosowane_id")) work["zastosowane_id"] = {};
  const seen = dictStrict(work["zastosowane_id"]);
  const value = (key: string): number => pyNumber(seen[key]);
  if (ids.some(([ident, ttl]) => ident.startsWith("u:") && Object.hasOwn(seen, ident) && now - value(ident) <= ttl)) return false;
  for (const [ident, ttl] of ids) {
    const lastTime = Object.hasOwn(seen, "ostatnia_t") ? value("ostatnia_t") : 0;
    if (ident.startsWith("h:") && seen["ostatnia"] === ident && seen["ostatnie_zrodlo"] !== source && now - lastTime <= ttl) {
      seen["ostatnie_zrodlo"] = source;
      return false;
    }
  }
  for (const [ident] of ids) {
    seen[ident] = pyFloat(now);
    if (ident.startsWith("h:")) Object.assign(seen, { ostatnia: ident, ostatnia_t: pyFloat(now), ostatnie_zrodlo: source });
  }
  const old = Object.keys(seen).filter((key) => key.startsWith("u:")).sort((left, right) => value(left) - value(right));
  for (const key of old.slice(0, Math.max(0, old.length - SEEN_LIMIT))) delete seen[key];
  for (const key of Object.keys(seen).filter((name) => name.startsWith("h:") && name !== seen["ostatnia"])) delete seen[key];
  return true;
}

/** Tekst nagłówka widoku trybu dla zakresu z dowodem. */
function evidenceStatus(ctx: EventContext, container: PyDict, scopeKey: string): string {
  const proof = dictStrict(container["dowod"]);
  const field = (name: string): string => (Object.hasOwn(proof, name) ? pyStr(proof[name]) : "None");
  return route(ctx, "work_mode.event.evidence_status", { scope: route(ctx, scopeKey), stage: field("etap"), model: field("model"), table: ctx.deps.ports.evidence.table(proof) });
}

/** Wynik hooka UserPromptSubmit dla wiadomości z poleceniami: stan, widoki, baner dla Danaco Official i kontekst dla modelu. */
async function handleCommandsModes(ctx: EventContext, event: PyDict, session: string, store: PromptStore): Promise<number> {
  const deps = ctx.deps;
  const ports = deps.ports;
  const prompt = pyTruthy(event["prompt"]) ? pyStr(event["prompt"]) : "";
  const { pairs: recognized, rest } = deps.catalog.recognize(prompt);
  let pairs: Pair[] = recognized;
  const eventName = pyTruthy(event["hook_event_name"]) ? pyStr(event["hook_event_name"]) : "UserPromptSubmit";
  const text = (name: string): string => (pyTruthy(event[name]) ? pyStr(event[name]) : "");
  if (pairs.length === 0) {
    let state = store.load(session);
    ports.prompt.initQueue(event, session, store);
    ports.prompt.armObserver(event, session, store);
    let fromChat = "";
    try {
      fromChat = operatorMessageEvent(store, session, prompt, deps.chat);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      deps.diagnostics(`czat: stan niedostepny: ${(failure as Error).message}`);
    }
    if (fromChat) ctx.addition.kontekst = [ctx.addition.kontekst, fromChat].filter(Boolean).join("\n\n");
    if (SYSTEM_CONTENT.test(prompt)) return 0;
    if (pyTruthy(dictStrict(subscript(state, "praca"))["wlaczona"])) {
      if (pyTruthy(state["loop"])) {
        store.lock(() => {
          state = store.load(session);
          if (ports.loopGuard.messageDanacoOfficial(state)) store.save(state);
        });
      }
      if (pyTruthy(dictStrict(subscript(state, "praca"))["oddania"])) {
        store.lock(() => {
          state = store.load(session);
          dictStrict(subscript(state, "praca"))["oddania"] = 0;
          store.save(state);
        });
      }
      const context = [route(ctx, "work_mode.event.work_still_on", { label: HOOK_LABEL })];
      const work = dictStrict(subscript(state, "praca"));
      if (pyTruthy(work["zlecenie"])) context.push(route(ctx, "work_mode.event.order_line", { order: pyStr(work["zlecenie"]) }));
      if (reading(state)) context.push(messageReading(ctx));
      emit(ctx, { hookSpecificOutput: { hookEventName: eventName, additionalContext: context.join("\n") } });
    }
    return 0;
  }
  let names = pairs.map(([name]) => name);
  const views: string[] = [];
  const quiet = sameRemovals(ctx, pairs, rest, MODEL_FREE_REMOVALS);
  let changes: string[] = [];
  let startedWork = false;
  let additions: Additions = { danaco_official: [], model: [], _sesja: session };
  store.lock(() => {
    const state = store.load(session);
    if (claimMessage(ctx, state, messageIds(text("danaco_uuid"), prompt), pyTruthy(event["danaco_relay"]) ? "relay" : "prompt")) {
      [changes, startedWork, additions] = applyCommands(ctx, state, session, pairs, rest, text("cwd"), text("transcript_path"));
    } else {
      names = [];
      pairs = [];
    }
    if (changes.length > 0) changeWithLog(ctx, store, state, changes, eventName, text("cwd"));
    else store.save(state, null);
  });
  const chatContext = quiet ? "" : afterCommands(store, session, text("transcript_path"), deps.chat);
  const state = store.load(session);
  ports.prompt.initQueue(event, session, store);
  ports.prompt.armObserver(event, session, store);
  const agentsDirectory = ports.prompt.agentsDirectory(session);
  for (const [command, argument] of pairs) {
    const kind = deps.catalog.commands.get(command) as Action;
    const [type, detail] = [kind[0] as string, kind[1] as string];
    const sessionId = text("session_id") || session;
    if (type === "widok" && detail === "tryb") {
      views.push(deps.catalog.modernize(descriptionWhole(state, deps.stateDeps) + "\n" + ports.prompt.stateRows(state, session)));
      for (const [container, key] of [[dictStrict(subscript(state, "praca")), "work_mode.event.scope_main"], [dictStrict(subscript(state, "agenci")), "work_mode.event.scope_agents"]] as [PyDict, string][]) {
        if (pyTruthy(container["dowod"])) views.push(evidenceStatus(ctx, container, key));
      }
    } else if (type === "widok" && detail === "raport") {
      views.push(await ports.prompt.report(state, sessionId, argument, text("transcript_path"), text("cwd"), store, unreadAnswersSupervisor(ctx, store, session), agentsDirectory));
    } else if (type === "widok" && detail === "koszt") views.push(await ports.prompt.costText(text("transcript_path"), agentsDirectory));
    else if (type === "widok" && detail === "konta") views.push(await ports.prompt.accountsView());
    else if (type === "widok" && ACCOUNT_BILLING_IDS.includes(command)) views.push(await ports.prompt.billing(command, sessionId, text("transcript_path"), agentsDirectory));
    else if (type === "widok" && detail === "sesje-aktywne") views.push(await ports.prompt.sessionsHash(argument));
    else if (type === "weryfikuj-dorazna") views.push(await ports.prompt.adhocView(event, session, store, additions.weryfikacja_dorazna));
    else if (type === "widok" && detail === "dziennik") views.push(route(ctx, "work_mode.event.journal_header") + "\n" + ports.prompt.journal(store, session).join("\n"));
    else if (type === "widok" && detail === "sesja-id") views.push(await ports.prompt.sessionInfo(text("session_id") || "-", text("cwd")));
    else if (type === "widok" && detail === "sesje") views.push(await ports.prompt.sessionsAll());
    else if (type === "widok" && detail === "decyzje") views.push(ports.prompt.decisions(state, unreadAnswersSupervisor(ctx, store, session)));
    else if (type === "agenci-tlo") views.push(await ports.prompt.agentsView(session, detail, argument));
    else if (type === "execute") views.push(await ports.prompt.execute(detail, argument, event, session, store, state, command));
  }
  if (changes.includes("danaco-work-off")) {
    const path = await ports.prompt.writeCostReport(event, session, "danaco-work-off");
    if (path) additions.danaco_official.push(route(ctx, "work_mode.event.cost_report_saved", { path }));
  }
  const decisionOnly = changes.length > 0 && changes.every((name) => ["akceptuj", "odrzuc"].includes((deps.catalog.commands.get(name) as Action)[0] as string));
  const label = names.map((name) => deps.catalog.label(name)).join(", ");
  const group = changeGroup(ctx, changes);
  const [locksEn, locksPl] = locksTexts(state);
  const message: string[] = [];
  if (changes.length > 0 && !decisionOnly) {
    message.push(deps.official(group === "MODE" ? "work_mode.notice.modes_changed" : "work_mode.notice.work_changed", group, { description: changeSummary(ctx, changes), locks_en: locksEn, locks_pl: locksPl }));
  }
  for (const evidenceText of additions.danaco_official) message.push("", evidenceText);
  if (views.length > 0) {
    const viewGroup = names.length > 0 ? commandGroup(ctx, names[0] as string) : "GUARD";
    const shown = views.map((view) => (hasMarker(view) ? view : wrapOutput(viewGroup, `Result of ${label}:`, `Wynik polecenia ${label}:`, view)));
    message.push("", shown.join("\n\n"));
  }
  for (const [old, id] of deps.catalog.legacyUsed(prompt)) message.push("", deps.official("work_mode.notice.renamed", "GUARD", { old, new: deps.catalog.labels.get(id) ?? id }));
  const officialText = pythonStrip(message.join("\n"));
  const modelNames = names.filter((name) => !MODEL_FREE_REMOVALS.has(name));
  const modelChanges = changes.filter((name) => !MODEL_FREE_REMOVALS.has(name));
  if (quiet) {
    emit(ctx, { decision: "block", reason: "", systemMessage: officialText });
    return 0;
  }
  const pure = !rest && !startedWork && !additions.zadanie;
  const modelParts: string[] = [];
  const model = (key: string, group_: string, values: Record<string, string | number>): string => modelNotice(deps.messages, key, group_, values);
  if (modelChanges.length > 0 && !decisionOnly) {
    modelParts.push(model(group === "MODE" ? "work_mode.notice.modes_changed" : "work_mode.notice.work_changed", group, { description: changeSummary(ctx, modelChanges), locks_en: locksEn, locks_pl: locksPl }));
  } else if (modelNames.length > 0 && !pure && modelChanges.length === 0) {
    modelParts.push(model("work_mode.notice.view_shown", "GUARD", { commands: modelNames.map((name) => deps.catalog.label(name)).join(", ") }));
  }
  for (const evidenceText of additions.model) modelParts.push("", evidenceText);
  if (chatContext) modelParts.push("", chatContext);
  if (pure) {
    if (modelChanges.length > 0 && reading(state)) modelParts.push("", messageReading(ctx));
    if (changes.includes("danaco-work-readonly-off")) modelParts.push("", textEndReading(ctx, state));
    const modelText = pythonStrip(modelParts.join("\n"));
    if (modelText) ports.prompt.addNotice(store, session, modelText);
    emit(ctx, { decision: "block", reason: "", systemMessage: officialText });
    return 0;
  }
  if (startedWork) {
    modelParts.push("", workRules(ctx));
    const order = dictStrict(subscript(state, "praca"))["zlecenie"];
    if (pyTruthy(order)) modelParts.push("", route(ctx, "work_mode.event.order_line", { order: pyStr(order) }));
  }
  if (reading(state)) modelParts.push("", messageReading(ctx));
  if (views.length > 0) modelParts.push("", views.join("\n\n"));
  if (changes.includes("danaco-work-readonly-off")) modelParts.push("", textEndReading(ctx, state));
  else if (modelNames.length > 0) modelParts.push("", route(ctx, "work_mode.event.state_accept"));
  const result: PyDict = { systemMessage: officialText };
  const modelText = pythonStrip(modelParts.join("\n"));
  if (modelText) result["hookSpecificOutput"] = { hookEventName: eventName, additionalContext: modelText };
  emit(ctx, result);
  return 0;
}

/**
 * Składa tekst zasady pracy w trybie tylko do odczytu.
 *
 * @param ctx Kontekst obsługi zdarzenia.
 * @returns Tekst zasady pracy w trybie tylko do odczytu.
 */
function messageReading(ctx: EventContext): string {
  return route(ctx, "work_mode.event.read_only_rule", { label: HOOK_LABEL });
}

/**
 * Składa tekst zasad pracy ciągłej.
 *
 * @param ctx Kontekst obsługi zdarzenia.
 * @returns Tekst zasad pracy ciągłej.
 */
function workRules(ctx: EventContext): string {
  return route(ctx, "work_mode.event.work_rules");
}

/** Magazyn stanu używany przez obsługę wiadomości (podzbiór `Store`). */
interface PromptStore {
  load(session: string): PyDict;
  lock<T>(action: () => T): T;
  save(state: PyDict, entry?: PyDict | null): void;
  appendEntry(entry: PyDict): void;
}

export { HOOK_LABEL, LOCK_KINDS, emit, groupById, commandGroup, locksTexts, changeGroup, changeSummary, messageIds, claimMessage, handleCommandsModes, messageReading, workRules };
export type { PromptStore };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
