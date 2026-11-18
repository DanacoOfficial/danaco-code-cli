// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Blokada wyłączna między procesami oparta na pliku tworzonym z flagą `wx` i numerze PID. Blokady
// po martwych procesach są przejmowane.

import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";

/** Blokady nie udało się zdobyć w zadanym czasie; magazyn jest zajęty przez inny proces. */
class LockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LockError";
  }
}

/** Zdobyta blokada: ścieżka pliku i zwolnienie usuwające plik (powtórne jest ciche). */
interface FileLock {
  path: string;
  release(): void;
}

/** Prawa pliku blokady: tylko konto sesji. */
const LOCK_MODE = 0o600;

function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
}

function lockHolder(path: string): number {
  try {
    return Number(readFileSync(path, "utf8").trim());
  } catch {
    return 0;
  }
}

function removeLockFile(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    return;
  }
}

/**
 * Próbuje utworzyć plik blokady z własnym PID. Zwraca uchwyt albo `null`, gdy plik istnieje i
 * jego proces żyje; blokadę martwego procesu usuwa i próbuje raz jeszcze.
 */
function tryLock(path: string): FileLock | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const descriptor = openSync(path, "wx", LOCK_MODE);
      writeSync(descriptor, String(process.pid));
      closeSync(descriptor);
      let released = false;
      return {
        path,
        release() {
          if (released) return;
          released = true;
          removeLockFile(path);
        },
      };
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
      if (processAlive(lockHolder(path))) return null;
      removeLockFile(path);
    }
  }
  return null;
}

/**
 * Zdobywa blokadę, czekając do `waitMs` z odstępem `retryMs` między próbami. Czekanie jest
 * synchroniczne, bo transakcje magazynu są krótkie; przekroczenie czasu rzuca `LockError`.
 */
function acquireLock(path: string, waitMs: number, retryMs: number): FileLock {
  let waited = 0;
  for (;;) {
    const lock = tryLock(path);
    if (lock !== null) return lock;
    if (waited >= waitMs) throw new LockError("lock " + path + " is held by another process");
    Bun.sleepSync(retryMs);
    waited += retryMs;
  }
}

export { LockError, acquireLock, tryLock, processAlive };
export type { FileLock };
