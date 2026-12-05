// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/atomic-write.ts
// Responsibility:   Moduł atomic-write.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/atomic-write — atomowy zapis plików tekstowych.
 *
 * Odpowiedzialność: udostępnia operacje zapisu, w których proces odczytujący plik docelowy
 * obserwuje wyłącznie jego poprzednią albo nową zawartość w całości, nigdy stan pośredni.
 * Atomowość uzyskiwana jest przez zapis zawartości do pliku tymczasowego oraz atomową zmianę
 * jego nazwy na ścieżkę docelową.
 *
 * Zależności: standardowe moduły `node:fs` oraz `node:fs/promises`; wewnętrzny moduł
 * generowania identyfikatorów `shared/ids`.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { closeSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import { newId } from "./ids.ts";

/**
 * Opcje atomowego zapisu pliku.
 *
 * @property mode Prawa dostępu nowo tworzonego pliku w notacji ósemkowej; wartością domyślną
 *   jest 0o600, co oznacza prawo odczytu i zapisu wyłącznie dla konta, do którego należy plik.
 * @property temporary Gotowa ścieżka pliku tymczasowego używanego jako bufor zapisu; przy
 *   pominięciu ścieżka tymczasowa jest wyprowadzana ze ścieżki docelowej oraz losowego
 *   identyfikatora.
 */
interface AtomicWriteOptions {
  mode?: number;
  temporary?: string;
}

const DEFAULT_MODE = 0o600;

/** Liczba prób wylosowania wolnej nazwy pliku tymczasowego. */
const NAME_ATTEMPTS = 5;

function hasCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}

async function writeTemporary(path: string, flag: string, mode: number, text: string): Promise<void> {
  const handle = await open(path, flag, mode);
  try {
    await handle.writeFile(text, "utf8");
  } finally {
    await handle.close();
  }
}

/** Tworzy plik tymczasowy; nazwa losowa jest tworzona wyłącznie, a przy kolizji losowana ponownie. */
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
      if (!hasCode(error, "EEXIST")) await unlink(path).catch(() => undefined);
      if (!hasCode(error, "EEXIST") || attempt >= NAME_ATTEMPTS) throw error;
    }
  }
}

/**
 * Zapisuje tekst do pliku w sposób atomowy w trybie asynchronicznym.
 *
 * Zawartość jest kodowana w UTF-8 i zapisywana do pliku tymczasowego, który następnie atomową
 * zmianą nazwy zastępuje plik docelowy.
 *
 * @param path Ścieżka pliku docelowego.
 * @param text Zawartość tekstowa przeznaczona do zapisania.
 * @param options Opcje zapisu; przy pominięciu stosowane są wartości domyślne.
 * @returns Obietnica spełniana po trwałym zapisaniu zawartości pod ścieżką docelową.
 * @throws Error zgłoszony przez system plików, gdy utworzenie pliku tymczasowego albo zmiana
 *   nazwy nie powiedzie się.
 * Efekty uboczne: tworzy i usuwa plik tymczasowy; po niepowodzeniu usuwa plik tymczasowy, a
 * pierwotny błąd jest zgłaszany dalej.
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

/** Usuwa plik tymczasowy, pomijając błąd. */
function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    return;
  }
}

function writeTemporarySync(path: string, flag: string, mode: number | undefined, text: string): void {
  const descriptor = mode === undefined ? openSync(path, flag) : openSync(path, flag, mode);
  try {
    writeSync(descriptor, text, null, "utf8");
  } finally {
    closeSync(descriptor);
  }
}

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
      if (!hasCode(error, "EEXIST")) removeQuietly(path);
      if (!hasCode(error, "EEXIST") || attempt >= NAME_ATTEMPTS) throw error;
    }
  }
}

/**
 * Zapisuje tekst do pliku w sposób atomowy w trybie synchronicznym.
 *
 * Wariant blokujący przeznaczony do użycia wewnątrz sekcji chronionej blokadą pliku. Przy
 * pominięciu pola `mode` obowiązują domyślne prawa dostępu procesu wynikające z maski `umask`.
 *
 * @param path Ścieżka pliku docelowego.
 * @param text Zawartość tekstowa przeznaczona do zapisania.
 * @param options Opcje zapisu; przy pominięciu stosowane są wartości domyślne.
 * @returns Nie zwraca wartości; po powrocie zawartość jest trwale zapisana pod ścieżką docelową.
 * @throws Error zgłoszony przez system plików, gdy utworzenie pliku tymczasowego albo zmiana
 *   nazwy nie powiedzie się.
 * Efekty uboczne: tworzy i usuwa plik tymczasowy; po niepowodzeniu usuwa plik tymczasowy, a
 * pierwotny błąd jest zgłaszany dalej.
 */
function writeFileAtomicSync(path: string, text: string, options: AtomicWriteOptions = {}): void {
  let temporary: string | undefined = options.temporary;
  try {
    temporary = createTemporarySync(path, text, options);
    renameSync(temporary, path);
  } catch (error) {
    if (temporary !== undefined) removeQuietly(temporary);
    throw error;
  }
}

export { writeFileAtomic, writeFileAtomicSync };
export type { AtomicWriteOptions };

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
