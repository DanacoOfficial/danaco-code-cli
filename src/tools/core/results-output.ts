// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zapisu wyniku do pliku (`save_to`). Odpowiada za katalog wyników sesji, dozwolone korzenie
// ścieżek bezwzględnych, rozwiązanie celu bez wyjścia z katalogu sesji, atomowe tworzenie pliku z
// sufiksem przy kolizji albo nadpisaniem oraz odpowiedź z podglądem pierwszych wierszy.

import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, mkdirSync, openSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative } from "node:path";
import { ToolError } from "../tool.ts";
import { tempDir } from "./environment.ts";
import type { CoreRuntime } from "./environment.ts";
import { checkPath } from "./guard.ts";
import { MARK_FULL, MARK_SHORT } from "./overflow.ts";
import type { LinkCollector } from "./overflow.ts";
import { coreSettings, saveOverwriteEnabled } from "./settings.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Błąd celu zapisu i katalogi wyników ---
/** Nieprawidłowy cel `save_to`; kod błędu `invalid_argument`. */
class SaveError extends ToolError {
  /** Tworzy błąd celu zapisu z komunikatem dla modelu. */
  constructor(message: string) {
    super("invalid_argument", message);
    this.name = "SaveError";
  }
}

/** Katalog wyników: `DANACO_TOOLS_CORE_RESULTS_DIR` albo `<tempDir>/danaco-tools/activity`. */
function resultsDir(env: EnvSource): string {
  return coreSettings(env).RESULTS_DIR || join(tempDir(env), "danaco-tools", "activity");
}

/** Identyfikator sesji bezpieczny jako nazwa katalogu; pusty daje `bez-sesji`. */
function safeSession(session: string, env: EnvSource): string {
  const cleaned = (session || "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .slice(0, coreSettings(env).SESSION_NAME_MAX)
    .replace(/^\.+|\.+$/g, "");
  return cleaned || "bez-sesji";
}

/** Katalog sesji w katalogu wyników; `create` tworzy go z trybem 0770. */
function sessionDir(session: string, create: boolean, env: EnvSource): string {
  const path = join(resultsDir(env), safeSession(session, env));
  if (create) mkdirSync(path, { mode: 0o770, recursive: true });
  return path;
}

/** Rozwiązuje dowiązania łagodnie: brakujący plik dostaje rozwiązany katalog nadrzędny. */
function realpathLoose(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realpathLoose(parent), path.slice(parent.length).replace(/^\/+/, ""));
  }
}

/** Rozwija `~` i `~/…` do katalogu domowego. */
function expandUser(path: string, env: EnvSource): string {
  return path === "~" || path.startsWith("~/") ? (env["HOME"] ?? "~") + path.slice(1) : path;
}

/** Korzenie dozwolone dla ścieżek bezwzględnych: katalog wyników i wpisy `SAVE_TO_ROOTS`. */
function saveRoots(env: EnvSource): string[] {
  const roots = [realpathLoose(resultsDir(env))];
  for (const item of coreSettings(env).SAVE_TO_ROOTS.split(":")) if (item.trim()) roots.push(realpathLoose(expandUser(item.trim(), env)));
  return roots;
}

/** Czy ścieżka leży w korzeniu albo jest nim. */
function inside(path: string, root: string): boolean {
  return path === root || path.startsWith(root.replace(/\/+$/, "") + "/");
}

// --- Rozwiązanie celu i tworzenie pliku ---
/**
 * Docelowa ścieżka pliku (bez rozstrzygania kolizji nazw) albo `SaveError` / `PolicyDenied`:
 * względna pod `<sesja>/files/` bez wyjścia z tego katalogu, bezwzględna tylko w dozwolonych
 * korzeniach; każda przechodzi kontrolę polityki ścieżek dla zapisu.
 */
function resolveSaveTarget(saveTo: unknown, session: string, tool: string, runtime: CoreRuntime): string {
  if (typeof saveTo !== "string" || !saveTo.trim() || saveTo.includes("\u0000")) throw new SaveError("The save_to field must be a non-empty path.");
  const value = expandUser(saveTo.trim(), runtime.env);
  let target: string;
  if (isAbsolute(value)) {
    target = realpathLoose(value);
    if (!saveRoots(runtime.env).some((root) => inside(target, root)))
      throw new SaveError("The absolute save_to path lies outside the allowed roots (DANACO_TOOLS_CORE_SAVE_TO_ROOTS).");
  } else {
    const base = realpathLoose(join(sessionDir(session, false, runtime.env), "files"));
    target = realpathLoose(join(base, value));
    if (!inside(target, base) || target === base) throw new SaveError("A relative save_to path must point to a file inside the session results directory.");
  }
  return checkPath("write", target, undefined, tool, runtime);
}

/**
 * Otwiera nowy plik 0660 (`O_EXCL`); kolizja nazwy daje sufiks `-2`, `-3`…, a nadpisanie plik
 * tymczasowy.
 */
function createTarget(target: string, overwrite: boolean, attempts: number): [number, string] {
  mkdirSync(dirname(target), { mode: 0o770, recursive: true });
  const extension = extname(target);
  const stem = target.slice(0, target.length - extension.length);
  let candidate = target;
  for (let index = 1; ; index++) {
    try {
      if (overwrite) {
        const temp = target + "." + randomBytes(3).toString("hex") + ".tmp";
        return [openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o660), temp];
      }
      return [openSync(candidate, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o660), candidate];
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
      if (index + 1 > attempts) throw new SaveError("No free file name was found for save_to.");
      candidate = stem + "-" + (index + 1) + extension;
    }
  }
}

/** Usuwa niedokończony plik; brak pliku jest pomijany. */
function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    return;
  }
}

/** Rozmiar w opisie odnośnika: bajty, KB albo MB z jednym miejscem po przecinku. */
function sizeText(size: number): string {
  if (size < 1024) return size + " B";
  if (size < 1024 * 1024) return (size / 1024).toFixed(1).replace(".", ",") + " KB";
  return (size / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
}

/**
 * Dokłada odnośnik `save_to write (<rozmiar>)`: zasób sesji `files/` dla ścieżki względnej, inaczej
 * plik.
 */
function noteSavedLink(collector: LinkCollector, saveTo: string, session: string, written: string, size: number, env: EnvSource): void {
  const description = "save_to write (" + sizeText(size) + ")";
  const base = realpathLoose(join(sessionDir(session, false, env), "files"));
  const target = realpathLoose(written);
  if (!isAbsolute(expandUser(saveTo.trim(), env)) && inside(target, base) && target !== base) collector.note(written, description, "session", relative(base, target));
  else collector.note(written, description, "file");
}

// --- Zapis tekstu z podglądem ---
/** Odpowiedź po zapisie: ścieżka, rozmiar, skrót, liczba wierszy i podgląd. */
interface SavedText {
  saved_to: string;
  bytes: number;
  sha8: string;
  lines: number;
  preview: string;
}

/**
 * Opcje zapisu: narzędzie w dzienniku, liczba wierszy podglądu, pełny podgląd, kontekst, odnośniki.
 */
interface SaveOptions {
  tool?: string;
  previewLines?: number;
  fullPreview?: boolean;
  runtime: CoreRuntime;
  collector: LinkCollector;
}

/**
 * Zapisuje tekst pod celem `save_to` (pierwszy wiersz pliku to oznaczenie pełne) i zwraca
 * ścieżkę, rozmiar, skrót `sha8`, liczbę wierszy i podgląd pierwszych wierszy (całość przy
 * `fullPreview`). Błąd zapisu usuwa niedokończony plik i rzuca `SaveError`.
 */
function saveText(text: string, saveTo: string, session: string, options: SaveOptions): SavedText {
  const { runtime, collector } = options;
  const settings = coreSettings(runtime.env);
  const target = resolveSaveTarget(saveTo, session, options.tool ?? "", runtime);
  const overwrite = saveOverwriteEnabled(runtime.env);
  const stamped = text.startsWith(MARK_SHORT) ? text : MARK_FULL + "\n" + text;
  const data = Buffer.from(stamped, "utf8");
  let [fd, written] = createTarget(target, overwrite, settings.SAVE_NAME_ATTEMPTS);
  try {
    try {
      writeSync(fd, data);
    } finally {
      closeSync(fd);
    }
    if (overwrite) {
      renameSync(written, target);
      written = target;
    }
  } catch (failure) {
    removeQuietly(written);
    throw new SaveError("Writing save_to failed: " + ((failure as NodeJS.ErrnoException).code ?? (failure as Error).name) + ".");
  }
  const count = options.previewLines ?? settings.SAVE_PREVIEW_LINES;
  noteSavedLink(collector, saveTo, session, written, data.length, runtime.env);
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return {
    saved_to: written,
    bytes: data.length,
    sha8: createHash("sha256").update(data).digest("hex").slice(0, 8),
    lines: lines.length,
    preview: (options.fullPreview ? lines : lines.slice(0, Math.max(0, count))).join("\n"),
  };
}

export { SaveError, resultsDir, safeSession, sessionDir, saveRoots, resolveSaveTarget, sizeText, saveText };
export type { SavedText, SaveOptions };
