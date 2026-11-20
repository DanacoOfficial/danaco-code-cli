// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/python-io.
//
// Odpowiedzialność: moduł realizuje odczyt plików tekstowych oraz dekodowanie UTF-8 zgodne z
// semantyką środowiska wykonawczego Python, w tym odwzorowanie wyjątków dekodowania i błędów
// systemu operacyjnego oraz ujednolicanie końców wierszy.
//
// Zależności: biblioteka standardowa node:fs.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { closeSync, openSync, readFileSync, readSync } from "node:fs";

/** Wyjątek odwzorowujący `UnicodeDecodeError`, będący podklasą rodziny `ValueError`. */
class PythonDecodeError extends Error {
  override name = "UnicodeDecodeError";
}

/**
 * Rozstrzyga, czy przekazany wyjątek reprezentuje błąd systemu operacyjnego.
 *
 * @param failure Dowolna wartość przechwycona w bloku obsługi wyjątku.
 * @returns Wartość prawda, gdy wartość jest obiektem posiadającym tekstowy kod błędu systemowego.
 */
function isOsError(failure: unknown): boolean {
  return typeof failure === "object" && failure !== null && typeof (failure as NodeJS.ErrnoException).code === "string";
}

/** Odwzorowanie kodów błędów systemu operacyjnego na nazwy odpowiadających im wyjątków Python. */
const OS_ERROR_NAMES: Readonly<Record<string, string>> = {
  ENOENT: "FileNotFoundError",
  EACCES: "PermissionError",
  EPERM: "PermissionError",
  EISDIR: "IsADirectoryError",
  ENOTDIR: "NotADirectoryError",
  EEXIST: "FileExistsError",
  ECHILD: "ChildProcessError",
  EINTR: "InterruptedError",
  EPIPE: "BrokenPipeError",
  ESRCH: "ProcessLookupError",
  ETIMEDOUT: "TimeoutError",
};

/**
 * Wyznacza nazwę wyjątku Python odpowiadającą kodowi błędu systemu operacyjnego.
 *
 * @param failure Wyjątek systemu operacyjnego albo wartość pusta.
 * @returns Nazwa wyjątku z odwzorowania, a dla nieznanego kodu nazwa `OSError`.
 */
function osErrorName(failure: unknown): string {
  const code = (failure as NodeJS.ErrnoException | null)?.code;
  return (typeof code === "string" ? OS_ERROR_NAMES[code] : undefined) ?? "OSError";
}

/**
 * Dekoduje bajty jako UTF-8 w trybie ścisłym, odrzucając niepoprawne sekwencje.
 *
 * @param bytes Bajty do zdekodowania.
 * @returns Zdekodowany tekst.
 * @throws PythonDecodeError, gdy bajty zawierają niepoprawną sekwencję UTF-8.
 */
function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new PythonDecodeError("'utf-8' codec can't decode bytes");
  }
}

/**
 * Dekoduje bajty jako UTF-8, zastępując niepoprawne sekwencje znakiem zastępczym.
 *
 * @param bytes Bajty do zdekodowania.
 * @returns Zdekodowany tekst z zastąpionymi niepoprawnymi sekwencjami.
 */
function decodeReplace(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(bytes);
}

/**
 * Wyznacza liczbę bajtów niepełnej sekwencji wielobajtowej znajdującej się na końcu bufora.
 *
 * @param bytes Bufor bajtów.
 * @returns Liczba bajtów niepełnej sekwencji końcowej albo zero, gdy sekwencja jest kompletna.
 */
function incompleteTail(bytes: Uint8Array): number {
  const limit = Math.min(3, bytes.length);
  for (let back = 1; back <= limit; back++) {
    const byte = bytes[bytes.length - back] as number;
    if ((byte & 0xc0) === 0x80) continue;
    const needed = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return needed > back ? back : 0;
  }
  return 0;
}

/**
 * Dekoduje bajty jako UTF-8, pomijając niepełną sekwencję wielobajtową na końcu bufora.
 *
 * @param bytes Bufor bajtów.
 * @returns Zdekodowany tekst bez niepełnego końca.
 */
function decodeIgnoreTail(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(bytes.subarray(0, bytes.length - incompleteTail(bytes)));
}

/**
 * Ujednolica końce wierszy, zamieniając sekwencje powrotu karetki na pojedynczy znak nowego wiersza.
 *
 * @param text Tekst wejściowy.
 * @returns Tekst z ujednoliconymi końcami wierszy.
 */
function translateNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/**
 * Dzieli tekst na wiersze zgodnie z iteracją pliku tekstowego, zachowując znaki nowego wiersza.
 *
 * @param text Tekst wejściowy.
 * @returns Tablica wierszy z zachowanymi końcowymi znakami nowego wiersza.
 */
function universalLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  const ends = text.endsWith("\n");
  if (ends) lines.pop();
  return lines.map((line, index) => (index < lines.length - 1 || ends ? line + "\n" : line));
}

/**
 * Odczytuje plik UTF-8 i dzieli jego treść na wiersze.
 *
 * @param path Ścieżka pliku.
 * @returns Tablica wierszy pliku.
 * @throws PythonDecodeError przy niepoprawnym kodowaniu oraz błąd systemu operacyjnego przy odczycie.
 */
function readTextLines(path: string): string[] {
  return universalLines(translateNewlines(decodeUtf8(readFileSync(path))));
}

/**
 * Zwraca początkowe punkty kodowe tekstu.
 *
 * @param text Tekst wejściowy.
 * @param count Liczba punktów kodowych do zwrócenia.
 * @returns Tekst złożony z początkowych punktów kodowych.
 */
function headCodePoints(text: string, count: number): string {
  return Array.from(text).slice(0, count).join("");
}

/**
 * Odczytuje określoną liczbę znaków z pliku tekstowego zgodnie z semantyką odczytu trybu tekstowego.
 *
 * @param path Ścieżka pliku.
 * @param count Liczba znaków do odczytania.
 * @returns Tekst złożony z odczytanych znaków.
 * @throws PythonDecodeError przy niepoprawnym kodowaniu UTF-8.
 */
function readChars(path: string, count: number): string {
  const descriptor = openSync(path, "r");
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const buffer = Buffer.alloc(8192);
    let text = "";
    let carry = "";
    while (Array.from(text).length < count) {
      const read = readSync(descriptor, buffer, 0, buffer.length, null);
      let piece: string;
      try {
        piece = read === 0 ? decoder.decode() : decoder.decode(buffer.subarray(0, read), { stream: true });
      } catch {
        throw new PythonDecodeError("'utf-8' codec can't decode bytes");
      }
      const joined = carry + piece;
      const held = read !== 0 && joined.endsWith("\r");
      carry = held ? "\r" : "";
      text += translateNewlines(held ? joined.slice(0, -1) : joined);
      if (read === 0) break;
    }
    return headCodePoints(text, count);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Odczytuje początkowe wiersze pliku UTF-8 z zastępowaniem niepoprawnych sekwencji znakiem
 * zastępczym.
 *
 * @param path Ścieżka pliku.
 * @param limit Największa liczba zwracanych wierszy.
 * @returns Tablica początkowych wierszy pliku.
 */
function readFirstLines(path: string, limit: number): string[] {
  const descriptor = openSync(path, "r");
  try {
    const decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });
    const buffer = Buffer.alloc(65536);
    let text = "";
    let carry = "";
    for (;;) {
      const read = readSync(descriptor, buffer, 0, buffer.length, null);
      const joined = carry + (read === 0 ? decoder.decode() : decoder.decode(buffer.subarray(0, read), { stream: true }));
      const held = read !== 0 && joined.endsWith("\r");
      carry = held ? "\r" : "";
      text += translateNewlines(held ? joined.slice(0, -1) : joined);
      if (read === 0 || text.split("\n").length > limit + 1) break;
    }
    return universalLines(text).slice(0, limit);
  } finally {
    closeSync(descriptor);
  }
}

export {
  readFirstLines,
  PythonDecodeError,
  isOsError,
  osErrorName,
  decodeUtf8,
  decodeReplace,
  decodeIgnoreTail,
  translateNewlines,
  universalLines,
  readTextLines,
  readChars,
  headCodePoints,
};

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
