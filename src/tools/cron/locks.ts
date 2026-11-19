// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";

/** Blokada nie została zdobyta w zadanym czasie (zajmuje ją inny proces). */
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

/** Tworzy plik blokady (`wx`) z PID; daje `null`, gdy jego proces żyje; martwą blokadę przejmuje. */
function tryLock(path: string): FileLock | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const descriptor = openSync(path, "wx", LOCK_MODE);
      try {
        writeSync(descriptor, String(process.pid));
      } finally {
        closeSync(descriptor);
      }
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

/** Zdobywa blokadę, czekając synchronicznie do `waitMs`; po czasie rzuca `LockError`. */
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
