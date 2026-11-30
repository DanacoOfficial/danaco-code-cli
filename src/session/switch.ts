// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-switch (sektor session Danaco Code).
// Odpowiedzialność: moduł obsługuje polecenia sesji wydawane w trakcie rozmowy. Moduł składa wykaz
//   sesji bieżącego katalogu roboczego i wybór sesji do wznowienia, nadaje tytuł gałęzi rozmowy,
//   buduje komunikaty przejścia do innej sesji oraz uruchamia turę w tle w sesji rozwidlonej. Sesja
//   rozwidlona powstaje przez otwarcie magazynu sesji z kopią łańcucha rozmowy i jego natychmiastowe
//   zamknięcie.
// Zależności: tworzenie procesu potomnego, funkcja systemu plików i konwersja adresu zasobu do ścieżki
//   ze standardowej biblioteki środowiska uruchomieniowego, źródło zmiennych konfiguracji oraz moduły
//   konfiguracji Code CLI, wyszukiwania sesji i magazynu sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { EnvSource } from "../config/index.ts";
import { readEngineKeys } from "../engine/keys.ts";
import { readSession, sessionPlace, sessionsOfDirectory, sessionsTitled } from "./locate.ts";
import type { SessionPlace, SessionSummary } from "./locate.ts";
import { diskPorts, openSessionStore } from "./store.ts";

/** Pozycja wykazu sesji: identyfikator sesji, tytuł oraz znacznik czasu ostatniej aktywności. */
interface SessionListing {
  sessionId: string;
  title: string | undefined;
  lastActivity: number;
}

/** Sesje katalogu roboczego od najnowszej oraz wyszukanie po identyfikatorze, ścieżce albo tytule. */
interface SessionDirectory {
  recent(limit: number): SessionListing[];
  find(value: string): SessionListing[];
  titles(): ReadonlySet<string>;
}

/** Sesje katalogu roboczego, rozwidlenie sesji i tura w tle w sesji rozwidlonej. */
interface SessionSwitcher {
  directory(): SessionDirectory;
  /** Nowa sesja z kopią łańcucha sesji `source` i przejściem `transition` we wpisie `session_start`; zwraca jej identyfikator. */
  fork(source: string, transition: "fork" | "branch"): Promise<string>;
  startTurn(sessionId: string, prompt: string): boolean;
}

/** Skutek polecenia sesji: tekst dla Operatora oraz, przy `open`, przejście do wskazanej sesji. */
interface SwitchOutcome {
  text: string;
  error: boolean;
  open?: { sessionId: string; title?: string };
}

type ResumeChoice = { kind: "text"; text: string; error: boolean } | { kind: "open"; session: SessionListing };

const RESUME_LIST_LIMIT = 20;
const BRANCH_SUFFIX = " (Branch";
const DEFAULT_TITLE = "Conversation";

function listingLine(session: SessionListing): string {
  return "  " + session.sessionId + "  " + (session.title ?? "(untitled)") + "  (" + new Date(session.lastActivity).toISOString() + ")";
}

function notFound(value: string): string {
  return "No conversation found with session ID: " + value;
}

/**
 * Rozstrzyga polecenie wyboru sesji do wznowienia. Bez argumentu zwracany jest tekst z wykazem
 * ostatnich sesji; z argumentem zwracana jest pojedyncza dopasowana sesja albo tekst komunikatu, gdy
 * dopasowań jest zero lub wiele.
 *
 * @param directory Dostęp do sesji bieżącego katalogu roboczego.
 * @param value Argument polecenia wskazujący sesję albo wartość `undefined`.
 * @returns Wybór sesji: pojedyncza sesja do otwarcia albo tekst komunikatu dla Operatora.
 */
function chooseResume(directory: SessionDirectory, value: string | undefined): ResumeChoice {
  if (value === undefined || value.trim() === "") {
    const recent = directory.recent(RESUME_LIST_LIMIT);
    if (recent.length === 0) return { kind: "text", text: "No saved conversations in this directory.", error: false };
    return { kind: "text", text: ["Recent conversations (resume with /resume <id>):", ...recent.map(listingLine)].join("\n"), error: false };
  }
  const found = directory.find(value.trim());
  const only = found[0];
  if (found.length === 1 && only !== undefined) return { kind: "open", session: only };
  if (found.length === 0) return { kind: "text", text: notFound(value.trim()), error: true };
  const lines = found.map((session) => "  " + session.sessionId + "  (modified " + new Date(session.lastActivity).toISOString() + ")");
  return { kind: "text", text: ['"' + value.trim() + '" matches ' + String(found.length) + " sessions. Pass one of these session IDs to disambiguate:", ...lines].join("\n"), error: true };
}

/**
 * Wyznacza tytuł nowej gałęzi rozmowy. Gdy podano żądany tytuł, zostaje on przyjęty; w przeciwnym
 * razie tytuł powstaje z tytułu sesji bazowej uzupełnionego o oznaczenie gałęzi, a przy zajętej nazwie
 * dodawany jest kolejny numer, począwszy od dwóch.
 *
 * @param base Tytuł sesji bazowej albo wartość `undefined`.
 * @param requested Żądany tytuł gałęzi albo wartość `undefined`.
 * @param taken Zbiór tytułów już zajętych w bieżącym katalogu roboczym.
 * @returns Wyznaczony tytuł gałęzi.
 */
function branchTitle(base: string | undefined, requested: string | undefined, taken: ReadonlySet<string>): string {
  if (requested !== undefined && requested.trim() !== "") return requested.trim();
  const stem = base === undefined || base.trim() === "" ? DEFAULT_TITLE : base.trim();
  const first = stem + BRANCH_SUFFIX + ")";
  if (!taken.has(first)) return first;
  let number = 2;
  while (taken.has(stem + BRANCH_SUFFIX + " " + String(number) + ")")) number += 1;
  return stem + BRANCH_SUFFIX + " " + String(number) + ")";
}

/**
 * Składa komunikat potwierdzający wznowienie sesji.
 *
 * @param sessionId Identyfikator wznowionej sesji.
 * @param title Tytuł sesji dołączany do komunikatu albo wartość `undefined`.
 * @returns Tekst komunikatu dla Operatora.
 */
function resumedText(sessionId: string, title: string | undefined): string {
  return "Resumed session " + sessionId + (title === undefined ? "" : " (" + title + ")") + ".";
}

function forkedText(sessionId: string): string {
  return "Forked conversation into session " + sessionId + ". Resume it with: /resume " + sessionId;
}

function branchedText(title: string, sessionId: string, previous: string): string {
  return 'Branched conversation "' + title + '". You are now in the new branch (session ' + sessionId + "). Use /resume " + previous + " to return to the original, or run danaco-code -r " + previous + " in a new terminal.";
}

/**
 * Obsługuje polecenie wznowienia sesji: bez argumentu wypisuje wykaz sesji, a z argumentem wskazuje
 * jedną sesję do otwarcia albo zwraca komunikat. Wskazanie sesji już otwartej nie powoduje przejścia.
 *
 * @param switcher Dostęp do sesji katalogu roboczego i operacji przełączania.
 * @param current Identyfikator bieżącej sesji.
 * @param value Argument polecenia wskazujący sesję albo wartość `undefined`.
 * @returns Skutek polecenia: tekst dla Operatora oraz, przy wyborze sesji, przejście do niej.
 */
function resumeSwitch(switcher: SessionSwitcher, current: string, value: string | undefined): SwitchOutcome {
  const choice = chooseResume(switcher.directory(), value);
  if (choice.kind === "text") return { text: choice.text, error: choice.error };
  if (choice.session.sessionId === current) return { text: "This conversation is already open.", error: false };
  return { text: resumedText(choice.session.sessionId, choice.session.title), error: false, open: { sessionId: choice.session.sessionId } };
}

/**
 * Obsługuje polecenie rozwidlenia sesji. Powstaje nowa sesja z kopią bieżącej rozmowy, a gdy podano
 * treść polecenia, jest ona uruchamiana w sesji rozwidlonej w tle.
 *
 * @param switcher Dostęp do sesji katalogu roboczego i operacji przełączania.
 * @param current Identyfikator bieżącej sesji podlegającej rozwidleniu.
 * @param prompt Opcjonalna treść polecenia do uruchomienia w sesji rozwidlonej.
 * @returns Obietnica rozwiązywana skutkiem polecenia wraz z komunikatem dla Operatora.
 */
async function forkSwitch(switcher: SessionSwitcher, current: string, prompt: string | undefined): Promise<SwitchOutcome> {
  const forked = await switcher.fork(current, "fork");
  if (prompt === undefined) return { text: forkedText(forked), error: false };
  const started = switcher.startTurn(forked, prompt);
  const note = started ? "The prompt runs in the forked session in the background." : "The prompt could not be started in the forked session.";
  return { text: forkedText(forked) + "\n" + note, error: !started };
}

/**
 * Obsługuje polecenie utworzenia gałęzi rozmowy. Powstaje nowa sesja z kopią bieżącej rozmowy i
 * nadanym tytułem gałęzi, a bieżąca sesja zostaje zastąpiona nową gałęzią.
 *
 * @param switcher Dostęp do sesji katalogu roboczego i operacji przełączania.
 * @param current Identyfikator bieżącej sesji, z której tworzona jest gałąź.
 * @param requested Opcjonalny żądany tytuł gałęzi.
 * @returns Obietnica rozwiązywana skutkiem polecenia wraz z przejściem do nowej gałęzi.
 */
async function branchSwitch(switcher: SessionSwitcher, current: string, requested: string | undefined): Promise<SwitchOutcome> {
  const directory = switcher.directory();
  const title = branchTitle(directory.find(current)[0]?.title, requested, directory.titles());
  const branched = await switcher.fork(current, "branch");
  return { text: branchedText(title, branched, current), error: false, open: { sessionId: branched, title } };
}

/** Tura w sesji rozwidlonej biegnie w osobnym procesie Code CLI w trybie wydruku, bez wyjścia na terminal. */
function startForkTurn(sessionId: string, prompt: string, env: EnvSource, cwd: string): boolean {
  const entry = fileURLToPath(new URL("../cli.ts", import.meta.url));
  if (!existsSync(entry)) return false;
  const variables = Object.fromEntries(Object.entries(env).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
  const child = spawn(process.execPath, [entry, "--resume", sessionId, "-p", prompt], { cwd, env: variables, detached: true, stdio: "ignore" });
  child.on("error", () => undefined);
  child.unref();
  return true;
}

function listing(summary: SessionSummary): SessionListing {
  return { sessionId: summary.sessionId, title: summary.title, lastActivity: summary.lastActivity };
}

/** Sesje katalogu roboczego z katalogu `$ROOT`: identyfikator wskazuje jedną sesję, inna wartość tytuł z `/rename`. */
function sessionDirectory(place: SessionPlace, cwd: string): SessionDirectory {
  return {
    recent: (limit) => sessionsOfDirectory(place, cwd).slice(0, limit).map(listing),
    find(value) {
      const named = readSession(place, value);
      return named === undefined ? sessionsTitled(place, cwd, value).map(listing) : [listing(named)];
    },
    titles: () => new Set(sessionsOfDirectory(place, cwd).flatMap((session) => (session.customTitle === undefined ? [] : [session.customTitle]))),
  };
}

/**
 * Tworzy obiekt obsługi poleceń sesji działający na katalogu sesji Code CLI. Rozwidlenie otwiera
 * magazyn sesji z kopią łańcucha rozmowy i natychmiast go zamyka, zwracając identyfikator nowej sesji.
 *
 * @param env Źródło zmiennych konfiguracji.
 * @param cwd Katalog roboczy, którego sesje są obsługiwane.
 * @returns Obiekt udostępniający wykaz sesji, rozwidlenie oraz uruchamianie tury w sesji rozwidlonej.
 */
function createSessionSwitcher(env: EnvSource, cwd: string): SessionSwitcher {
  const keys = readEngineKeys(env);
  return {
    directory: () => sessionDirectory(sessionPlace(keys), cwd),
    async fork(source, transition) {
      const launch = { kind: "resume" as const, target: { sessionId: source }, fork: true, persist: true };
      const store = await openSessionStore(keys, launch, { env, cwd, model: keys.model, transition, ...diskPorts(keys, env) });
      await store.close();
      return store.id;
    },
    startTurn: (sessionId, prompt) => startForkTurn(sessionId, prompt, env, cwd),
  };
}

export { branchSwitch, branchTitle, chooseResume, createSessionSwitcher, forkSwitch, resumeSwitch, resumedText };
export type { SessionDirectory, SessionListing, SessionSwitcher, SwitchOutcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
