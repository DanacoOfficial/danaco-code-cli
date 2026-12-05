// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/file-lock.ts
// Responsibility:   Moduł file-lock.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/file-lock — międzyprocesowa blokada wyłączna pliku stanu.
 *
 * Odpowiedzialność: udostępnia wyłączny dostęp do pliku stanu między procesami za pośrednictwem
 * wywołania systemowego `flock` zakładanego na towarzyszący plik `.lock`. Mechanizm jest dostępny
 * w systemach rodziny Unix; na systemie Windows biblioteka `flock` nie jest wczytywana i chroniona
 * czynność wykonywana jest bez blokady.
 *
 * Zależności: interfejs obcych funkcji środowiska uruchomieniowego (`bun:ffi`) oraz standardowy
 * moduł `node:fs`.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { dlopen, FFIType } from "bun:ffi";
import { closeSync, openSync } from "node:fs";

/**
 * Wynik próby założenia blokady bez czekania.
 *
 * Wariant powodzenia niesie wartość zwróconą przez chronioną czynność; wariant niepowodzenia
 * oznacza, że blokada była zajęta, a czynność nie została wykonana.
 */
type TryLockResult<T> = { ok: true; value: T } | { ok: false };

/**
 * Blokada wyłączna pliku.
 *
 * Metoda `exclusive` wykonuje czynność po uzyskaniu blokady, oczekując na jej zwolnienie, gdy
 * jest zajęta. Metoda `tryExclusive` podejmuje próbę bez czekania i przy zajętej blokadzie
 * zwraca odmowę bez wykonania czynności.
 */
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

/**
 * Rozpoznaje, czy międzyprocesowa blokada pliku jest dostępna w bieżącym środowisku.
 *
 * @returns Wartość prawda, gdy biblioteka systemowa udostępnia funkcję `flock`; w przeciwnym
 *   razie fałsz.
 */
function fileLockAvailable(): boolean {
  return systemFlock() !== null;
}

/**
 * Realizacja blokady wyłącznej oparta na wywołaniu systemowym `flock`.
 *
 * Blokada obowiązuje przez czas wykonywania chronionej czynności i jest zwalniana także po
 * zgłoszeniu błędu. W środowisku bez funkcji `flock` czynność wykonywana jest bez blokady.
 *
 * Efekty uboczne: otwiera i zamyka deskryptor towarzyszącego pliku `.lock` oraz zakłada i
 * zwalnia blokadę systemową.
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

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Oprogramowanie własnościowe; użycie, zwielokrotnianie i rozpowszechnianie wyłącznie na
 * warunkach umowy licencyjnej zawartej z Danaco.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
