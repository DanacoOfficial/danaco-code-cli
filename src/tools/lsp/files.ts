// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odczyt zwykłych plików źródłowych.

import * as fs from "node:fs";

/** Czy ścieżka jest zwykłym plikiem do `limit` bajtów. */
function isRegular(filePath: string, limit: number): boolean {
  try {
    const info = fs.statSync(filePath);
    return info.isFile() && info.size <= limit;
  } catch {
    return false;
  }
}

/** Treść zwykłego pliku do `limit` bajtów albo `null`; nie blokuje się na FIFO. */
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
