// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-loops-system.
//
// Odpowiedzialność: moduł dostarcza rzeczywiste wykonanie portów pętli procesów w tle — operacje
// systemu plików, wyłączną blokadę pliku oraz uruchomienie procesu odłączonego od obsługi zdarzeń.
//
// Zależności: interfejs obcego kodu środowiska wykonawczego, biblioteki standardowe node:child_process,
// node:fs i node:path, typ Clock oraz moduły work-mode event-loops i python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { dlopen, FFIType } from "bun:ffi";
import { spawn } from "node:child_process";
import { chmodSync, closeSync, existsSync, ftruncateSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "../../../shared/clock.ts";
import { sleep } from "../../../shared/clock.ts";
import type { DetachedKind, DetachedLauncher, LockFile, LoopSystem } from "./event-loops.ts";
import type { PyDict } from "./python-value.ts";
import { pythonDumps } from "./python-value.ts";

const LOCK_EXCLUSIVE_NON_BLOCKING = 2 | 4;
const LIBRARY_NAMES: readonly string[] = ["libc.so.6", "libc.musl-x86_64.so.1", "libc.so"];

type Flock = (descriptor: number, operation: number) => number;

let cachedFlock: Flock | null | undefined;

/**
 * Wyznacza i zapamiętuje funkcję wyłącznej blokady pliku dostarczaną przez bibliotekę systemową.
 *
 * @returns Funkcja blokady pliku albo wartość null, gdy biblioteki nie udało się załadować.
 */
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

/** Otwarty do dopisywania plik blokady; bez `flock` w systemie blokada zawsze się udaje, jak w pozostałych modułach. */
function openFlockLock(path: string): LockFile {
  const descriptor = openSync(path, "a");
  const flock = systemFlock();
  let closed = false;
  return {
    path,
    tryLock: () => flock === null || flock(descriptor, LOCK_EXCLUSIVE_NON_BLOCKING) === 0,
    claim(text) {
      ftruncateSync(descriptor, 0);
      writeSync(descriptor, text);
    },
    close() {
      if (closed) return;
      closed = true;
      closeSync(descriptor);
    },
  };
}

/**
 * Odczytuje zadany zakres bajtów z pliku, począwszy od wskazanego przesunięcia.
 *
 * @param path Ścieżka pliku.
 * @param offset Przesunięcie początku odczytu w bajtach.
 * @param length Liczba bajtów do odczytania.
 * @returns Bufor odczytanych bajtów; może być krótszy, gdy plik kończy się wcześniej.
 */
function readRange(path: string, offset: number, length: number): Buffer {
  const descriptor = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    let filled = 0;
    while (filled < length) {
      const count = readSync(descriptor, buffer, filled, length - filled, offset + filled);
      if (count === 0) break;
      filled += count;
    }
    return buffer.subarray(0, filled);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Przygotowuje katalog stanu, tworząc podkatalog sesji oraz ograniczając prawa dostępu.
 *
 * @param directory Ścieżka katalogu stanu.
 * @returns Brak wartości; utworzenie katalogów i zmiana praw dostępu są efektem ubocznym.
 */
function prepareStateDirectory(directory: string): void {
  mkdirSync(join(directory, "sesje"), { recursive: true, mode: 0o700 });
  try {
    chmodSync(directory, 0o700);
  } catch {
    return;
  }
}

/**
 * Składa rzeczywistą implementację portów systemowych pętli procesów w tle.
 *
 * @param clock Zegar dostarczający czas monotoniczny oraz operację wstrzymania.
 * @returns Zestaw portów systemowych pętli procesów w tle.
 */
function realLoopSystem(clock: Clock): LoopSystem {
  return {
    monotonic: () => clock.monotonicNow() / 1000,
    sleep: (seconds) => sleep(seconds * 1000, clock),
    isFile: (path) => {
      try {
        return statSync(path).isFile();
      } catch {
        return false;
      }
    },
    fileSize: (path) => statSync(path).size,
    readRange,
    pathExists: (path) => existsSync(path),
    readText: (path) => readFileSync(path, "utf8"),
    kill: (pid, signal) => {
      process.kill(pid, signal);
    },
    openLock: openFlockLock,
    prepareStateDirectory,
  };
}

/**
 * Proces odłączony od hooka: klient czeka na zakończenie hooka, więc obserwator i procesy nadzoru nie
 * mogą być jego potomkami. Zdarzenie i identyfikator klienta trafiają do nowego procesu na wejściu standardowym.
 * Błąd uruchomienia (na przykład brak programu) odrzuca zwróconą obietnicę, a nie kończy hooka zdarzeniem `error`.
 */
function spawnDetachedLauncher(command: (kind: DetachedKind) => readonly string[]): DetachedLauncher {
  return {
    launch(kind, event: PyDict, client) {
      const [program, ...args] = command(kind);
      if (program === undefined) throw new Error("Brak polecenia uruchamiającego proces w tle");
      const child = spawn(program, args, { detached: true, stdio: ["pipe", "ignore", "ignore"] });
      return new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.once("spawn", () => {
          child.removeListener("error", reject);
          child.on("error", () => undefined);
          child.stdin.on("error", () => undefined);
          child.stdin.end(pythonDumps({ event, client }, false, false));
          child.unref();
          resolve();
        });
      });
    },
  };
}

export { realLoopSystem, openFlockLock, spawnDetachedLauncher };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
