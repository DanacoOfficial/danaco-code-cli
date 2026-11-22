// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-locate (sektor session Danaco Code).
// Odpowiedzialność: moduł wyszukuje zapisane sesje w katalogu sesji na potrzeby wznowienia. Moduł
//   wyznacza najnowszą sesję bieżącego katalogu roboczego do kontynuacji, odnajduje sesję po
//   identyfikatorze oraz po tytule, a także składa wykaz sesji do wyboru. Podsumowanie każdej sesji
//   powstaje z odczytu transkryptu, a dla sesji zapisanej w starszym formacie historii z wpisów
//   migracji wyznaczanych w pamięci, bez zapisu pliku.
// Zależności: funkcje systemu plików i operacje na ścieżkach ze standardowej biblioteki środowiska
//   uruchomieniowego, zmienne konfiguracji Code CLI oraz moduły blokady sesji, migracji, magazynu
//   sesji, odczytu transkryptu i typów sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import type { EngineKeys } from "../engine/keys.ts";
import { lockHolder } from "./lock.ts";
import { LEGACY_FILE, migratedEntries, readLegacyHistory } from "./migrate.ts";
import { sessionsRoot } from "./store.ts";
import { loadEntries, readTranscriptFile, sessionStartOf } from "./transcript-reader.ts";
import type { ParsedTranscript } from "./transcript-reader.ts";
import type { LoadedTranscript } from "./types.ts";

const INTERACTIVE = "interactive";

/** Katalog `$ROOT` i nazwa pliku transkryptu sesji. */
interface SessionPlace {
  root: string;
  transcriptFile: string;
}

/**
 * Składa położenie sesji z konfiguracji Code CLI, wyznaczając katalog główny sesji i nazwę pliku transkryptu.
 *
 * @param keys Konfiguracja Code CLI zawierająca katalog sesji i nazwę pliku transkryptu.
 * @returns Położenie sesji: katalog główny i nazwa pliku transkryptu.
 */
function sessionPlace(keys: EngineKeys): SessionPlace {
  return { root: sessionsRoot(keys), transcriptFile: keys.transcriptFile };
}

/** Podsumowanie zapisanej sesji prezentowane przy wyborze sesji do wznowienia. */
interface SessionSummary {
  sessionId: string;
  dir: string;
  file: string;
  cwd: string | undefined;
  /** Tytuł z wpisu `custom-title` albo początek pierwszej wiadomości Operatora. */
  title: string | undefined;
  customTitle: string | undefined;
  sessionKind: string;
  /** Liczba tur rozpoczętych wiadomością Operatora. */
  prompts: number;
  lastActivity: number;
  modified: number;
}

function sessionFile(dir: string, place: SessionPlace): string | undefined {
  const transcript = join(dir, place.transcriptFile);
  if (existsSync(transcript)) return transcript;
  const legacy = join(dir, LEGACY_FILE);
  return existsSync(legacy) ? legacy : undefined;
}

/**
 * Sprawdza, czy sesja o podanym identyfikatorze ma zapisany plik transkryptu lub plik starszego formatu.
 *
 * @param place Położenie sesji: katalog główny i nazwa pliku transkryptu.
 * @param sessionId Identyfikator sprawdzanej sesji.
 * @returns Wartość logiczna prawda, gdy sesja ma zapisany plik rozmowy.
 */
function sessionExists(place: SessionPlace, sessionId: string): boolean {
  return sessionFile(join(place.root, sessionId), place) !== undefined;
}

function parsedOf(file: string, sessionId: string): ParsedTranscript {
  if (file.endsWith(".jsonl")) return readTranscriptFile(file);
  const history = readLegacyHistory(file);
  return { entries: migratedEntries(history, sessionId, history.cwd ?? ""), skippedLines: 0 };
}

/** Odczyt rozmowy do podsumowania; plik nieczytelny albo z uszkodzonym łańcuchem daje `undefined`. */
function loadedOf(file: string, sessionId: string): { parsed: ParsedTranscript; loaded: LoadedTranscript } | undefined {
  try {
    const parsed = parsedOf(file, sessionId);
    return { parsed, loaded: loadEntries(parsed, file) };
  } catch {
    return undefined;
  }
}

function customTitleOf(parsed: ParsedTranscript): string | undefined {
  let title: string | undefined;
  for (const entry of parsed.entries) if (entry.type === "custom-title") title = entry.customTitle;
  return title;
}

function sessionKindOf(parsed: ParsedTranscript): string {
  const start = sessionStartOf(parsed.entries);
  return (start?.subtype === "session_start" ? start.sessionKind : undefined) ?? INTERACTIVE;
}

/**
 * Składa podsumowanie sesji o podanym identyfikatorze na podstawie odczytu jej transkryptu.
 *
 * @param place Położenie sesji: katalog główny i nazwa pliku transkryptu.
 * @param sessionId Identyfikator sesji, której podsumowanie jest składane.
 * @returns Podsumowanie sesji albo wartość `undefined`, gdy sesji nie ma albo nie da się jej odczytać.
 */
function readSession(place: SessionPlace, sessionId: string): SessionSummary | undefined {
  const dir = join(place.root, sessionId);
  const file = sessionFile(dir, place);
  const read = file === undefined ? undefined : loadedOf(file, sessionId);
  if (file === undefined || read === undefined) return undefined;
  const { parsed, loaded } = read;
  return {
    sessionId,
    dir,
    file,
    cwd: loaded.cwd === "" ? undefined : loaded.cwd,
    title: loaded.title === "" ? undefined : loaded.title,
    customTitle: customTitleOf(parsed),
    sessionKind: sessionKindOf(parsed),
    prompts: loaded.turns.length,
    lastActivity: loaded.lastActivity,
    modified: statSync(file).mtimeMs,
  };
}

/**
 * Odczytuje katalog roboczy sesji zapisany w pliku transkryptu wskazanym ścieżką.
 *
 * @param file Ścieżka pliku transkryptu sesji.
 * @returns Katalog roboczy sesji albo wartość `undefined`, gdy nie jest znany.
 */
function sessionCwd(file: string): string | undefined {
  const cwd = loadedOf(file, "")?.loaded.cwd;
  return cwd === "" ? undefined : cwd;
}

/**
 * Składa podsumowania wszystkich sesji znajdujących się w katalogu głównym.
 *
 * @param place Położenie sesji: katalog główny i nazwa pliku transkryptu.
 * @returns Lista podsumowań sesji; pusta, gdy katalogu głównego nie da się odczytać.
 */
function listSessions(place: SessionPlace): SessionSummary[] {
  let names: string[];
  try {
    names = readdirSync(place.root);
  } catch {
    return [];
  }
  return names.flatMap((name) => readSession(place, name) ?? []);
}

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Porównuje dwie ścieżki katalogów po rozwiązaniu dowiązań symbolicznych.
 *
 * @param left Pierwsza porównywana ścieżka.
 * @param right Druga porównywana ścieżka.
 * @returns Wartość logiczna prawda, gdy obie ścieżki wskazują ten sam katalog.
 */
function sameDirectory(left: string, right: string): boolean {
  return canonical(left) === canonical(right);
}

function byRecency(left: SessionSummary, right: SessionSummary): number {
  return right.lastActivity - left.lastActivity || right.modified - left.modified;
}

/**
 * Składa posortowany od najnowszej wykaz sesji bieżącego katalogu roboczego zawierających co najmniej
 * jedną wiadomość Operatora.
 *
 * @param place Położenie sesji: katalog główny i nazwa pliku transkryptu.
 * @param cwd Katalog roboczy, którego sesje są wyszukiwane.
 * @returns Lista podsumowań sesji uporządkowana od najnowszej aktywności.
 */
function sessionsOfDirectory(place: SessionPlace, cwd: string): SessionSummary[] {
  return listSessions(place)
    .filter((session) => session.prompts > 0 && session.cwd !== undefined && sameDirectory(session.cwd, cwd))
    .sort(byRecency);
}

function heldElsewhere(dir: string, pid: number): boolean {
  const holder = lockHolder(dir);
  return holder !== undefined && holder.pid !== pid;
}

/**
 * Wyznacza sesję do kontynuacji: najnowszą sesję interaktywną bieżącego katalogu roboczego, która nie
 * jest trzymana blokadą innego procesu.
 *
 * @param place Położenie sesji: katalog główny i nazwa pliku transkryptu.
 * @param cwd Katalog roboczy, którego sesje są rozważane.
 * @param pid Identyfikator bieżącego procesu; sesje trzymane przez inny proces są pomijane.
 * @returns Podsumowanie wybranej sesji albo wartość `undefined`, gdy żadna nie spełnia warunków.
 */
function latestSession(place: SessionPlace, cwd: string, pid: number = process.pid): SessionSummary | undefined {
  return sessionsOfDirectory(place, cwd).find((session) => session.sessionKind === INTERACTIVE && !heldElsewhere(session.dir, pid));
}

/** Sesje katalogu roboczego o tytule `custom-title` równym wartości bez rozróżnienia wielkości liter. */
/**
 * Składa wykaz sesji bieżącego katalogu roboczego, których nadany tytuł jest dokładnie równy podanemu,
 * bez rozróżniania wielkości liter.
 *
 * @param place Położenie sesji: katalog główny i nazwa pliku transkryptu.
 * @param cwd Katalog roboczy, którego sesje są wyszukiwane.
 * @param title Poszukiwany tytuł sesji.
 * @returns Lista podsumowań sesji o zgodnym tytule.
 */
function sessionsTitled(place: SessionPlace, cwd: string, title: string): SessionSummary[] {
  const wanted = title.trim().toLowerCase();
  return sessionsOfDirectory(place, cwd).filter((session) => session.customTitle?.trim().toLowerCase() === wanted);
}

/**
 * Składa wykaz sesji bieżącego katalogu roboczego do wyboru, obejmujący sesje, których tytuł zawiera
 * wyszukiwany tekst, ograniczony do zadanej liczby pozycji.
 *
 * @param place Położenie sesji: katalog główny i nazwa pliku transkryptu.
 * @param cwd Katalog roboczy, którego sesje są wyszukiwane.
 * @param term Wyszukiwany fragment tytułu; pusty tekst dopuszcza wszystkie sesje.
 * @param limit Najwyższa liczba zwracanych pozycji.
 * @returns Lista podsumowań sesji pasujących do wyszukiwania.
 */
function sessionsMatching(place: SessionPlace, cwd: string, term: string, limit: number): SessionSummary[] {
  const wanted = term.trim().toLowerCase();
  return sessionsOfDirectory(place, cwd)
    .filter((session) => wanted === "" || (session.title ?? "").toLowerCase().includes(wanted))
    .slice(0, limit);
}

export {
  latestSession,
  readSession,
  sameDirectory,
  sessionCwd,
  sessionExists,
  sessionPlace,
  sessionsMatching,
  sessionsOfDirectory,
  sessionsTitled,
};
export type { SessionPlace, SessionSummary };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
