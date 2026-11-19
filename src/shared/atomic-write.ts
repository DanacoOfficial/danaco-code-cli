// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zapis atomowy: czytający widzi starą albo nową treść w całości (plik tymczasowy i zmiana nazwy).

import { closeSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import { newId } from "./ids.ts";

/** Opcje zapisu: `mode` (domyślnie 0o600) i `temporary` (gotowa ścieżka pliku tymczasowego). */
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

/** Zapisuje tekst UTF-8; przy błędzie usuwa plik tymczasowy i zgłasza pierwotny błąd. */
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

/** Wariant synchroniczny do użycia w blokadzie pliku; bez `mode` obowiązuje tryb domyślny procesu. */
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
