// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/supervisor-default.
//
// Odpowiedzialność: moduł steruje domyślnym nadzorem uruchamianym razem z pracą ciągłą, gdy cykl
// nadzoru określa zmienna konfiguracyjna albo konfiguracja konta, oraz obsługuje eskalację: gdy
// nadzorca zgłosi zignorowane uwagi, praca zostaje wyłączona, a sprawa do rozstrzygnięcia zostaje
// zapisana w stanie sesji.
//
// Zależności: typy EnvSource, HookMessages i Clock oraz moduły work-mode account-variables, notice,
// python-digits, python-io, python-string-ops, python-value i state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { EnvSource } from "../../../config/index.ts";
import type { HookMessages } from "../messages.ts";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonStrip } from "../python-format.ts";
import { minutesSupervisor } from "./account-variables.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { pythonFloatOrNull } from "./python-digits.ts";
import { isOsError } from "./python-io.ts";
import { dictOrEmpty, dictStrict, pyStrOf, subscript } from "./python-string-ops.ts";
import { formatG, isPyDict, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { teraz, timeIso } from "./state.ts";
import type { Clock } from "../../../shared/clock.ts";

/** Nazwa zmiennej konfiguracyjnej określającej cykl domyślnego nadzoru. */
const VARIABLE = "DANACO_NADZOR_DOMYSLNIE";
/** Identyfikator sprawy eskalacji nadzorcy. */
const ID_ISSUES = "e1";
/** Górna granica cyklu nadzoru wyrażona w minutach. */
const MINUTES_LIMIT = 1440;
/** Po ręcznym wyłączeniu nadzorcy start domyślny jest wstrzymany przez tyle sekund. */
const WINDOW_MANUAL_DISABLING_S = 600;
const ISSUE_PREFIX = `^[${PYTHON_SPACE_CLASS}]*${ID_ISSUES}(?![${PYTHON_WORD_CLASS}])`;

/**
 * Skrzynka nadzorcy z modułu `supervisor`: odczyt oraz zmiana zapisywana po wyjściu z funkcji.
 */
interface SupervisorMailbox {
  load(store: unknown, session: string): PyDict;
  change<T>(store: unknown, session: string, mutate: (data: PyDict) => T): T;
}

/** Zależności domyślnego nadzoru: komunikaty, powiadomienia, środowisko, zegar oraz skrzynka nadzorcy. */
interface SupervisorDefaultDeps {
  readonly messages: HookMessages;
  readonly notice: NoticeDeps;
  readonly env: EnvSource;
  readonly clock: Clock;
  readonly mailbox: SupervisorMailbox;
}

/**
 * Cykl w minutach jako tekst; zmienna ma pierwszeństwo przed plikiem konta, a wartość spoza
 * zakresu jest ignorowana.
 */
function minutesDefault(env: EnvSource): string | null {
  const raw = pythonStrip(env[VARIABLE] || "").replaceAll(",", ".");
  const value = pythonFloatOrNull(raw);
  if (value === null) return minutesSupervisor(env);
  return value > 0 && value <= MINUTES_LIMIT ? formatG(value) : minutesSupervisor(env);
}

/**
 * Argument `[<minuty>]` dla włączenia nadzoru albo null, gdy nadzór domyślny nie powinien ruszyć.
 */
function shouldEnable(state: PyDict, deps: Pick<SupervisorDefaultDeps, "env" | "clock">, now?: number): string | null {
  const minutes = minutesDefault(deps.env);
  if (minutes === null || pyTruthy(dictOrEmpty(state["nadzor"])["wlaczony"])) return null;
  const supervision = dictOrEmpty(state["nadzor"]);
  const moment = now ?? deps.clock.now() / 1000;
  const disabled = pyTruthy(supervision["wylaczony"]) ? timeIso(supervision["wylaczony"]) : null;
  if (disabled && moment - disabled < WINDOW_MANUAL_DISABLING_S) return null;
  return `[${minutes}]`;
}

/**
 * Wyznacza oczekującą sprawę eskalacji nadzorcy zapisaną w stanie sesji.
 *
 * @param state Stan sesji.
 * @returns Słownik sprawy eskalacji o statusie oczekującym albo wartość null, gdy takiej sprawy brak.
 */
function issue(state: PyDict): PyDict | null {
  const found = state["supervisor_escalation"];
  return isPyDict(found) && found["status"] === "pending" ? found : null;
}

/**
 * Przejmuje znacznik eskalacji ze skrzynki nadzorcy: wyłącza pracę i zapisuje sprawę e1; zmienia
 * `state`.
 */
function takeOver(store: unknown, session: string, state: PyDict, deps: SupervisorDefaultDeps): string {
  try {
    const preliminary = deps.mailbox.load(store, session);
    if (dictOrEmpty(preliminary["eskalacja"])["status"] !== "nowa") return "";
  } catch (failure) {
    if (isOsError(failure)) return "";
    throw failure;
  }
  let escalation: PyDict = {};
  const taken = deps.mailbox.change(store, session, (data) => {
    escalation = dictOrEmpty(data["eskalacja"]);
    if (escalation["status"] !== "nowa") return false;
    escalation["status"] = "przyjeta";
    return true;
  });
  if (!taken) return "";
  const work = dictStrict(subscript(state, "praca"));
  const note = Object.hasOwn(escalation, "zauwazyl") ? pyStrOf(escalation["zauwazyl"]) : "";
  const count = Object.hasOwn(escalation, "ile") ? pyStrOf(escalation["ile"]) : "?";
  state["supervisor_escalation"] = {
    id: ID_ISSUES,
    kind: "supervisor-escalation",
    status: "pending",
    created_at: teraz(deps.clock),
    summary: deps.messages.text("work_mode.escalation.summary", { note, count }),
    zlecenie: pyTruthy(work["zlecenie"]) ? (work["zlecenie"] as PyValue) : "",
    bylo_wlaczone: pyTruthy(work["wlaczona"]),
  };
  Object.assign(work, { wlaczona: false, oddania: 0 });
  return deps.messages.text("work_mode.escalation.required", { note, count, id: ID_ISSUES });
}

/**
 * Rozstrzyga, czy argument polecenia odnosi się do oczekującej sprawy eskalacji nadzorcy.
 *
 * @param state Stan sesji.
 * @param argument Argument polecenia albo wartość pusta.
 * @returns Wartość prawda, gdy istnieje oczekująca sprawa eskalacji, a argument wskazuje jej identyfikator.
 */
function isIssue(state: PyDict, argument: string | null): boolean {
  return issue(state) !== null && new RegExp(ISSUE_PREFIX, "iu").test(argument || "");
}

/** Zwraca komunikat dla Danaco Official i tekst dla modelu. */
function resolve(state: PyDict, accept: boolean, argument: string | null, deps: SupervisorDefaultDeps): [string, string] {
  const found = dictStrict(subscript(state, "supervisor_escalation"));
  Object.assign(found, { status: accept ? "accepted" : "rejected", resolved_at: teraz(deps.clock) });
  if (accept) {
    if (pyTruthy(found["bylo_wlaczone"])) {
      const work = dictStrict(subscript(state, "praca"));
      const started = pyTruthy(work["od"]) ? work["od"] : teraz(deps.clock);
      const order = pyTruthy(found["zlecenie"]) ? found["zlecenie"] : pyTruthy(work["zlecenie"]) ? work["zlecenie"] : "";
      Object.assign(work, { wlaczona: true, oddania: 0, od: started as PyValue, zlecenie: order as PyValue });
    }
    return [deps.messages.text("work_mode.escalation.accepted", { id: ID_ISSUES }), routeNotice(deps.notice, "work_mode.escalation.accepted_model")];
  }
  const remark = pythonStrip((argument || "").replace(new RegExp(ISSUE_PREFIX, "iu"), ""));
  found["note"] = remark;
  const note = remark ? deps.messages.text("work_mode.escalation.rejected_note", { note: remark }) : "";
  return [deps.messages.text("work_mode.escalation.rejected", { id: ID_ISSUES }), routeNotice(deps.notice, "work_mode.escalation.rejected_model", { note })];
}

export { VARIABLE, ID_ISSUES, WINDOW_MANUAL_DISABLING_S, minutesDefault, shouldEnable, issue, takeOver, isIssue, resolve };
export type { SupervisorMailbox, SupervisorDefaultDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
