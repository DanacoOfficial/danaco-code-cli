// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hooka zmiany katalogu roboczego (zdarzenie `CwdChanged`, grupa SESSION). Zdarzenie nie
// pozwala na odmowę, więc hook zapisuje flagę zmiany w katalogu `hook-state` sesji i zwraca baner
// dla Danaco Official; wejście do katalogu domowego konta poza katalogiem sesji daje ostrzeżenie.
// Port `session/directory_change.py` serwera; katalog sesji podaje wywołujący.

import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../../shared/atomic-write.ts";
import type { Clock } from "../../../shared/index.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { pythonJson } from "../../../shared/python-json.ts";

// --- Rozpoznanie katalogu domowego konta ---
/**
 * Katalog domowy konta: `/danaco-<serwer>/danaco-users/<konto>` albo dom w katalogu grupy
 * tożsamości (`danaco-official`, `danaco-code-cli`). Bez ostrzeżenia zostają katalogi sesji,
 * same katalogi grup i katalog Danaco Official.
 */
const HOME_DIRECTORY =
  /^\/danaco-[a-z0-9]+\/danaco-users\/(?:(?:danaco-official|danaco-code-cli)\/(?!danaco-official(?:\/|$))[^/]+|(?!sessions(?:\/|$)|danaco-official(?:\/|$)|danaco-code-cli(?:\/|$))[^/]+)(?:\/|$)/;

/** Katalogi sesji w domu konta; wejście do nich nie daje ostrzeżenia. */
const HOME_SESSION_DIRECTORY = /^\/danaco-[a-z0-9]+\/danaco-users\/(?:(?:danaco-official|danaco-code-cli)\/)?[^/]+\/sessions(?:\/|$)/;

/** Nazwa podkatalogu stanu hooków w katalogu sesji. */
const SESSION_STATE_DIRECTORY = "hook-state";

/** Nazwa pliku flagi zmiany katalogu. */
const DIRECTORY_FLAG_FILE = "cwd.json";

/** Czy katalog leży w domu konta poza katalogami sesji. */
function inHome(path: string): boolean {
  const normalized = path.replace(/\/+$/, "") + "/";
  return HOME_DIRECTORY.test(normalized) && !HOME_SESSION_DIRECTORY.test(normalized);
}

// --- Baner i flaga zmiany ---
/** Zwraca baner dla Danaco Official: zwykłą zmianę katalogu albo ostrzeżenie o katalogu domowym. */
function directoryBanner(messages: HookMessages, path: string): string {
  return messages.official(inHome(path) ? "directory_change.banner_home" : "directory_change.banner", { path });
}

/** Zapisuje czas w postaci `RRRR-MM-DD GG:MM:SS UTC`. */
function utcStamp(milliseconds: number): string {
  return new Date(milliseconds).toISOString().slice(0, 19).replace("T", " ") + " UTC";
}

/** Czy ścieżka wskazuje istniejący katalog. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Zapisuje flagę zmiany katalogu w katalogu `hook-state` sesji: nowy i poprzedni katalog, znacznik
 * katalogu domowego i czas. Bez znanego, istniejącego katalogu sesji niczego nie zapisuje.
 */
function saveDirectoryFlag(event: Record<string, unknown>, sessionDirectory: string | undefined, clock: Clock): void {
  if (!sessionDirectory || !isDirectory(sessionDirectory)) return;
  const directory = join(sessionDirectory, SESSION_STATE_DIRECTORY);
  mkdirSync(directory, { recursive: true });
  const temporary = join(directory, "." + DIRECTORY_FLAG_FILE + "." + process.pid);
  const flag = {
    path: event["new_cwd"] ?? null,
    previous: event["old_cwd"] ?? null,
    home: inHome(String(event["new_cwd"])),
    time: utcStamp(clock.now()),
  };
  writeFileAtomicSync(join(directory, DIRECTORY_FLAG_FILE), pythonJson(flag), { temporary });
}

// --- Uruchomienie hooka ---
/** Zależności hooka zmiany katalogu: komunikaty, katalog sesji i zegar. */
interface DirectoryChangeDeps {
  messages: HookMessages;
  sessionDirectory?: string;
  clock: Clock;
}

/**
 * Uruchamia hook: zdarzenie bez nowego katalogu nie daje treści; w pozostałych przypadkach zapisuje
 * flagę zmiany i zwraca baner. Usterka kończy się komunikatem błędu.
 */
function directoryChange(event: unknown, deps: DirectoryChangeDeps): HookRun {
  try {
    if (typeof event !== "object" || event === null || Array.isArray(event)) return passed();
    const record = event as Record<string, unknown>;
    const path = record["new_cwd"];
    if (typeof path !== "string") return passed();
    saveDirectoryFlag(record, deps.sessionDirectory, deps.clock);
    return answered({ systemMessage: directoryBanner(deps.messages, path) });
  } catch (error) {
    return failed(deps.messages, "directory_change.hook_error", error);
  }
}

export { inHome, directoryBanner, saveDirectoryFlag, directoryChange };
export type { DirectoryChangeDeps };
