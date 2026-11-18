// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł odczytu plików źródłowych. Odpowiada za czytanie wyłącznie zwykłych plików w granicy
// rozmiaru, bez blokowania się na potokach i urządzeniach.

import * as fs from "node:fs";

// --- Rozpoznanie zwykłego pliku ---
/** Czy ścieżka (po rozwiązaniu dowiązań) jest zwykłym plikiem nie większym niż `limit` bajtów. */
function isRegular(filePath: string, limit: number): boolean {
  try {
    const info = fs.statSync(filePath);
    return info.isFile() && info.size <= limit;
  } catch {
    return false;
  }
}

// --- Odczyt treści ---
/**
 * Zwraca treść zwykłego pliku do `limit` bajtów jako tekst UTF-8 (bajty niepoprawne są
 * zastępowane) albo `null` dla potoku, urządzenia, braku pliku i pliku zbyt dużego. Deskryptor
 * jest otwierany bez blokowania i bez przejęcia terminala, więc FIFO nie zawiesza odczytu.
 */
function readText(filePath: string, limit: number): string | null {
  let descriptor: number;
  try {
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOCTTY);
  } catch {
    return null;
  }
  try {
    const info = fs.fstatSync(descriptor);
    if (!info.isFile() || info.size > limit) return null;
    const buffer = Buffer.alloc(limit + 1);
    let total = 0;
    while (total < buffer.length) {
      const read = fs.readSync(descriptor, buffer, total, buffer.length - total, total);
      if (read === 0) break;
      total += read;
    }
    if (total > limit) return null;
    return new TextDecoder("utf-8", { fatal: false }).decode(buffer.subarray(0, total));
  } catch {
    return null;
  } finally {
    fs.closeSync(descriptor);
  }
}

export { isRegular, readText };
