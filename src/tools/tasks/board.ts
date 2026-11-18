// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł tablicy tasks.md. Odpowiada za zapis tablicy do katalogu sesji i do kopii w katalogu
// `$DANACO_SESSION`, z przełącznikiem BOARD_SYNC i ostrzeżeniami zamiast błędów.

import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { basename, join, normalize } from "node:path";
import type { EnvSource } from "../../config/index.ts";
import type { ToolContext } from "../tool.ts";
import type { StoreState, TaskMap } from "./graph.ts";
import { atomicWrite } from "./mirror.ts";
import { renderBoardFile } from "./render.ts";
import type { TasksSettings } from "./settings.ts";

// --- Ścieżki tablicy ---
/** Nazwa pliku tablicy. */
const BOARD_FILE = "tasks.md";

/** Ścieżka realna albo sama ścieżka, gdy nie istnieje. */
function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Katalog `$DANACO_SESSION`, gdy istnieje i jest zapisywalny; inaczej pusty napis. */
function writableSessionDir(env: EnvSource): string {
  const base = (env["DANACO_SESSION"] ?? "").trim();
  if (!base) return "";
  try {
    if (!statSync(base).isDirectory()) return "";
    accessSync(base, constants.W_OK | constants.X_OK);
    return base;
  } catch {
    return "";
  }
}

/**
 * Czy `$DANACO_SESSION` może przyjąć kopie plików sesji: katalog zapisywalny, którego nazwa
 * nie kończy się identyfikatorem innej sesji (osiem znaków szesnastkowych).
 */
function ownsSessionDir(session: string, env: EnvSource): boolean {
  const base = writableSessionDir(env);
  if (!base) return false;
  const tail = /([0-9a-f]{8})$/.exec(basename(normalize(base)).toLowerCase());
  const short = session.toLowerCase().slice(0, 8);
  return tail === null || !short || tail[1] === short;
}

/**
 * Ścieżka kopii tablicy w `$DANACO_SESSION` albo `undefined`, gdy zmienna nie wskazuje
 * zapisywalnego katalogu tej sesji albo kopia pokrywałaby się z plikiem głównym.
 */
function sessionCopyPath(primary: string, session: string, env: EnvSource): string | undefined {
  const base = writableSessionDir(env);
  if (!base || !ownsSessionDir(session, env)) return undefined;
  const path = join(base, basename(primary));
  return realOrSelf(path) === realOrSelf(primary) ? undefined : path;
}

// --- Zapis tablicy ---
/** Powód błędu zapisu do ostrzeżenia. */
function failureReason(error: unknown): string {
  const code = (error as { code?: string }).code;
  return code ?? (error instanceof Error ? error.name : String(error));
}

/**
 * Zapisuje `tasks.md` w katalogu sesji i w kopii `$DANACO_SESSION`; zwraca ostrzeżenia.
 * Przy wyłączonym BOARD_SYNC nic nie zapisuje.
 */
function writeBoard(ctx: ToolContext, settings: TasksSettings, state: StoreState): string[] {
  if (!settings.BOARD_SYNC) return [];
  const text = renderBoardFile(state.tasks as TaskMap, ctx.session.id, state.rev, ctx.clock.now() / 1000, { progressBar: settings.PROGRESS_BAR, barWidth: settings.PROGRESS_BAR_WIDTH });
  const primary = join(ctx.session.dir, BOARD_FILE);
  const warnings: string[] = [];
  for (const path of [primary, sessionCopyPath(primary, ctx.session.id, ctx.env)]) {
    if (path === undefined) continue;
    try {
      atomicWrite(path, text);
    } catch (error) {
      warnings.push("board " + BOARD_FILE + " was not written (" + path + "): " + failureReason(error));
    }
  }
  return warnings;
}

export { BOARD_FILE, writeBoard, sessionCopyPath, writableSessionDir, ownsSessionDir };
