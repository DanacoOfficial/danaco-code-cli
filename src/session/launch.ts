// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-launch (sektor session Danaco Code).
// Odpowiedzialność: moduł rozstrzyga opcje wiersza poleceń dotyczące sesji na plan otwarcia sesji.
//   Plan obejmuje utworzenie nowej sesji, wznowienie po identyfikatorze, ścieżce albo tytule,
//   kontynuację najnowszej sesji bieżącego katalogu roboczego, rozwidlenie, ucięcie rozmowy do
//   wskazanego wpisu oraz pracę bez utrwalania na dysku. Moduł wyznacza także sytuacje odmowy z
//   komunikatem oraz wyboru sesji z wykazu w terminalu, natomiast samo ucięcie i kontrolę odcinanej
//   tury wykonuje otwarcie sesji w module magazynu sesji.
// Zależności: funkcja systemu plików i operacje na ścieżkach ze standardowej biblioteki środowiska
//   uruchomieniowego, typ opcji wiersza poleceń oraz moduł wyszukiwania sesji i typów sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CliOptions } from "../service/cli-args.ts";
import { latestSession, readSession, sameDirectory, sessionCwd, sessionExists, sessionsMatching, sessionsTitled } from "./locate.ts";
import type { SessionPlace, SessionSummary } from "./locate.ts";
import type { SessionLaunch } from "./types.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PICK_LIMIT = 20;
const SESSION_ID_WITHOUT_FORK =
  "Error: --session-id can only be used with --continue or --resume if --fork-session is also specified.";
const INVALID_SESSION_ID = "Error: Invalid session ID. Must be a valid UUID.";
const PERSISTENCE_OUTSIDE_PRINT = "Error: --no-session-persistence can only be used with --print mode.";
const NOTHING_TO_CONTINUE = "No conversation found to continue";
/** Komunikat zgłaszany, gdy nie znaleziono rozmowy do wznowienia. */
const NOTHING_TO_RESUME = "No conversations found to resume.";
const PRINT_RESUME_USAGE =
  "Error: --resume requires a valid session ID or session title when used with --print. Usage: danaco-code -p --resume <session-id|title>";

type SessionTarget = Extract<SessionLaunch, { kind: "resume" }>["target"];

/** Kontekst rozstrzygania opcji sesji: tryb pracy, katalog roboczy, położenie sesji i identyfikator procesu. */
interface LaunchContext {
  /** Sesja interaktywna w terminalu; tryb wydruku i usługi mają wartość `false`. */
  terminal: boolean;
  /** Tryb wydruku: flaga `-p`, treść w argumentach albo wejście niebędące terminalem. */
  print: boolean;
  cwd: string;
  place: SessionPlace;
  pid?: number;
}

/**
 * Plan otwarcia sesji wyznaczony z opcji wiersza poleceń. Wariant otwarcia niesie gotowy sposób
 * otwarcia sesji, wariant wyboru udostępnia wykaz sesji w terminalu wraz z funkcją otwarcia wybranej
 * sesji, a wariant odmowy niesie komunikat kończący uruchomienie kodem wyjścia równym jeden.
 */
type LaunchPlan =
  | { kind: "open"; launch: SessionLaunch }
  | { kind: "pick"; sessions: SessionSummary[]; open(sessionId: string): SessionLaunch }
  | { kind: "refuse"; message: string };

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function refuse(message: string): LaunchPlan {
  return { kind: "refuse", message };
}

function open(launch: SessionLaunch): LaunchPlan {
  return { kind: "open", launch };
}

function notFound(value: string): string {
  return `No conversation found with session ID: ${value}`;
}

function sessionInUse(options: CliOptions, place: SessionPlace, id: string): boolean {
  return !(options.forkSession && options.resume === id) && existsSync(join(place.root, id));
}

/** Kontrole flag w ustalonej kolejności; zwraca komunikat odmowy. */
function checkFlags(options: CliOptions, context: LaunchContext): string | undefined {
  const id = options.sessionId;
  if (id) {
    if ((options.continue || options.resume !== undefined) && !options.forkSession) return SESSION_ID_WITHOUT_FORK;
    if (!isUuid(id)) return INVALID_SESSION_ID;
    if (sessionInUse(options, context.place, id)) return `Error: Session ID ${id} is already in use.`;
  }
  if (options.noSessionPersistence && !context.print) return PERSISTENCE_OUTSIDE_PRINT;
  return undefined;
}

function newLaunch(options: CliOptions): SessionLaunch {
  return { kind: "new", persist: !options.noSessionPersistence, ...(options.sessionId ? { sessionId: options.sessionId } : {}) };
}

/** Ucięcie do wpisu działa tylko przy `--resume` w trybie wydruku, a kontrola tury tylko razem z nim. */
function resumeLaunch(options: CliOptions, target: SessionTarget, truncates: boolean): SessionLaunch {
  const at = truncates ? options.resumeSessionAt : undefined;
  return {
    kind: "resume",
    target,
    fork: options.forkSession,
    persist: !options.noSessionPersistence,
    ...(options.sessionId ? { newSessionId: options.sessionId } : {}),
    ...(at ? { resumeAt: at } : {}),
    ...(at && options.resumeDropsTurn !== undefined ? { dropsTurn: options.resumeDropsTurn } : {}),
    ...(options.replyOnResume ? { replyOnResume: true } : {}),
  };
}

function continuePlan(options: CliOptions, context: LaunchContext): LaunchPlan {
  const latest = latestSession(context.place, context.cwd, context.pid);
  if (latest) return open(resumeLaunch(options, { sessionId: latest.sessionId }, false));
  return context.terminal ? refuse(NOTHING_TO_CONTINUE) : open(newLaunch(options));
}

function ambiguous(value: string, sessions: readonly SessionSummary[]): string {
  const lines = sessions.map((session) => `  ${session.sessionId}  (modified ${new Date(session.modified).toISOString()})`);
  return [`Error: --resume "${value}" matches ${sessions.length} sessions. Pass one of these session IDs to disambiguate:`, ...lines].join("\n");
}

/** Wartość niebędąca UUID ani ścieżką jest tytułem; w terminalu bez dokładnego trafienia otwiera wykaz. */
function titlePlan(options: CliOptions, value: string, context: LaunchContext): LaunchPlan {
  const titled = value === "" ? [] : sessionsTitled(context.place, context.cwd, value);
  const [only] = titled;
  if (only && titled.length === 1) return open(resumeLaunch(options, { sessionId: only.sessionId }, !context.terminal));
  if (titled.length > 1) return refuse(ambiguous(value, titled));
  if (!context.terminal) {
    const provided = value === "" ? "" : `. Provided value "${value}" is not a UUID and does not match any session title.`;
    return refuse(PRINT_RESUME_USAGE + provided);
  }
  const sessions = sessionsMatching(context.place, context.cwd, value, PICK_LIMIT);
  if (sessions.length === 0) return refuse(NOTHING_TO_RESUME);
  return { kind: "pick", sessions, open: (sessionId) => resumeLaunch(options, { sessionId }, false) };
}

function shellQuote(path: string): string {
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`;
}

/** W terminalu sesja innego katalogu roboczego nie jest otwierana; komunikat podaje polecenie wznowienia. */
function foundPlan(options: CliOptions, target: SessionTarget, cwd: string | undefined, context: LaunchContext): LaunchPlan {
  if (!context.terminal || cwd === undefined || sameDirectory(cwd, context.cwd)) return open(resumeLaunch(options, target, !context.terminal));
  const value = "sessionId" in target ? target.sessionId : shellQuote(target.path);
  return refuse(`This conversation is from a different directory.\nTo resume, run:\n  cd ${shellQuote(cwd)} && danaco-code --resume ${value}`);
}

function resumePlan(options: CliOptions, context: LaunchContext): LaunchPlan {
  const value = options.resume === true ? "" : (options.resume ?? "").trim();
  if (value.toLowerCase().endsWith(".jsonl")) {
    const path = resolve(context.cwd, value);
    return existsSync(path) ? foundPlan(options, { path }, sessionCwd(path), context) : refuse(notFound(value));
  }
  if (!isUuid(value)) return titlePlan(options, value, context);
  if (!sessionExists(context.place, value)) return refuse(notFound(value));
  return foundPlan(options, { sessionId: value }, readSession(context.place, value)?.cwd, context);
}

/**
 * Rozstrzyga opcje wiersza poleceń dotyczące sesji na plan otwarcia sesji przed utworzeniem Code CLI.
 *
 * Najpierw sprawdzane są wzajemne zależności opcji; ich naruszenie kończy się odmową. Odmowa nie
 * tworzy katalogu sesji ani żadnego pliku na dysku.
 *
 * @param options Opcje sesji pochodzące z wiersza poleceń.
 * @param context Kontekst rozstrzygania obejmujący tryb pracy, katalog roboczy i położenie sesji.
 * @returns Plan otwarcia sesji: otwarcie, wybór z wykazu albo odmowa z komunikatem.
 */
function sessionLaunchFrom(options: CliOptions, context: LaunchContext): LaunchPlan {
  const refused = checkFlags(options, context);
  if (refused !== undefined) return refuse(refused);
  if (options.continue) return continuePlan(options, context);
  if (options.resume !== undefined) return resumePlan(options, context);
  return open(newLaunch(options));
}

export { NOTHING_TO_RESUME, sessionLaunchFrom };
export type { LaunchContext, LaunchPlan };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
