// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/goal.
//
// Odpowiedzialność: moduł obsługuje cel sesji przechowywany w pliku celu w katalogu sesji o
// ograniczonym rozmiarze. Realizuje polecenie zapisu, pokazania oraz usunięcia celu, atomowy zapis
// pliku oraz składanie tekstu celu dołączanego do kontekstu po zagęszczeniu i wznowieniu sesji.
//
// Zależności: biblioteki standardowe node:fs i node:path, moduł config (grupy zmiennych), typ Clock,
// moduły python-format i python-regex oraz moduły work-mode python-io i notice.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import { pythonStrip } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { decodeIgnoreTail, headCodePoints, isOsError, osErrorName, readChars } from "./python-io.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";

/** Grupa SESSION: pominięcie tekstu celu przy starcie sesji. */
const SESSION = defineGroup("SESSION", { SKIP: { kind: "optional" } });

/** Nazwa pliku celu. */
const FILE_NAME = "cel.md";

/** Największy rozmiar celu w bajtach. */
const BYTE_LIMIT = 4096;

/** Polecenia pokazania celu. */
const SHOW: readonly string[] = ["pokaż", "pokaz", "show"];

/** Polecenia usunięcia celu. */
const REMOVE: readonly string[] = ["usuń", "usun", "delete", "remove"];

/** Źródła `SessionStart`, przy których cel wraca do kontekstu. */
const START_CONTEXT_SOURCES: readonly string[] = ["compact", "resume"];

/** Warunek zakończenia w treści celu. */
const CONDITION = pythonRegex("warunek(?: zakończenia| zakonczenia)?\\s*[:\\-—]\\s*(.+)$", { ignoreCase: true, dotAll: true });

/** Zależności celu: komunikaty, katalog sesji, zegar, środowisko i proces. */
interface GoalDeps {
  readonly notice: NoticeDeps;
  readonly sessionDir: (sessionId: string) => string;
  readonly clock: Clock;
  readonly env: EnvSource;
  readonly pid: number;
}

/** Liczba dwucyfrowa. */
function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Ścieżka pliku celu; pusty napis bez katalogu sesji. */
function goalPath(deps: GoalDeps, sessionId: string | null | undefined): string {
  const directory = deps.sessionDir(String(sessionId || ""));
  return directory ? join(directory, FILE_NAME) : "";
}

/** Treść celu (do 4096 znaków); pusty napis przy braku pliku. */
function readGoal(deps: GoalDeps, sessionId: string | null | undefined): string {
  const file = goalPath(deps, sessionId);
  if (!file) return "";
  try {
    return headCodePoints(readChars(file, BYTE_LIMIT + 1), BYTE_LIMIT);
  } catch (failure) {
    if (isOsError(failure)) return "";
    throw failure;
  }
}

/** Zapis atomowy pliku. */
function writeGoal(deps: GoalDeps, file: string, text: string): void {
  const temporary = `${file}.${deps.pid}.nowy`;
  try {
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, file);
  } finally {
    try {
      unlinkSync(temporary);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
    }
  }
}

/** Treść `cel.md`: cel, warunek zakończenia, data i źródło. */
function contentFile(deps: GoalDeps, goal: string, source = "praca-cel"): string {
  const messages = deps.notice.messages;
  let target = pythonStrip(goal);
  const found = CONDITION.exec(target);
  const condition = found ? pythonStrip(found[1] as string) : messages.text("work_mode.goal.default_condition");
  if (found) target = pythonStrip(target.slice(0, found.index)) || target;
  const time = new Date(Math.floor(deps.clock.now() / 1000) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const text = messages.text("work_mode.goal.file", { goal: target, condition, time, source });
  const encoded = Buffer.from(text, "utf8");
  return encoded.length > BYTE_LIMIT ? decodeIgnoreTail(encoded.subarray(0, BYTE_LIMIT - 4)) + "…\n" : text;
}

/**
 * Zapisuje treść celu sesji do pliku celu w katalogu sesji.
 *
 * @param deps Zależności celu.
 * @param sessionId Identyfikator sesji.
 * @param goal Treść celu.
 * @param source Oznaczenie źródła ustawienia celu.
 * @returns Para złożona ze znacznika powodzenia oraz komunikatu do prezentacji.
 * @throws Błąd inny niż błąd systemu operacyjnego związany z zapisem pliku.
 */
function assignGoal(deps: GoalDeps, sessionId: string, goal: string, source = "praca-cel"): [boolean, string] {
  const messages = deps.notice.messages;
  const file = goalPath(deps, sessionId);
  if (!file) return [false, messages.text("work_mode.goal.no_session_dir")];
  const text = contentFile(deps, goal, source);
  try {
    writeGoal(deps, file, text);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
    return [false, messages.text("work_mode.goal.write_failed", { error: osErrorName(failure) })];
  }
  return [true, messages.text("work_mode.goal.saved", { length: Array.from(text).length })];
}

/** Zlecenie `danaco-work-on` bez istniejącego `cel.md` zostaje celem. */
function setGoalWithWork(deps: GoalDeps, sessionId: string, order: string): boolean {
  if (!pythonStrip(order) || readGoal(deps, sessionId)) return false;
  return assignGoal(deps, sessionId, order, "praca-on")[0];
}

/** `/work-goal <cel> | pokaż | usuń`: (zmieniono, komunikat, zdanie dla modelu). */
function goalCommand(deps: GoalDeps, sessionId: string, argument: string | null | undefined): [boolean, string, string] {
  const messages = deps.notice.messages;
  const arg = pythonStrip(argument || "");
  if (!arg || SHOW.includes(arg.toLowerCase())) {
    const content = readGoal(deps, sessionId);
    return [false, content ? messages.text("work_mode.goal.show", { text: pythonStrip(content) }) : messages.text("work_mode.goal.not_set"), ""];
  }
  if (REMOVE.includes(arg.toLowerCase())) {
    const file = goalPath(deps, sessionId);
    if (!file || !existsSync(file)) return [false, messages.text("work_mode.goal.nothing_to_remove"), ""];
    const now = new Date(Math.floor(deps.clock.now() / 1000) * 1000);
    const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
    const archive = join(dirname(file), "work", `cel-zdjety-${date}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.md`);
    try {
      mkdirSync(dirname(archive), { recursive: true });
      renameSync(file, archive);
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      return [false, messages.text("work_mode.goal.remove_failed", { error: osErrorName(failure) }), ""];
    }
    return [true, messages.text("work_mode.goal.removed", { file: basename(archive) }), routeNotice(deps.notice, "work_mode.goal.removed_model")];
  }
  const [ok, message] = assignGoal(deps, sessionId, arg);
  return [ok, message, ok ? messages.text("work_mode.goal.model", { text: pythonStrip(readGoal(deps, sessionId)) }) : ""];
}

/** Tekst dla modelu przy `SessionStart` (`compact` i `resume`, bez DANACO_SESSION_SKIP=1). */
function goalStartContext(deps: GoalDeps, sessionId: string, source: string): string {
  if (!START_CONTEXT_SOURCES.includes(source) || readGroup(SESSION, deps.env).SKIP === "1") return "";
  const content = pythonStrip(readGoal(deps, sessionId));
  return content ? deps.notice.messages.text("work_mode.goal.start_context", { text: content }) : "";
}

export { SESSION, FILE_NAME, BYTE_LIMIT, SHOW, REMOVE, START_CONTEXT_SOURCES, goalPath, readGoal, contentFile, assignGoal };
export { setGoalWithWork, goalCommand, goalStartContext };
export type { GoalDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
