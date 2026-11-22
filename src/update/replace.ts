// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: update/replace.
// Odpowiedzialność: podmienia plik wykonywalny Code CLI nową wersją w sposób atomowy (zmiana
//   nazwy w obrębie jednego systemu plików), zachowuje kopię zapasową poprzedniej wersji i
//   przywraca ją po niepowodzeniu podmiany lub kontroli działania nowej wersji. Na systemie
//   Windows działający plik nie może zostać nadpisany, dlatego stara wersja jest przenoszona
//   przez zmianę nazwy, a dopiero potem na jej miejsce trafia nowa.
// Zależności: node:fs/promises, node:child_process, update/errors.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { execFile } from "node:child_process";
import { chmod, copyFile, rename, rm, stat } from "node:fs/promises";
import { ReplaceError } from "./errors.ts";

/** Operacje systemu plików używane podczas podmiany; wstrzykiwalne w celu kontroli niepowodzeń. */
interface ReplaceFs {
  rename(from: string, to: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
  mode(path: string): Promise<number | undefined>;
  remove(path: string): Promise<void>;
}

/** Domyślna implementacja operacji systemu plików oparta o bibliotekę standardową. */
const DEFAULT_FS: ReplaceFs = {
  rename: (from, to) => rename(from, to),
  copyFile: (from, to) => copyFile(from, to),
  chmod: (path, mode) => chmod(path, mode),
  mode: async (path) => {
    try {
      return (await stat(path)).mode & 0o777;
    } catch {
      return undefined;
    }
  },
  remove: (path) => rm(path, { force: true }),
};

/** Kontrola działania nowej wersji po podmianie; odrzucenie obietnicy wymusza wycofanie. */
type HealthCheck = (executablePath: string) => Promise<void>;

/** Parametry podmiany pliku wykonywalnego. */
interface ReplaceOptions {
  /** Plik z nową wersją, położony w tym samym systemie plików co plik docelowy. */
  stagedPath: string;
  /** Podmieniany plik wykonywalny. */
  targetPath: string;
  /** Miejsce kopii zapasowej poprzedniej wersji. */
  backupPath: string;
  /** Platforma wyznaczająca sposób podmiany; domyślnie platforma bieżącego procesu. */
  platform?: NodeJS.Platform;
  /** Operacje systemu plików; domyślnie biblioteka standardowa. */
  fs?: Partial<ReplaceFs>;
  /** Kontrola działania nowej wersji wykonywana po podmianie. */
  healthCheck?: HealthCheck | undefined;
}

/** Wynik podmiany: ścieżka kopii zapasowej poprzedniej wersji. */
interface ReplaceResult {
  backupPath: string;
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Przywraca poprzednią wersję z kopii zapasowej. Na systemie Windows, gdy zwykła zmiana nazwy
 * nie powiedzie się z powodu istniejącego pliku docelowego, plik docelowy jest usuwany i zmiana
 * nazwy jest ponawiana.
 */
async function restoreBackup(fs: ReplaceFs, backupPath: string, targetPath: string, windows: boolean): Promise<boolean> {
  try {
    await fs.rename(backupPath, targetPath);
    return true;
  } catch {
    if (!windows) return false;
    try {
      await fs.remove(targetPath);
      await fs.rename(backupPath, targetPath);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Podmienia plik wykonywalny nową wersją. Plik z nową wersją otrzymuje uprawnienia pliku
 * docelowego, poprzednia wersja jest zachowywana w kopii zapasowej, a po niepowodzeniu
 * podmiany albo kontroli działania poprzednia wersja jest przywracana.
 *
 * Na systemach innych niż Windows kopia zapasowa powstaje przez kopiowanie, a nowy plik
 * zastępuje docelowy jedną atomową zmianą nazwy, więc plik docelowy w żadnej chwili nie jest
 * częściowo zapisany. Na systemie Windows stary plik jest przenoszony do kopii zapasowej przez
 * zmianę nazwy, co jest dopuszczalne także dla działającego pliku wykonywalnego.
 *
 * @param options Parametry podmiany.
 * @returns Obietnica rozwiązywana ścieżką kopii zapasowej poprzedniej wersji.
 * @throws {@link ReplaceError} Z kodem `ERR_UPDATE_REPLACE_FAILED` albo
 *   `ERR_UPDATE_HEALTH_CHECK_FAILED`; pole `rolledBack` wskazuje, czy poprzednia wersja została
 *   przywrócona.
 */
async function replaceExecutable(options: ReplaceOptions): Promise<ReplaceResult> {
  const { stagedPath, targetPath, backupPath } = options;
  const fs: ReplaceFs = { ...DEFAULT_FS, ...options.fs };
  const windows = (options.platform ?? process.platform) === "win32";

  const originalMode = await fs.mode(targetPath);
  try {
    await fs.chmod(stagedPath, windows ? 0o666 : (originalMode ?? 0o755) | 0o111);
    await fs.remove(backupPath);
    if (windows) await fs.rename(targetPath, backupPath);
    else await fs.copyFile(targetPath, backupPath);
  } catch (cause) {
    await fs.remove(backupPath).catch(() => undefined);
    throw new ReplaceError("ERR_UPDATE_REPLACE_FAILED", `nie udało się przygotować podmiany: ${describe(cause)}`, true, { cause });
  }

  try {
    await fs.rename(stagedPath, targetPath);
  } catch (cause) {
    const restored = windows ? await restoreBackup(fs, backupPath, targetPath, true) : true;
    if (!windows) await fs.remove(backupPath).catch(() => undefined);
    throw new ReplaceError(
      "ERR_UPDATE_REPLACE_FAILED",
      `nie udało się podmienić pliku wykonywalnego: ${describe(cause)}${restored ? "" : `; poprzednia wersja pozostaje w pliku ${backupPath}`}`,
      restored,
      { cause },
    );
  }

  if (options.healthCheck !== undefined) {
    try {
      await options.healthCheck(targetPath);
    } catch (cause) {
      const restored = await restoreBackup(fs, backupPath, targetPath, windows);
      throw new ReplaceError(
        "ERR_UPDATE_HEALTH_CHECK_FAILED",
        `nowa wersja nie przeszła kontroli działania: ${describe(cause)}${restored ? "" : `; poprzednia wersja pozostaje w pliku ${backupPath}`}`,
        restored,
        { cause },
      );
    }
  }
  return { backupPath };
}

/**
 * Tworzy kontrolę działania nowej wersji: uruchamia plik z argumentem `--version` i wymaga
 * kodu zakończenia zero oraz obecności oczekiwanej wersji w standardowym wyjściu.
 *
 * @param expectedVersion Wersja, którą plik ma zgłosić.
 * @param timeoutMs Limit czasu uruchomienia w milisekundach.
 * @returns Funkcja kontrolna odrzucająca obietnicę, gdy nowa wersja nie działa poprawnie.
 */
function createVersionHealthCheck(expectedVersion: string, timeoutMs = 15000): HealthCheck {
  return (executablePath) =>
    new Promise<void>((resolve, reject) => {
      execFile(executablePath, ["--version"], { timeout: timeoutMs, windowsHide: true }, (error, stdout) => {
        if (error !== null) {
          reject(new Error(`uruchomienie z argumentem --version nie powiodło się: ${error.message}`));
        } else if (!stdout.includes(expectedVersion)) {
          reject(new Error(`plik zgłosił inną wersję niż oczekiwana ${expectedVersion}`));
        } else {
          resolve();
        }
      });
    });
}

export { replaceExecutable, createVersionHealthCheck };
export type { ReplaceFs, ReplaceOptions, ReplaceResult, HealthCheck };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
