// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wyszukanie zapisanych sesji w katalogu sesji: najnowsza sesja katalogu roboczego dla `--continue`,
// sesja po identyfikatorze i tytule dla `--resume` oraz wykaz sesji do wyboru. Podsumowanie powstaje z
// odczytu transkryptu, a dla sesji zapisanej w `history.json` z wpisów migracji bez zapisu pliku.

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

function sessionPlace(keys: EngineKeys): SessionPlace {
  return { root: sessionsRoot(keys), transcriptFile: keys.transcriptFile };
}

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

/** Podsumowanie sesji `$ROOT/<sessionId>`; `undefined`, gdy sesji nie ma albo nie da się jej odczytać. */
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

function sessionCwd(file: string): string | undefined {
  const cwd = loadedOf(file, "")?.loaded.cwd;
  return cwd === "" ? undefined : cwd;
}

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

function sameDirectory(left: string, right: string): boolean {
  return canonical(left) === canonical(right);
}

function byRecency(left: SessionSummary, right: SessionSummary): number {
  return right.lastActivity - left.lastActivity || right.modified - left.modified;
}

/** Sesje katalogu roboczego z co najmniej jedną wiadomością Operatora, od najnowszej. */
function sessionsOfDirectory(place: SessionPlace, cwd: string): SessionSummary[] {
  return listSessions(place)
    .filter((session) => session.prompts > 0 && session.cwd !== undefined && sameDirectory(session.cwd, cwd))
    .sort(byRecency);
}

function heldElsewhere(dir: string, pid: number): boolean {
  const holder = lockHolder(dir);
  return holder !== undefined && holder.pid !== pid;
}

/** Sesja dla `--continue`: najnowsza sesja interaktywna katalogu roboczego bez blokady innego procesu. */
function latestSession(place: SessionPlace, cwd: string, pid: number = process.pid): SessionSummary | undefined {
  return sessionsOfDirectory(place, cwd).find((session) => session.sessionKind === INTERACTIVE && !heldElsewhere(session.dir, pid));
}

/** Sesje katalogu roboczego o tytule `custom-title` równym wartości bez rozróżnienia wielkości liter. */
function sessionsTitled(place: SessionPlace, cwd: string, title: string): SessionSummary[] {
  const wanted = title.trim().toLowerCase();
  return sessionsOfDirectory(place, cwd).filter((session) => session.customTitle?.trim().toLowerCase() === wanted);
}

/** Wykaz do wyboru: sesje katalogu roboczego, których tytuł zawiera wyszukiwany tekst. */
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
