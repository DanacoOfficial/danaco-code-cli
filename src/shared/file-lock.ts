// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wyłączny dostęp do pliku stanu między procesami przez `flock` na pliku `.lock` (poza Windows).

import { dlopen, FFIType } from "bun:ffi";
import { closeSync, openSync } from "node:fs";

/** Wynik próby blokady bez czekania. */
type TryLockResult<T> = { ok: true; value: T } | { ok: false };

/** `tryExclusive` przy zajętej blokadzie zwraca odmowę bez wykonania czynności. */
interface FileLock {
  exclusive<T>(lockPath: string, action: () => T): T;
  tryExclusive<T>(lockPath: string, action: () => T): TryLockResult<T>;
}

/** Operacje `flock`: blokada wyłączna, tryb bez czekania i zwolnienie. */
const LOCK_EXCLUSIVE = 2;
const LOCK_NON_BLOCKING = 4;
const LOCK_RELEASE = 8;

const LIBRARY_NAMES: readonly string[] = ["libc.so.6", "libc.musl-x86_64.so.1", "libc.so"];

type Flock = (descriptor: number, operation: number) => number;

let cachedFlock: Flock | null | undefined;

function systemFlock(): Flock | null {
  if (cachedFlock !== undefined) return cachedFlock;
  cachedFlock = null;
  for (const name of LIBRARY_NAMES) {
    try {
      const library = dlopen(name, { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } });
      cachedFlock = (descriptor, operation) => library.symbols.flock(descriptor, operation);
      break;
    } catch {
      continue;
    }
  }
  return cachedFlock;
}

function fileLockAvailable(): boolean {
  return systemFlock() !== null;
}

/** `flock` na czas czynności, zwolnienie także po błędzie; bez `flock` czynność działa bez blokady. */
const flockFileLock: FileLock = {
  exclusive<T>(lockPath: string, action: () => T): T {
    const flock = systemFlock();
    const descriptor = openSync(lockPath, "a");
    try {
      if (flock !== null) flock(descriptor, LOCK_EXCLUSIVE);
      try {
        return action();
      } finally {
        if (flock !== null) flock(descriptor, LOCK_RELEASE);
      }
    } finally {
      closeSync(descriptor);
    }
  },
  tryExclusive<T>(lockPath: string, action: () => T): TryLockResult<T> {
    const flock = systemFlock();
    const descriptor = openSync(lockPath, "a");
    try {
      if (flock !== null && flock(descriptor, LOCK_EXCLUSIVE + LOCK_NON_BLOCKING) !== 0) return { ok: false };
      try {
        return { ok: true, value: action() };
      } finally {
        if (flock !== null) flock(descriptor, LOCK_RELEASE);
      }
    } finally {
      closeSync(descriptor);
    }
  },
};

export { fileLockAvailable, flockFileLock };
export type { FileLock, TryLockResult };
