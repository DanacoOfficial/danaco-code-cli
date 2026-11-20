// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zapis transkryptu: dopisywanie wierszy JSON z prawami 0600 i tworzenie pliku przez plik tymczasowy.

import { closeSync, fstatSync, fsyncSync, openSync, readSync, renameSync, writeSync } from "node:fs";
import type { TranscriptEntry } from "./types.ts";

const FILE_MODE = 0o600;
const NEWLINE = 0x0a;

interface EntrySink {
  append(entries: readonly TranscriptEntry[]): void;
}

const discardSink: EntrySink = { append: () => undefined };

function writeAll(descriptor: number, text: string): void {
  const bytes = Buffer.from(text, "utf8");
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset);
}

/** Wiersz urwany przez przerwanie procesu. */
function endsInsideLine(descriptor: number): boolean {
  const size = fstatSync(descriptor).size;
  if (size === 0) return false;
  const last = Buffer.alloc(1);
  readSync(descriptor, last, 0, 1, size - 1);
  return last[0] !== NEWLINE;
}

/** Jeden zapis na wpis; plik otwierany przy każdym zapisie zachowuje zmiany wierszy w miejscu. */
class TranscriptFile implements EntrySink {
  readonly path: string;
  #checked = false;

  constructor(path: string) {
    this.path = path;
  }

  append(entries: readonly TranscriptEntry[]): void {
    if (entries.length === 0) return;
    const descriptor = openSync(this.path, "a+", FILE_MODE);
    try {
      if (!this.#checked && endsInsideLine(descriptor)) writeAll(descriptor, "\n");
      this.#checked = true;
      for (const entry of entries) writeAll(descriptor, JSON.stringify(entry) + "\n");
    } finally {
      closeSync(descriptor);
    }
  }
}

/** Plik `<ścieżka>.tmp`, `fsync` i zmiana nazwy. */
function createTranscriptFile(path: string, entries: readonly TranscriptEntry[]): void {
  const temporary = path + ".tmp";
  const descriptor = openSync(temporary, "w", FILE_MODE);
  try {
    writeAll(descriptor, entries.map((entry) => JSON.stringify(entry) + "\n").join(""));
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, path);
}

export { TranscriptFile, createTranscriptFile, discardSink };
export type { EntrySink };
