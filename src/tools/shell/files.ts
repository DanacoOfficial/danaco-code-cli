// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł plików zadań. Odpowiada za zapis atomowy, odczyt JSON, rozmiar i wiersze plików,
// odczyt strumieni wyjścia od przesunięcia (pełne wiersze), kursor przyrostowy oraz sprawdzanie,
// czy proces o danym PID nadal żyje.

import fs from "node:fs";
import path from "node:path";
import { collapseCr, stripAnsi } from "./text.ts";

// --- Zapis i odczyt plików pomocniczych ---
/**
 * Zapis atomowy: plik tymczasowy w tym samym katalogu i `rename`; po błędzie plik tymczasowy jest
 * usuwany, a błąd rzucany dalej. Prawa domyślnie 0600.
 */
function atomicWrite(filePath: string, text: string, mode = 0o600): void {
  const tmp = filePath + ".tmp" + process.pid + "." + Math.floor(Math.random() * 1e9);
  try {
    fs.writeFileSync(tmp, text, { encoding: "utf-8", mode });
    fs.renameSync(tmp, filePath);
  } catch (failure) {
    fs.rmSync(tmp, { force: true });
    throw failure;
  }
}

/** Zapisuje obiekt jako JSON atomowo. */
function writeJson(filePath: string, data: Record<string, unknown>, mode = 0o600): void {
  atomicWrite(filePath, JSON.stringify(data), mode);
}

/** Czyta obiekt JSON; brak pliku, błąd składni albo wartość niebędąca obiektem daje `null`. */
function readJson(filePath: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(fs.readFileSync(filePath, "utf-8"));
    return typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Bezpieczna nazwa katalogu sesji: znaki spoza `[A-Za-z0-9._-]` zamienione na `_`, do 80 znaków.
 */
function safeName(value: string): string {
  const cleaned = (value ?? "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80).replace(/^\.+|\.+$/g, "");
  return cleaned === "" ? "session" : cleaned;
}

/** Rozmiar pliku w bajtach; brak pliku daje 0. */
function fileSize(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

/** Czas zmiany pliku w milisekundach od epoki; brak pliku daje 0. */
function fileMtime(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

/** Liczy znaki nowego wiersza w zakresie bajtów `[start, end)`; brak pliku daje 0. */
function countNewlines(filePath: string, start = 0, end?: number): number {
  let total = 0;
  let handle: number | undefined;
  try {
    handle = fs.openSync(filePath, "r");
    const buffer = Buffer.alloc(1 << 20);
    let position = start;
    let remaining = end === undefined ? Number.POSITIVE_INFINITY : Math.max(0, end - start);
    while (remaining > 0) {
      const read = fs.readSync(handle, buffer, 0, Math.min(buffer.length, remaining), position);
      if (read === 0) break;
      for (let i = 0; i < read; i++) if (buffer[i] === 10) total++;
      position += read;
      remaining -= read;
    }
  } catch {
    return 0;
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
  return total;
}

/** Liczba wierszy pliku; ostatni wiersz bez `\n` też się liczy; pusty plik daje 0. */
function fileLines(filePath: string): number {
  const size = fileSize(filePath);
  if (size === 0) return 0;
  let last = 10;
  try {
    const handle = fs.openSync(filePath, "r");
    const buffer = Buffer.alloc(1);
    fs.readSync(handle, buffer, 0, 1, size - 1);
    fs.closeSync(handle);
    last = buffer[0] ?? 10;
  } catch {
    last = 10;
  }
  return countNewlines(filePath) + (last === 10 ? 0 : 1);
}

/** Czyta `length` bajtów od `offset`; błąd odczytu daje pusty bufor. */
function readBytes(filePath: string, offset: number, length: number): Buffer {
  if (length <= 0) return Buffer.alloc(0);
  let handle: number | undefined;
  try {
    handle = fs.openSync(filePath, "r");
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(handle, buffer, 0, length, offset);
    return buffer.subarray(0, read);
  } catch {
    return Buffer.alloc(0);
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}

// --- Odczyt strumieni od przesunięcia ---
/** Porcja odczytu: tekst i nowe przesunięcie w bajtach. */
interface Chunk {
  text: string;
  offset: number;
}

/**
 * Odczyt od `offset` do `limitBytes`: przy trwającym zadaniu (`final=false`) kończy na ostatnim
 * pełnym wierszu, a bez żadnego `\n` poniżej limitu nie zwraca nic, aby niedokończony wiersz
 * trafił do następnego odczytu.
 */
function readChunk(filePath: string, offset: number, limitBytes: number, final: boolean): Chunk {
  const size = fileSize(filePath);
  if (offset >= size) return { text: "", offset: size };
  let data = readBytes(filePath, offset, Math.min(limitBytes, size - offset));
  if (data.length === 0) return { text: "", offset };
  if (!final && data[data.length - 1] !== 10) {
    const cut = data.lastIndexOf(10);
    if (cut >= 0) data = data.subarray(0, cut + 1);
    else if (data.length < limitBytes) return { text: "", offset };
  }
  return { text: data.toString("utf-8"), offset: offset + data.length };
}

/** Okno odczytu: tekst, nowe przesunięcie i liczba pominiętych wierszy środka. */
interface Window extends Chunk {
  skipped: number;
}

/**
 * Jak `readChunk`, ale przy wyjściu większym niż `cap` zwraca początek (`head` bajtów) i koniec
 * z pominiętym środkiem i liczbą pominiętych wierszy.
 */
function readWindow(filePath: string, offset: number, final: boolean, cap: number, head: number): Window {
  const size = fileSize(filePath);
  if (size - offset <= cap) return { ...readChunk(filePath, offset, cap, final), skipped: 0 };
  const start = readChunk(filePath, offset, head, true);
  const tailStart = size - (cap - head);
  const tail = readChunk(filePath, tailStart, cap - head, final);
  let tailText = tail.text;
  if (tailText !== "" && tailStart > 0) tailText = tailText.includes("\n") ? tailText.slice(tailText.indexOf("\n") + 1) : tailText;
  return {
    text: start.text.replace(/\n+$/, "") + "\n" + tailText,
    offset: tail.offset,
    skipped: countNewlines(filePath, start.offset, tailStart),
  };
}

/** Koniec pliku (do `size` bajtów) bez sekwencji sterujących i z zwiniętymi przerysowaniami. */
function tailOf(filePath: string, size = 4096): string {
  const total = fileSize(filePath);
  const data = readBytes(filePath, Math.max(0, total - size), Math.min(size, total));
  return stripAnsi(collapseCr(data.toString("utf-8")));
}

/** Koniec pliku do przeszukania wzorcem postępu: bez ANSI, `\r` traktowany jak koniec wiersza. */
function rawTail(filePath: string, size: number): string {
  const total = fileSize(filePath);
  const data = readBytes(filePath, Math.max(0, total - size), Math.min(size, total));
  return stripAnsi(data.toString("utf-8")).replace(/\r/g, "\n");
}

// --- Kursor odczytu przyrostowego ---
/** Parsuje kursor `<stdout>.<stderr>` (przesunięcia w bajtach); inna postać daje `null`. */
function parseCursor(value: string): [number, number] | null {
  const match = /^(\d+)\.(\d+)$/.exec((value ?? "").trim());
  return match === null ? null : [Number(match[1]), Number(match[2])];
}

/** Składa kursor z przesunięć obu strumieni. */
function formatCursor(stdoutOffset: number, stderrOffset: number): string {
  return stdoutOffset + "." + stderrOffset;
}

// --- Procesy ---
/** Czas startu procesu z pola 22 `/proc/<pid>/stat`; pusty napis, gdy brak procesu. */
function processStart(pid: number): string {
  try {
    const stat = fs.readFileSync("/proc/" + pid + "/stat", "utf-8");
    const fields = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/);
    return fields[19] ?? "";
  } catch {
    return "";
  }
}

/**
 * Czy proces żyje (nie jest zombie) i jest tym samym procesem (porównanie czasu startu chroni
 * przed ponownym użyciem PID); brak prawa do sygnału liczy się jako żywy.
 */
function processAlive(pid: number, start = ""): boolean {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (failure) {
    return (failure as NodeJS.ErrnoException).code === "EPERM";
  }
  let fields: string[];
  try {
    const stat = fs.readFileSync("/proc/" + pid + "/stat", "utf-8");
    fields = stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/);
  } catch {
    return true;
  }
  if (fields[0] === "Z") return false;
  return start === "" || fields.length <= 19 || fields[19] === start;
}

/** Zwraca pełną ścieżkę pliku w katalogu zadania. */
function jobFile(directory: string, name: string): string {
  return path.join(directory, name);
}

export {
  atomicWrite,
  writeJson,
  readJson,
  safeName,
  fileSize,
  fileMtime,
  countNewlines,
  fileLines,
  readChunk,
  readWindow,
  tailOf,
  rawTail,
  parseCursor,
  formatCursor,
  processStart,
  processAlive,
  jobFile,
};
export type { Chunk, Window };
