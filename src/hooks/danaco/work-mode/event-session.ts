// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-session.
//
// Odpowiedzialność: moduł obsługuje rozpoczęcie sesji oraz reguły własne, które oceniają wyjście
// pozostałych trybów po zakończeniu ich obsługi; składa kontekst początkowy sesji oraz, dla agenta
// podrzędnego, opis hierarchii i blokad.
//
// Zależności: biblioteka standardowa node:fs oraz moduły work-mode event-modes, event-prompt,
// event-stop-ports, notice, python-string-ops, python-value i state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync } from "node:fs";
import { reading, route } from "./event-modes.ts";
import { emit, locksTexts, messageReading, workRules } from "./event-prompt.ts";
import type { StopContext } from "./event-stop-ports.ts";
import { modelNotice } from "./notice.ts";
import { dictStrict, subscript } from "./python-string-ops.ts";
import { pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { active, agentState, safeSession } from "./state.ts";

/** Port reguł własnych: ścieżka pliku reguł oraz ocena wyjścia po zakończeniu obsługi zdarzenia. */
interface RulesHookPort {
  rulesFile(): string;
  maxSizeBytes(): number;
  afterHook(event: PyDict, output: string, options: { unlocked: () => boolean; modes: Record<string, boolean> | null }): string;
  unlockedPassword(event: PyDict): boolean;
}

/** Kontekst obsługi sesji i reguł. */
interface SessionContext extends StopContext {
  readonly rules: RulesHookPort;
}

/** Tryby, po których obsłudze oceniane są reguły edytora; obserwator i weryfikator są poza regułami. */
const MODES_WITH_RULES: readonly string[] = ["prompt", "narzedzie", "stop", "sesja", "reguly"];

/**
 * Wyznacza nazwę zdarzenia z danych zdarzenia.
 *
 * @param event Słownik danych zdarzenia.
 * @returns Nazwa zdarzenia; nazwa rozpoczęcia sesji, gdy dane nie określają nazwy.
 */
function eventName(event: PyDict): string {
  return pyTruthy(event["hook_event_name"]) ? String(event["hook_event_name"]) : "SessionStart";
}

/**
 * Sprowadza wartość do tekstu, traktując wartość fałszywą jak łańcuch pusty.
 *
 * @param value Wartość wejściowa.
 * @returns Reprezentacja tekstowa wartości albo łańcuch pusty.
 */
function textOf(value: unknown): string {
  return pyTruthy(value as PyValue) ? String(value) : "";
}

/** Kontekst startu sesji: opis trybów, zasady pracy, tryb odczytu i stan ciszy w oknie. */
function handleSessions(ctx: SessionContext, event: PyDict): number {
  if (pyTruthy(event["agent_id"])) return 0;
  const { stop, deps } = ctx;
  const session = safeSession(event["session_id"]);
  const store = deps.openStore();
  const noContext = pyTruthy(deps.env["DANACO_WORK_NO_CONTEXT"] as PyValue);
  if (stop.isSubagent()) {
    const requesting = stop.sessionStateRequesting();
    const full = requesting ? requesting[0].load(requesting[1]) : store.load(session);
    const effective = agentState(full);
    const hierarchy = stop.hierarchySafely();
    if (noContext || active(effective).length === 0) {
      if (hierarchy) emit(ctx, { hookSpecificOutput: { hookEventName: eventName(event), additionalContext: hierarchy } });
      return 0;
    }
    const [english, polish] = locksTexts(effective);
    const lines = [
      ...(hierarchy ? [hierarchy, ""] : []),
      modelNotice(deps.messages, "work_mode.notice.session_subagent", "SESSION", { description: active(effective).join(", ") || "0", locks_en: english, locks_pl: polish }),
    ];
    if (reading(effective)) lines.push("", stop.forSubagents(messageReading(ctx)));
    emit(ctx, { hookSpecificOutput: { hookEventName: eventName(event), additionalContext: lines.join("\n") } });
    return 0;
  }
  let state = store.load(session);
  stop.armObserverSafely(event, session, store);
  const chatRule = stop.isSubagent() ? "" : stop.chatSessionStart(store, session, textOf(event["source"]));
  state = store.load(session);
  const marker = stop.markerRoleSafely(textOf(event["session_id"]), event);
  if (noContext || !(active(state).length > 0 || chatRule)) {
    if (marker) emit(ctx, { hookSpecificOutput: { hookEventName: eventName(event), additionalContext: marker } });
    return 0;
  }
  const [english, polish] = locksTexts(state);
  const snapshot = { description: active(state).join(", ") || "0", locks_en: english, locks_pl: polish };
  const lines = [...(marker ? [marker] : []), modelNotice(deps.messages, "work_mode.notice.session_snapshot", "SESSION", snapshot)];
  if (chatRule) lines.push("", chatRule);
  const work = dictStrict(subscript(state, "praca"));
  if (pyTruthy(work["wlaczona"])) {
    lines.push("", workRules(ctx));
    if (pyTruthy(work["zlecenie"])) lines.push(route(ctx, "work_mode.event.order_line", { order: String(work["zlecenie"]) }));
  }
  if (reading(state)) lines.push("", messageReading(ctx));
  const result: PyDict = { hookSpecificOutput: { hookEventName: eventName(event), additionalContext: lines.join("\n") } };
  if (textOf(event["source"]) === "resume" && active(state).length > 0) result["systemMessage"] = deps.official("work_mode.notice.session_snapshot", "SESSION", snapshot);
  emit(ctx, result);
  return 0;
}

/** Tryb `reguly`: zdarzenia bez stałych zasad (PostToolUse, SubagentStop) dają wynik tylko z reguł własnych. */
function handleRules(): number {
  return 0;
}

/** Warunki `mode:<blokada>` reguł: true oznacza włączoną blokadę, a `mode:praca` pracę ciągłą. */
function modesForRules(ctx: SessionContext, event: PyDict): Record<string, boolean> | null {
  try {
    const requesting = ctx.stop.sessionStateRequesting();
    const [store, session] = requesting ?? [ctx.deps.openStore(), safeSession(event["session_id"])];
    const full = store.load(session);
    const state = pyTruthy(event["agent_id"]) || ctx.stop.isSubagent() ? agentState(full) : full;
    const locks = pyTruthy(state["blokady"]) ? dictStrict(state["blokady"]) : {};
    const modes: Record<string, boolean> = Object.fromEntries(Object.entries(locks).map(([name, value]) => [name, pyTruthy(value)]));
    const work = state["praca"];
    modes["praca"] = pyTruthy(work) && typeof work === "object" && !Array.isArray(work) ? pyTruthy((work as PyDict)["wlaczona"]) : pyTruthy(work);
    return modes;
  } catch {
    return null;
  }
}

/** Wyjście hooka po regułach edytora; usterka modułu reguł zostawia wyjście stałych zasad bez zmian. */
function rulesAfterHook(ctx: SessionContext, event: PyDict, output: string): string {
  try {
    const { rules } = ctx;
    let needed = false;
    try {
      const bytes = readFileSync(rules.rulesFile());
      const text = Array.from(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).slice(0, rules.maxSizeBytes() + 1).join("");
      needed = text.includes('"mode:');
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === undefined) throw failure;
      needed = false;
    }
    const modes = needed ? modesForRules(ctx, event) : null;
    return rules.afterHook(event, output, { unlocked: () => rules.unlockedPassword(event), modes });
  } catch (failure) {
    const error = failure as Error;
    ctx.deps.diagnostics("reguly hookow: wyjatek\n" + (error.stack ?? error.message));
    return output;
  }
}

export { MODES_WITH_RULES, handleSessions, handleRules, rulesAfterHook };
export type { RulesHookPort, SessionContext };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
