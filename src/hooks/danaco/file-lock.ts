// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł blokady pliku. Odpowiada za wyłączny dostęp do pliku stanu między procesami tym samym
// mechanizmem co hooki serwera (`flock` na pliku `.lock`). Gdzie biblioteka systemowa nie ma
// `flock` (Windows), blokady między procesami nie ma i działa tylko kolejność w jednym procesie.

import { dlopen, FFIType } from "bun:ffi";
import { closeSync, openSync } from "node:fs";

// --- Kontrakt blokady i dostęp do `flock` ---
/** Wynik próby blokady bez czekania: wartość czynności albo odmowa przy zajętej blokadzie. */
type TryLockResult<T> = { ok: true; value: T } | { ok: false };

/**
 * Blokada pliku: `exclusive` czeka na wyłączny dostęp i wykonuje czynność, a `tryExclusive`
 * nie czeka i przy zajętej blokadzie od razu zwraca odmowę, nie wykonując czynności.
 */
interface FileLock {
  exclusive<T>(lockPath: string, action: () => T): T;
  tryExclusive<T>(lockPath: string, action: () => T): TryLockResult<T>;
}

/** Wartość operacji `flock`: blokada wyłączna. */
const LOCK_EXCLUSIVE = 2;

/** Wartość dodawana do operacji `flock`, żeby nie czekać na zajętą blokadę. */
const LOCK_NON_BLOCKING = 4;

/** Wartość operacji `flock`: zwolnienie blokady. */
const LOCK_RELEASE = 8;

/** Nazwy biblioteki systemowej, w których szuka się funkcji `flock`. */
const LIBRARY_NAMES: readonly string[] = ["libc.so.6", "libc.musl-x86_64.so.1", "libc.so"];

/** Funkcja `flock` biblioteki systemowej: deskryptor i operacja, wynik 0 przy powodzeniu. */
type Flock = (descriptor: number, operation: number) => number;

/** Pamięć wyniku wyszukania `flock`; `null` oznacza, że funkcja nie jest dostępna. */
let cachedFlock: Flock | null | undefined;

/** Zwraca funkcję `flock` biblioteki systemowej albo `null`, gdy żadna biblioteka jej nie ma. */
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

/** Czy blokada między procesami jest dostępna na tej platformie. */
function fileLockAvailable(): boolean {
  return systemFlock() !== null;
}

// --- Blokada wyłączna na pliku `.lock` ---
/**
 * Blokada jak w hookach serwera: plik blokady otwierany do dopisywania, `flock` wyłączny na czas
 * czynności i zwolnienie także po błędzie. Bez dostępnego `flock` czynność działa bez blokady.
 */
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
