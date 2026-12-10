// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/session/launch.ts
// Responsibility:   moduł rozstrzyga opcje wiersza poleceń dotyczące sesji na plan otwarcia sesji. Plan obejmuje utworzenie nowej sesji, wznowienie po identyfikatorze, ścieżce albo tytule, kontynuację najnowszej sesji bieżącego katalogu roboczego, rozwidlenie, ucięcie rozmowy do wskazanego wpisu oraz pracę bez utrwalania na dysku. Moduł wyznacza także sytuacje odmowy z komunikatem oraz wyboru sesji z wykazu w terminalu, natomiast samo ucięcie i kontrolę odcinanej tury wykonuje otwarcie sesji w module magazynu sesji.
// Dependencies:     funkcja systemu plików i operacje na ścieżkach ze standardowej biblioteki środowiska uruchomieniowego, typ opcji wiersza poleceń oraz moduł wyszukiwania sesji i typów sesji.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CliOptions } from "../service/cli-args.ts";
import { latestSession, readSession, sameDirectory, sessionCwd, sessionExists, sessionsMatching, sessionsTitled } from "./locate.ts";
import type { SessionPlace, SessionSummary } from "./locate.ts";
import type { SessionLaunch } from "./types.ts";
import { t } from "@danaco-code-cli/i18n/catalog.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PICK_LIMIT = 20;
/** Komunikat zgłaszany, gdy nie znaleziono rozmowy do wznowienia, w języku komunikatów procesu. */
function nothingToResume(): string {
  return t("session.nothing_to_resume");
}

type SessionTarget = Extract<SessionLaunch, { kind: "resume" }>["target"];

/** To kontekst rozstrzygania opcji sesji: tryb pracy, katalog roboczy, położenie sesji i identyfikator procesu. */
interface LaunchContext {
  /** Sesja interaktywna w terminalu; tryb wydruku i usługi mają wartość `false`. */
  terminal: boolean;
  /** To tryb wydruku: flaga `-p`, treść w argumentach albo wejście niebędące terminalem. */
  print: boolean;
  cwd: string;
  place: SessionPlace;
  pid?: number;
}

/**
 * To plan otwarcia sesji wyznaczony z opcji wiersza poleceń. Wariant otwarcia niesie gotowy sposób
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
  return t("session.not_found", { id: value });
}

function sessionInUse(options: CliOptions, place: SessionPlace, id: string): boolean {
  return !(options.forkSession && options.resume === id) && existsSync(join(place.root, id));
}

/** Kontrole flag w ustalonej kolejności; zwraca komunikat odmowy. */
function checkFlags(options: CliOptions, context: LaunchContext): string | undefined {
  const id = options.sessionId;
  if (id) {
    if ((options.continue || options.resume !== undefined) && !options.forkSession) return t("session.id_without_fork");
    if (!isUuid(id)) return t("session.invalid_id");
    if (sessionInUse(options, context.place, id)) return t("session.id_in_use", { id });
  }
  if (options.noSessionPersistence && !context.print) return t("session.persistence_print_only");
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
  return context.terminal ? refuse(t("session.nothing_to_continue")) : open(newLaunch(options));
}

function ambiguous(value: string, sessions: readonly SessionSummary[]): string {
  const lines = sessions.map((session) => `  ${session.sessionId}  (modified ${new Date(session.modified).toISOString()})`);
  return [t("session.resume_ambiguous", { value, matches: String(sessions.length) }), ...lines].join("\n");
}

/** Wartość niebędąca UUID ani ścieżką jest tytułem; w terminalu bez dokładnego trafienia otwiera wykaz. */
function titlePlan(options: CliOptions, value: string, context: LaunchContext): LaunchPlan {
  const titled = value === "" ? [] : sessionsTitled(context.place, context.cwd, value);
  const [only] = titled;
  if (only && titled.length === 1) return open(resumeLaunch(options, { sessionId: only.sessionId }, !context.terminal));
  if (titled.length > 1) return refuse(ambiguous(value, titled));
  if (!context.terminal) {
    const provided = value === "" ? "" : `. Provided value "${value}" is not a UUID and does not match any session title.`;
    return refuse(t("session.print_resume_usage") + provided);
  }
  const sessions = sessionsMatching(context.place, context.cwd, value, PICK_LIMIT);
  if (sessions.length === 0) return refuse(nothingToResume());
  return { kind: "pick", sessions, open: (sessionId) => resumeLaunch(options, { sessionId }, false) };
}

function shellQuote(path: string): string {
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`;
}

/** W terminalu sesja innego katalogu roboczego nie jest otwierana; komunikat podaje polecenie wznowienia. */
function foundPlan(options: CliOptions, target: SessionTarget, cwd: string | undefined, context: LaunchContext): LaunchPlan {
  if (!context.terminal || cwd === undefined || sameDirectory(cwd, context.cwd)) return open(resumeLaunch(options, target, !context.terminal));
  const value = "sessionId" in target ? target.sessionId : shellQuote(target.path);
  return refuse(t("session.other_directory", { directory: shellQuote(cwd), value }));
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

export { nothingToResume, sessionLaunchFrom };
export type { LaunchContext, LaunchPlan };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
