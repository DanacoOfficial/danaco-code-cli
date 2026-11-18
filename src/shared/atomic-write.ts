// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zapisu atomowego. Odpowiada za zapis pliku tak, żeby czytający widział albo starą, albo
// nową treść w całości: treść trafia do pliku tymczasowego obok celu, a potem zastępuje cel.

import { closeSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import { newId } from "./ids.ts";

// --- Opcje zapisu ---
/**
 * Opcje zapisu atomowego. `mode` to tryb dostępu nadawany plikowi tymczasowemu przy utworzeniu,
 * domyślnie 0o600. `temporary` to gotowa ścieżka pliku tymczasowego; bez niej nazwa jest losowa.
 */
interface AtomicWriteOptions {
  mode?: number;
  temporary?: string;
}

/** Tryb dostępu używany, gdy wywołujący go nie poda: odczyt i zapis tylko dla właściciela. */
const DEFAULT_MODE = 0o600;

/** Największa liczba prób wylosowania wolnej nazwy pliku tymczasowego. */
const NAME_ATTEMPTS = 5;

// --- Plik tymczasowy ---
/** Sprawdza, czy błąd systemu plików ma podany kod, np. `EEXIST`. */
function hasCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}

/** Zapisuje tekst do nowo otwartego pliku tymczasowego i zamyka go także przy błędzie zapisu. */
async function writeTemporary(path: string, flag: string, mode: number, text: string): Promise<void> {
  const handle = await open(path, flag, mode);
  try {
    await handle.writeFile(text, "utf8");
  } finally {
    await handle.close();
  }
}

/**
 * Tworzy plik tymczasowy z treścią i zwraca jego ścieżkę. Nazwa podana przez wywołującego jest
 * nadpisywana; nazwa losowa jest tworzona wyłącznie, a przy kolizji losowana ponownie.
 */
async function createTemporary(target: string, text: string, options: AtomicWriteOptions): Promise<string> {
  const mode = options.mode ?? DEFAULT_MODE;
  if (options.temporary !== undefined) {
    await writeTemporary(options.temporary, "w", mode, text);
    return options.temporary;
  }
  for (let attempt = 1; ; attempt++) {
    const path = `${target}.tmp.${process.pid}.${newId("")}`;
    try {
      await writeTemporary(path, "wx", mode, text);
      return path;
    } catch (error) {
      if (!hasCode(error, "EEXIST") || attempt >= NAME_ATTEMPTS) throw error;
    }
  }
}

// --- Zapis atomowy ---
/**
 * Zapisuje tekst UTF-8 do pliku przez plik tymczasowy i zmianę nazwy. Przy błędzie zapisu albo
 * zmiany nazwy usuwa plik tymczasowy i zgłasza pierwotny błąd; cel pozostaje wtedy bez zmian.
 */
async function writeFileAtomic(path: string, text: string, options: AtomicWriteOptions = {}): Promise<void> {
  let temporary: string | undefined = options.temporary;
  try {
    temporary = await createTemporary(path, text, options);
    await rename(temporary, path);
  } catch (error) {
    if (temporary !== undefined) await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

// --- Zapis atomowy synchroniczny ---
/** Zapisuje tekst do pliku tymczasowego bez oddawania sterowania; zamyka go także przy błędzie. */
function writeTemporarySync(path: string, flag: string, mode: number | undefined, text: string): void {
  const descriptor = mode === undefined ? openSync(path, flag) : openSync(path, flag, mode);
  try {
    writeSync(descriptor, text, null, "utf8");
  } finally {
    closeSync(descriptor);
  }
}

/** Tworzy synchronicznie plik tymczasowy z treścią; reguły nazw jak w wariancie asynchronicznym. */
function createTemporarySync(target: string, text: string, options: AtomicWriteOptions): string {
  if (options.temporary !== undefined) {
    writeTemporarySync(options.temporary, "w", options.mode, text);
    return options.temporary;
  }
  for (let attempt = 1; ; attempt++) {
    const path = `${target}.tmp.${process.pid}.${newId("")}`;
    try {
      writeTemporarySync(path, "wx", options.mode, text);
      return path;
    } catch (error) {
      if (!hasCode(error, "EEXIST") || attempt >= NAME_ATTEMPTS) throw error;
    }
  }
}

/**
 * Wariant synchroniczny zapisu atomowego, do użycia wewnątrz blokady pliku, gdzie odczyt, zmiana
 * i zapis muszą nastąpić bez przerwy. Bez podanego `mode` plik dostaje tryb domyślny procesu.
 */
function writeFileAtomicSync(path: string, text: string, options: AtomicWriteOptions = {}): void {
  let temporary: string | undefined = options.temporary;
  try {
    temporary = createTemporarySync(path, text, options);
    renameSync(temporary, path);
  } catch (error) {
    if (temporary !== undefined) {
      try {
        unlinkSync(temporary);
      } catch {
        temporary = undefined;
      }
    }
    throw error;
  }
}

export { writeFileAtomic, writeFileAtomicSync };
export type { AtomicWriteOptions };
