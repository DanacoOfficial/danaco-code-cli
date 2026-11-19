// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hook `CwdChanged` (grupa SESSION): zapisuje flagę zmiany katalogu w `hook-state` sesji i zwraca
// baner z ostrzeżeniem przy wejściu do katalogu domowego konta. Port `directory_change.py`.

import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../../shared/atomic-write.ts";
import type { Clock } from "../../../shared/index.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages } from "../messages.ts";
import { utcStamp } from "../python-format.ts";
import { pythonJson } from "../../../shared/python-json.ts";

/** Katalog domowy konta, także w katalogu grupy tożsamości; bez katalogów sesji i samych grup. */
const HOME_DIRECTORY =
  /^\/danaco-[a-z0-9]+\/danaco-users\/(?:(?:danaco-official|danaco-code-cli)\/(?!danaco-official(?:\/|$))[^/]+|(?!sessions(?:\/|$)|danaco-official(?:\/|$)|danaco-code-cli(?:\/|$))[^/]+)(?:\/|$)/;

const HOME_SESSION_DIRECTORY = /^\/danaco-[a-z0-9]+\/danaco-users\/(?:(?:danaco-official|danaco-code-cli)\/)?[^/]+\/sessions(?:\/|$)/;

const SESSION_STATE_DIRECTORY = "hook-state";
const DIRECTORY_FLAG_FILE = "cwd.json";

/** Czy katalog leży w domu konta poza katalogami sesji. */
function inHome(path: string): boolean {
  const normalized = path.replace(/\/+$/, "") + "/";
  return HOME_DIRECTORY.test(normalized) && !HOME_SESSION_DIRECTORY.test(normalized);
}

function directoryBanner(messages: HookMessages, path: string): string {
  return messages.official(inHome(path) ? "directory_change.banner_home" : "directory_change.banner", { path });
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Zapisuje flagę zmiany katalogu w `hook-state` sesji; bez istniejącego katalogu sesji nic nie robi. */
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

interface DirectoryChangeDeps {
  messages: HookMessages;
  sessionDirectory?: string;
  clock: Clock;
}

/** Uruchamia hook; zdarzenie bez nowego katalogu nie daje treści, usterka kończy się komunikatem błędu. */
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
