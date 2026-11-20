// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/supervisor-mailbox.
//
// Odpowiedzialność: moduł utrzymuje skrzynkę nadzorcy w postaci pliku w katalogu stanu poza zasięgiem
// modelu oraz prowadzi raport nadzoru przeznaczony dla Danaco Official. Udostępnia atomowy odczyt i
// zapis skrzynki pod wyłączną blokadą oraz dopisywanie wpisów do raportu.
//
// Zależności: biblioteki standardowe node:crypto i node:fs, moduły python-path, gate/python i
// python-format oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, renameSync, writeFileSync } from "node:fs";
import { joinPath } from "../python-path.ts";
import { pyStr } from "../gate/python.ts";
import { pythonRightStrip, pythonSplit } from "../python-format.ts";
import { headCodePoints } from "./python-io.ts";
import { directoriesSessionAboutId } from "./evidence.ts";
import { decodeText, makeDirectories, readPythonFile } from "./python-process.ts";
import { isOsErrorKind, isValueErrorKind } from "./python-errors.ts";
import { PythonFloat, isPyDict, parsePythonJson, pyFloat, pyNumber, pythonDumps, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { msg } from "./supervisor-config.ts";
import type { SupervisorDeps } from "./supervisor-config.ts";

/**
 * Katalog stanu, w którym leży podkatalog skrzynek; podkatalog jest tworzony przy każdym
 * odwołaniu, z prawami 0700.
 */
interface MailboxStore {
  readonly katalog: string;
}

/** Nazwa autora wpisów raportu nadzoru. */
const NAME = "Danaco Official Agent";
/** Nazwa pliku raportu nadzoru. */
const REPORT_FILE = "nadzor-raport.md";

/**
 * Składa pustą skrzynkę nadzorcy z wartościami domyślnymi wszystkich pól.
 *
 * @returns Słownik pustej skrzynki nadzorcy.
 */
function emptyMailbox(): PyDict {
  return {
    wersja: 1, transkrypt: "", cwd: "", offsety: {}, cykl: 0, ostatni_cykl: new PythonFloat(0), epoka: 0, zdarzenia: [], uwagi: [], blokady: [],
    pytania: [], wpisy: [], wskazowki: [], ocena: "", bledy: 0, ostatnia_zmiana: new PythonFloat(0), od: new PythonFloat(0), pierwszy: true, wyciszone: [], przeglady: {},
  };
}

/**
 * Wyznacza i tworzy podkatalog skrzynek nadzorcy w katalogu stanu.
 *
 * @param store Magazyn skrzynki dostarczający katalog stanu.
 * @returns Ścieżka podkatalogu skrzynek nadzorcy.
 */
function mailboxDirectory(store: MailboxStore): string {
  const path = joinPath(store.katalog, "nadzor");
  makeDirectories(path, 0o700);
  return path;
}

/**
 * Wykonuje czynność pod wyłączną blokadą pliku `<sesja>.lock`; blokada trzyma się także między
 * procesami.
 */
function withLock<T>(deps: SupervisorDeps, store: MailboxStore, session: string, action: () => T): T {
  return deps.lock.exclusive(joinPath(mailboxDirectory(store), `${session}.lock`), action);
}

/**
 * Skrzynka sesji; brak pliku albo niepoprawny JSON daje skrzynkę pustą, a wartości z pliku
 * nadpisują domyślne.
 */
function load(store: MailboxStore, session: string): PyDict {
  const result = emptyMailbox();
  try {
    const data = parsePythonJson(decodeText(readPythonFile(joinPath(mailboxDirectory(store), `${session}.json`))));
    if (isPyDict(data)) for (const [key, value] of Object.entries(data)) setKey(result, key, value);
  } catch (failure) {
    if (!isOsErrorKind(failure) && !isValueErrorKind(failure)) throw failure;
  }
  return result;
}

/**
 * Zapis przez plik tymczasowy i podmianę, z prawami 0600, tak aby czytelnik nie widział połowy
 * pliku.
 */
function save(deps: SupervisorDeps, store: MailboxStore, session: string, data: PyDict): void {
  const path = joinPath(mailboxDirectory(store), `${session}.json`);
  const temporary = `${path}.${Buffer.from(deps.randomBytes(6)).toString("hex")}.nowy`;
  writeFileSync(temporary, pythonDumps(data, false, false), "utf-8");
  chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}

/**
 * Zmiana skrzynki pod blokadą; zapis następuje po zakończeniu funkcji bez wyjątku, także gdy
 * funkcja zwraca wartość.
 */
function change<T>(deps: SupervisorDeps, store: MailboxStore, session: string, mutate: (data: PyDict) => T): T {
  return withLock(deps, store, session, () => {
    const data = load(store, session);
    const result = mutate(data);
    save(deps, store, session, data);
    return result;
  });
}

/**
 * Składa znacznik czasu w formacie zgodnym z normą ISO wraz z przesunięciem strefy czasowej.
 *
 * @param deps Zależności nadzorcy dostarczające zegar.
 * @returns Znacznik czasu w formacie zgodnym z normą ISO.
 */
function nowIso(deps: SupervisorDeps): string {
  const date = new Date(Math.floor(deps.clock.now() / 1000) * 1000);
  const pad = (value: number): string => String(value).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const zone = `${offset >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${zone}`;
}

/** Godzina lokalna `GG:MM`; brak wartości albo zero oznacza bieżący czas. */
function hourText(deps: SupervisorDeps, moment?: PyValue | null): string {
  const seconds = moment !== undefined && moment !== null && pyNumber(moment) ? pyNumber(moment) : deps.clock.now() / 1000;
  const date = new Date(seconds * 1000);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** Tekst zwinięty do jednej linii i skrócony do `limit` znaków wraz z wielokropkiem. */
function shorten(value: unknown, limit: number): string {
  const text = pythonSplit(pyStr(value)).join(" ");
  return Array.from(text).length <= limit ? text : headCodePoints(text, Math.max(0, limit - 1)) + "…";
}

/**
 * Wyznacza krótki skrót tekstu na potrzeby porównywania sygnatur.
 *
 * @param text Tekst wejściowy.
 * @returns Krótki skrót tekstu w zapisie szesnastkowym.
 */
function digest(text: string): string {
  return createHash("sha1").update(text, "utf-8").digest("hex").slice(0, 8);
}

/** Plik raportu nadzoru: w katalogu sesji, a bez niego w katalogu skrzynki. */
function reportFile(deps: SupervisorDeps, sessionId: string, store: MailboxStore): string {
  const matching = directoriesSessionAboutId(deps.evidence, headCodePoints(sessionId, 8));
  return joinPath(matching.length > 0 ? (matching[0] as string) : mailboxDirectory(store), REPORT_FILE);
}

/**
 * Dopisuje wiersz do raportu; błąd zapisu jest pomijany, bo raport nie może zatrzymać nadzoru.
 */
function appendReport(deps: SupervisorDeps, sessionId: string, store: MailboxStore, line: string): void {
  const path = reportFile(deps, sessionId, store);
  const isNew = !existsSync(path);
  try {
    if (isNew) appendFileSync(path, msg(deps, "work_mode.supervisor.report_header", { name: NAME, session: headCodePoints(sessionId, 8) }), "utf-8");
    appendFileSync(path, pythonRightStrip(line) + "\n", "utf-8");
  } catch (failure) {
    if (!isOsErrorKind(failure)) throw failure;
  }
}

/** Jeden wiersz dla Danaco Official: do okna przy najbliższym hooku i do pliku raportu. */
function entryDanacoOfficial(deps: SupervisorDeps, data: PyDict, sessionId: string, store: MailboxStore, text: string): void {
  const line = `${hourText(deps)} — ${text}`;
  const entries = data["wpisy"] as PyValue[];
  entries.push({ czas: pyFloat(deps.clock.now() / 1000), tekst: line, pokazany: false });
  setKey(data, "wpisy", entries.slice(-60));
  appendReport(deps, sessionId, store, `- ${line}`);
}

/** Ostatnie `count` elementów jak `lista[-count:]` w Pythonie (zero daje całą listę). */
function lastItems<T>(items: readonly T[], count: number): T[] {
  if (count > 0) return items.slice(Math.max(0, items.length - count));
  if (count === 0) return [...items];
  return items.slice(-count);
}

export { NAME, REPORT_FILE, emptyMailbox, mailboxDirectory, withLock, load, save, change, nowIso, hourText, shorten, digest, reportFile, appendReport, entryDanacoOfficial, lastItems };
export type { MailboxStore };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
