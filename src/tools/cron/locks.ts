// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł blokad plikowych podsystemu cron. Odpowiada za blokadę wyłączną między procesami oparta
// na pliku tworzonym z flagą `wx` i numerze PID, z przejmowaniem blokad po martwych procesach.

import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";

// --- Błąd blokady ---
/** Blokady nie udało się zdobyć w zadanym czasie; magazyn jest zajęty przez inny proces. */
class LockError extends Error {
  /** Tworzy błąd blokady z komunikatem. */
  constructor(message: string) {
    super(message);
    this.name = "LockError";
  }
}

// --- Uchwyt blokady ---
/** Zdobyta blokada: ścieżka pliku i zwolnienie usuwające plik (powtórne jest ciche). */
interface FileLock {
  path: string;
  release(): void;
}

/** Prawa pliku blokady: tylko konto sesji. */
const LOCK_MODE = 0o600;

/** Sprawdza, czy proces o podanym PID żyje; brak uprawnień do sygnału oznacza proces żywy. */
function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Czyta PID z pliku blokady; nieczytelny plik daje 0 (blokada porzucona). */
function lockHolder(path: string): number {
  try {
    return Number(readFileSync(path, "utf8").trim());
  } catch {
    return 0;
  }
}

/** Usuwa plik blokady; brak pliku nie jest błędem. */
function removeLockFile(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    return;
  }
}

// --- Jedna próba zdobycia blokady ---
/**
 * Próbuje utworzyć plik blokady z własnym PID. Zwraca uchwyt albo `null`, gdy plik istnieje i jego
 * proces żyje; blokadę martwego procesu usuwa i próbuje raz jeszcze.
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

// --- Zdobycie blokady z czekaniem ---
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
