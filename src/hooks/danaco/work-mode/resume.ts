// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/resume.
//
// Odpowiedzialność: moduł utrzymuje plik wznowienia w katalogu sesji, przechowujący dane potrzebne
// do wznowienia pracy ciągłej po przerwie. Zapisywane są wyłącznie pola właściwe obsłudze zdarzeń,
// a pola procesu wznawiającego, takie jak liczba prób, status oraz sprawa, pozostają nienaruszone.
//
// Zależności: biblioteki standardowe node:fs i node:path, typy EnvSource, Clock, FileLock i
// HookMessages, moduły python-format i guards/python-os oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { closeSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import { flockFileLock } from "../../../shared/file-lock.ts";
import type { FileLock } from "../../../shared/file-lock.ts";
import type { HookMessages } from "../messages.ts";
import { PYTHON_SPACE_CLASS, PYTHON_WORD_CLASS } from "../python-format.ts";
import { PythonTypeError } from "../guards/python-os.ts";
import { decodeUtf8, isOsError } from "./python-io.ts";
import { dictOrEmpty, dictStrict, isValueError, pyEquals, pythonDirname, subscript } from "./python-string-ops.ts";
import { isPyDict, parsePythonJson, pyTruthy, pythonDumpsIndented } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { teraz } from "./state.ts";

const FILE_NAME = "resume.json";
const ID_ISSUES = "r1";
const TASK_LIMIT = 4000;
const ISSUE_PREFIX = new RegExp(`^[${PYTHON_SPACE_CLASS}]*${ID_ISSUES}(?![${PYTHON_WORD_CLASS}])`, "iu");

/**
 * Zależności modułu; `sessionDir` zwraca katalog sesji albo pusty napis, gdy sesji nie
 * znaleziono.
 */
interface ResumeDeps {
  readonly messages: HookMessages;
  readonly sessionDir: (sessionId: string) => string;
  readonly clock: Clock;
  readonly env: EnvSource;
  readonly pid: number;
  readonly userName: () => string;
  readonly lock?: FileLock;
}

/**
 * Składa ścieżkę pliku wznowienia dla zadanej sesji.
 *
 * @param sessionId Identyfikator sesji.
 * @param deps Zależności dostarczające katalog sesji.
 * @returns Ścieżka pliku wznowienia albo łańcuch pusty, gdy katalogu sesji nie ustalono.
 */
function path(sessionId: string, deps: Pick<ResumeDeps, "sessionDir">): string {
  const directory = deps.sessionDir(sessionId);
  return directory ? join(directory, FILE_NAME) : "";
}

/**
 * Błąd odczytu albo niepoprawna treść pliku dają pusty słownik, bo plik zapisuje też proces
 * zewnętrzny.
 */
function read(sessionId: string, deps: Pick<ResumeDeps, "sessionDir">): PyDict {
  const file = path(sessionId, deps);
  if (!file) return {};
  try {
    const data = parsePythonJson(decodeUtf8(readFileSync(file)));
    return isPyDict(data) ? data : {};
  } catch (failure) {
    if (isOsError(failure) || isValueError(failure)) return {};
    throw failure;
  }
}

/**
 * Wykonuje operację w wyłącznej blokadzie pliku wznowienia.
 *
 * @param file Ścieżka pliku wznowienia.
 * @param deps Zależności dostarczające blokadę pliku.
 * @param action Operacja wykonywana w blokadzie.
 * @returns Wartość zwrócona przez operację.
 */
function withLock<T>(file: string, deps: Pick<ResumeDeps, "lock">, action: () => T): T {
  return (deps.lock ?? flockFileLock).exclusive(join(pythonDirname(file), ".resume.lock"), action);
}

/**
 * Zapis przez plik tymczasowy i zamianę nazwy, żeby proces wznawiający nigdy nie widział pliku w
 * połowie zapisu.
 */
function save(file: string, data: PyDict, deps: Pick<ResumeDeps, "pid">): void {
  const temporary = `${file}.${deps.pid}.nowy`;
  try {
    const descriptor = openSync(temporary, "w", 0o660);
    try {
      writeSync(descriptor, pythonDumpsIndented(data, 1, false) + "\n");
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, file);
  } finally {
    try {
      unlinkSync(temporary);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }
}

/** Pola zapisywane przez hook; model pochodzi ze zmiennej środowiska `DANACO_MODEL`. */
function fieldsHook(state: PyDict, sessionId: string, cwd: string, deps: Pick<ResumeDeps, "env" | "userName">): PyDict {
  const work = dictStrict(subscript(state, "praca"));
  const proof = isPyDict(work["dowod"]) ? work["dowod"] : {};
  const task = pyTruthy(work["zlecenie"]) ? (work["zlecenie"] as string) : "";
  const plan = proof["plan_plik"];
  return {
    version: 1,
    session_id: sessionId,
    place: deps.env["DANACO_PROFILE"] ?? "",
    cwd,
    model: deps.env["DANACO_MODEL"] || "",
    account: deps.env["DANACO_MODEL_ACCOUNT"] ?? "",
    user: deps.userName(),
    task: Array.from(task).slice(0, TASK_LIMIT).join(""),
    plan_file: pyTruthy(plan) ? (plan as PyValue) : "",
    work_on: pyTruthy(work["wlaczona"]),
  };
}

/**
 * Zwraca prawdę tylko wtedy, gdy plik faktycznie zapisano; `enabled` równe null zostawia flagę
 * bez zmian.
 */
function refresh(state: PyDict, sessionId: string, cwd: string, enabled: boolean | null, deps: ResumeDeps): boolean {
  const file = path(sessionId, deps);
  if (!file) return false;
  try {
    return withLock(file, deps, () => {
      const current = read(sessionId, deps);
      const stored = current["cwd"];
      const next: PyDict = { ...current, ...fieldsHook(state, sessionId, cwd || (Object.hasOwn(current, "cwd") ? (stored as string) : ""), deps) };
      if (enabled !== null) {
        next["enabled"] = enabled;
        if (enabled) Object.assign(next, { attempts: 0, status: "czuwa", case: null, reason: "" });
      }
      const withoutTime = (data: PyDict): PyDict => Object.fromEntries(Object.entries(data).filter(([key]) => key !== "updated_at"));
      if (pyEquals(withoutTime(next), withoutTime(current))) return false;
      next["updated_at"] = teraz(deps.clock);
      save(file, next, deps);
      return true;
    });
  } catch (failure) {
    if (isOsError(failure)) return false;
    throw failure;
  }
}

/**
 * Rozstrzyga, czy wznowienie pracy ciągłej jest włączone w stanie sesji.
 *
 * @param state Stan sesji.
 * @returns Wartość prawda, gdy wznowienie jest włączone.
 */
function enabled(state: PyDict): boolean {
  return pyTruthy(dictOrEmpty(state["resume"])["enabled"]);
}

/**
 * Ustawia flagę w stanie sesji także wtedy, gdy zapis pliku się nie uda; wtedy komunikat to
 * zaznacza.
 */
function setResume(state: PyDict, value: boolean): void {
  if (!Object.hasOwn(state, "resume")) state["resume"] = {};
  if (!isPyDict(state["resume"])) throw new PythonTypeError("object does not support item assignment");
  state["resume"]["enabled"] = value;
}

/**
 * Włącza wznowienie pracy ciągłej, aktualizując stan sesji oraz plik wznowienia.
 *
 * @param state Stan sesji modyfikowany w miejscu.
 * @param sessionId Identyfikator sesji.
 * @param cwd Katalog roboczy zapisywany w pliku wznowienia.
 * @param deps Zależności modułu.
 * @returns Komunikat do prezentacji, zależny od powodzenia zapisu pliku.
 */
function enable(state: PyDict, sessionId: string, cwd: string, deps: ResumeDeps): string {
  setResume(state, true);
  refresh(state, sessionId, cwd, true, deps);
  return deps.messages.text(pyTruthy(read(sessionId, deps)["enabled"]) ? "work_mode.resume.enabled" : "work_mode.resume.state_only");
}

/**
 * Wyłącza wznowienie pracy ciągłej, aktualizując stan sesji oraz plik wznowienia.
 *
 * @param state Stan sesji modyfikowany w miejscu.
 * @param sessionId Identyfikator sesji.
 * @param cwd Katalog roboczy zapisywany w pliku wznowienia.
 * @param deps Zależności modułu.
 * @returns Komunikat do prezentacji.
 */
function disable(state: PyDict, sessionId: string, cwd: string, deps: ResumeDeps): string {
  setResume(state, false);
  refresh(state, sessionId, cwd, false, deps);
  return deps.messages.text("work_mode.resume.disabled");
}

/**
 * Wyznacza oczekującą sprawę wznowienia zapisaną przez proces wznawiający ze statusem oczekującym.
 *
 * @param sessionId Identyfikator sesji.
 * @param deps Zależności dostarczające katalog sesji.
 * @returns Słownik sprawy o statusie oczekującym albo wartość null, gdy takiej sprawy brak.
 */
function issue(sessionId: string, deps: Pick<ResumeDeps, "sessionDir">): PyDict | null {
  const found = dictOrEmpty(read(sessionId, deps))["case"];
  return isPyDict(found) && found["status"] === "pending" ? found : null;
}

/**
 * Rozstrzyga, czy argument polecenia odnosi się do oczekującej sprawy wznowienia.
 *
 * @param sessionId Identyfikator sesji.
 * @param argument Argument polecenia albo wartość pusta.
 * @param deps Zależności dostarczające katalog sesji.
 * @returns Wartość prawda, gdy argument wskazuje identyfikator oczekującej sprawy wznowienia.
 */
function isIssue(sessionId: string, argument: string | null, deps: Pick<ResumeDeps, "sessionDir">): boolean {
  return ISSUE_PREFIX.test(argument || "") && issue(sessionId, deps) !== null;
}

/**
 * Rozstrzyga oczekującą sprawę wznowienia, zapisując jej przyjęcie albo odrzucenie w pliku wznowienia.
 *
 * @param sessionId Identyfikator sesji.
 * @param accept Znacznik przyjęcia sprawy.
 * @param deps Zależności modułu.
 * @returns Komunikat do prezentacji informujący o przyjęciu albo odrzuceniu sprawy.
 */
function resolve(sessionId: string, accept: boolean, deps: ResumeDeps): string {
  const file = path(sessionId, deps);
  withLock(file, deps, () => {
    const data = read(sessionId, deps);
    const previous = pyTruthy(data["case"]) ? data["case"] : {};
    if (!isPyDict(previous)) throw new PythonTypeError("object is not a mapping");
    data["case"] = { ...previous, status: accept ? "accepted" : "rejected", resolved_at: teraz(deps.clock) };
    if (accept) Object.assign(data, { attempts: 0, status: "czuwa", enabled: true });
    else data["enabled"] = false;
    save(file, data, deps);
  });
  return deps.messages.text(accept ? "work_mode.resume.accepted" : "work_mode.resume.rejected", { id: ID_ISSUES });
}

export { FILE_NAME, ID_ISSUES, path, read, save, fieldsHook, refresh, enabled, enable, disable, issue, isIssue, resolve };
export type { ResumeDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
