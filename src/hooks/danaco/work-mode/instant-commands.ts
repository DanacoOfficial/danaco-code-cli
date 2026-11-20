// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/instant-commands.
//
// Odpowiedzialność: moduł obsługuje polecenia Danaco Official stosowane bezpośrednio przez przekazanie
// sesji, bez tury modelu. Rozpoznaje polecenia w treści, składa wynik w kolejności pól protokołu
// przekazania oraz zarządza kontekstami poleceń oczekującymi w stanie sesji.
//
// Zależności: biblioteka standardowa node:fs, moduł python-format, moduły work-mode commands,
// notice, python-io, python-string-ops, python-value i state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { existsSync } from "node:fs";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS, pythonStrip } from "../python-format.ts";
import type { CommandCatalog } from "./commands.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { isOsError } from "./python-io.ts";
import { dictOrEmpty, dictStrict, pyStrOf, subscript } from "./python-string-ops.ts";
import { pyTruthy } from "./python-value.ts";
import type { PyDict } from "./python-value.ts";
import { safeSession } from "./state.ts";

const MAX_NOTICES = 20;
const CLASS_UNSUPPORTED = "nieobslugiwane";
const CLASS_STOP = "stop";
const NOTICE_KEY = "natychmiastowe";
const NOTICE_LIMIT = 8000;
const SESSION_ID = /^[0-9A-Za-z_.-]{1,120}$/;
const STOP_LINE = new RegExp(`(?:^|(?<=\\n))[${PYTHON_SPACE_CLASS}]*(?:[${PYTHON_WORD_CLASS}.\\-]+:)?/STOP(?![${PYTHON_WORD_CLASS}])`, "iu");
// Wiersz zaczynający się ukośnikiem albo znacznikiem polecenia hook uznałby za nowe polecenie.
const COMMAND_LINE = new RegExp(`(?:^|(?<=\\n))([${PYTHON_SPACE_CLASS}]*)(/|<command-)`, "gu");

/** Magazyn stanu używany przez moduł (podzbiór `Store`). */
interface InstantStore {
  load(session: string): PyDict;
  lock<T>(action: () => T): T;
  save(state: PyDict, entry?: PyDict | null): void;
  file(session: string): string;
}

/**
 * Obsługa hooka UserPromptSubmit z modułu `event_handler`; obiekty wyjściowe wracają jako lista.
 */
interface InstantHandler {
  handleCommands(event: PyDict, options: { skipDeferred: boolean }): PyDict[];
  readonly withoutAnswers: string;
  readonly withoutAnswersInDuring: string;
}

/** Zależności modułu: powiadomienia, katalog poleceń, magazyn stanu oraz obsługa poleceń. */
interface InstantDeps {
  readonly notice: NoticeDeps;
  readonly catalog: CommandCatalog;
  readonly store: InstantStore;
  readonly handler: InstantHandler;
}

/** Wynik zastosowania polecenia, w kolejności pól protokołu relay. */
interface InstantResult {
  obsluzone: boolean;
  klasa: string;
  polecenia: string[];
  danaco_official: string;
  wstrzyknij: string;
  powod: string;
}

/** Tekst bez wierszy, które hook rozpoznałby jako polecenie Danaco Official. */
function neutralize(text: string | null | undefined): string {
  return (text || "").replace(COMMAND_LINE, (_match, indent: string, start: string) => `${indent}» ${start}`);
}

/**
 * Dopisuje kontekst polecenia do listy kontekstów oczekujących w stanie sesji, zachowując limit
 * liczby oraz długości wpisów.
 *
 * @param store Magazyn stanu sesji.
 * @param session Identyfikator sesji.
 * @param text Treść kontekstu do dopisania.
 * @returns Brak wartości; dopisanie kontekstu jest efektem ubocznym na stanie sesji.
 */
function addNotice(store: InstantStore, session: string, text: string): void {
  if (!text) return;
  store.lock(() => {
    const state = store.load(session);
    const praca = dictStrict(subscript(state, "praca"));
    const waiting = pyTruthy(praca[NOTICE_KEY]) ? [...(praca[NOTICE_KEY] as string[])] : [];
    praca[NOTICE_KEY] = [...waiting, Array.from(text).slice(0, NOTICE_LIMIT).join("")].slice(-MAX_NOTICES);
    store.save(state, null);
  });
}

/**
 * Odbiera i usuwa ze stanu konteksty poleceń zastosowane przez relay; pusty napis, gdy nic nie
 * czeka.
 */
function takeNotices(store: InstantStore, session: string): string {
  if (!pyTruthy(dictStrict(subscript(store.load(session), "praca"))[NOTICE_KEY])) return "";
  return store.lock(() => {
    const state = store.load(session);
    const praca = dictStrict(subscript(state, "praca"));
    const waiting = pyTruthy(praca[NOTICE_KEY]) ? [...(praca[NOTICE_KEY] as string[])] : [];
    if (waiting.length === 0) return "";
    praca[NOTICE_KEY] = [];
    store.save(state, null);
    return waiting.join("\n\n");
  });
}

/** Kontekst z kolejki poleceń uzupełniony o konteksty z relay; błąd odczytu nie psuje hooka. */
function withNotices(store: InstantStore, session: string, pair: readonly [string, string]): [string, string] {
  const [context, message] = pair;
  let waiting = "";
  try {
    waiting = takeNotices(store, session);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
  return [[waiting, context].filter(Boolean).join("\n\n"), message];
}

/**
 * Stosuje polecenie rozpoznane w treści, składając wynik zawierający klasę polecenia, komunikat dla
 * Danaco Official oraz tekst do dołączenia do kontekstu modelu.
 *
 * @param session Identyfikator sesji albo wartość pusta.
 * @param text Treść polecenia albo wartość pusta.
 * @param options Opcje polecenia: katalog roboczy, ścieżka transkryptu, znacznik bezczynności oraz
 *   identyfikator wywołania.
 * @param deps Zależności modułu.
 * @returns Wynik zastosowania polecenia w postaci struktury protokołu przekazania.
 */
function applyCommand(
  session: string | null,
  text: string | null,
  options: { cwd?: string; transcript?: string; idle?: boolean; uuid?: string },
  deps: InstantDeps,
): InstantResult {
  const route = (key: string, params: Record<string, string> = {}): string => routeNotice(deps.notice, key, params);
  const result: InstantResult = { obsluzone: false, klasa: CLASS_UNSUPPORTED, polecenia: [], danaco_official: "", wstrzyknij: "", powod: "" };
  if (STOP_LINE.test(text || "")) {
    result.klasa = CLASS_STOP;
    result.powod = "stop";
    return result;
  }
  const { pairs, rest } = deps.catalog.recognize(text || "");
  if (pairs.length === 0) {
    result.powod = route("work_mode.instant.no_command");
    return result;
  }
  if (!SESSION_ID.test(session || "") || (session as string).replace(/^\.+|\.+$/g, "") !== session) {
    result.powod = route("work_mode.instant.no_session_id");
    return result;
  }
  const safe = safeSession(session);
  if (!existsSync(deps.store.file(safe))) {
    result.powod = route("work_mode.instant.no_state");
    return result;
  }
  const worked = pyTruthy(subscript(subscript(deps.store.load(safe), "praca"), "wlaczona"));
  const event: PyDict = {
    hook_event_name: "UserPromptSubmit", session_id: session, prompt: text, cwd: options.cwd ?? "", transcript_path: options.transcript ?? "",
    danaco_relay: true, danaco_uuid: options.uuid ?? "",
  };
  const forOfficial: string[] = [];
  const forModel: string[] = [];
  for (const output of deps.handler.handleCommands(event, { skipDeferred: true })) {
    for (const field of ["systemMessage", "reason"]) if (pyTruthy(output[field])) forOfficial.push(pyStrOf(output[field]));
    const specific = output["hookSpecificOutput"];
    const context = dictOrEmpty(specific)["additionalContext"];
    if (pyTruthy(context)) forModel.push(pyStrOf(context));
  }
  const group = deps.catalog.classMessages(pairs, rest);
  const labels = pairs.map(([name]) => deps.catalog.label(name)).join(", ");
  let modelText = pythonStrip(forModel.join("\n\n"));
  const startedWork = !worked && pyTruthy(subscript(subscript(deps.store.load(safe), "praca"), "wlaczona"));
  if (group === "wykonawcze" || (group === "natychmiastowe" && options.idle && startedWork)) {
    const parts = [route("work_mode.instant.inject_prefix", { labels }), neutralize(modelText)];
    if (pythonStrip(rest) !== "") parts.push("", route("work_mode.instant.message_header"), neutralize(pythonStrip(rest)));
    result.wstrzyknij = pythonStrip(parts.join("\n"));
  } else if (group === "natychmiastowe" && modelText) {
    modelText = modelText.replaceAll(deps.handler.withoutAnswers, () => deps.handler.withoutAnswersInDuring);
    addNotice(deps.store, safe, modelText.replace(route("work_mode.instant.modes_changed"), () => route("work_mode.instant.modes_changed_during")));
  }
  result.obsluzone = true;
  result.klasa = group;
  result.polecenia = pairs.map(([name]) => name);
  result.danaco_official = pythonStrip(forOfficial.join("\n")) || route("work_mode.instant.accepted", { labels });
  return result;
}

/**
 * Obsługuje wywołanie polecenia z wiersza poleceń, odczytując argumenty opcjonalne i stosując
 * polecenie; wynik zwracany jest zawsze jako pojedyncza struktura.
 *
 * @param argv Argumenty wywołania, w których pierwszy element jest identyfikatorem sesji.
 * @param input Treść polecenia przekazana na wejściu.
 * @param deps Zależności modułu.
 * @returns Wynik zastosowania polecenia albo struktura opisu błędu.
 */
function cli(argv: readonly string[], input: string, deps: InstantDeps): InstantResult | PyDict {
  let cwd = "";
  let transcript = "";
  let idle = false;
  let uuid = "";
  let index = 1;
  while (index < argv.length) {
    const flag = argv[index] as string;
    if ((flag === "--cwd" || flag === "--transkrypt" || flag === "--uuid") && index + 1 < argv.length) {
      const value = argv[index + 1] as string;
      if (flag === "--cwd") cwd = value;
      else if (flag === "--uuid") uuid = value;
      else transcript = value;
      index += 2;
      continue;
    }
    idle = idle || flag === "--bezczynny";
    index += 1;
  }
  try {
    return applyCommand(argv[0] ?? "", input, { cwd, transcript, idle, uuid }, deps);
  } catch (failure) {
    return {
      obsluzone: false, klasa: CLASS_UNSUPPORTED,
      powod: routeNotice(deps.notice, "work_mode.instant.error", { error: failure instanceof Error ? failure.name : "Error" }),
    };
  }
}

export { MAX_NOTICES, CLASS_UNSUPPORTED, CLASS_STOP, NOTICE_KEY, neutralize, addNotice, takeNotices, withNotices, applyCommand, cli };
export type { InstantStore, InstantHandler, InstantDeps, InstantResult };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
