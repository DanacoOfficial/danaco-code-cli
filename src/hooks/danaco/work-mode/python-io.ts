// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł plików tekstowych według semantyki Pythona.

import { closeSync, openSync, readFileSync, readSync } from "node:fs";

/** Odpowiednik UnicodeDecodeError (podklasy ValueError). */
class PythonDecodeError extends Error {
  override name = "UnicodeDecodeError";
}

/** Czy błąd to OSError. */
function isOsError(failure: unknown): boolean {
  return typeof failure === "object" && failure !== null && typeof (failure as NodeJS.ErrnoException).code === "string";
}

/** Klasy wyjątków Pythona wg kodu błędu. */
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

/** Nazwa klasy wyjątku Pythona; nieznany kod daje `OSError`. */
function osErrorName(failure: unknown): string {
  const code = (failure as NodeJS.ErrnoException | null)?.code;
  return (typeof code === "string" ? OS_ERROR_NAMES[code] : undefined) ?? "OSError";
}

/** Dekodowanie ścisłe UTF-8. */
function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new PythonDecodeError("'utf-8' codec can't decode bytes");
  }
}

/** Dekodowanie z zastępowaniem błędów. */
function decodeReplace(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(bytes);
}

/** Bajty niepełnej sekwencji na końcu. */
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

/** Dekodowanie z pominięciem niepełnego końca. */
function decodeIgnoreTail(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(bytes.subarray(0, bytes.length - incompleteTail(bytes)));
}

/** Końce wierszy `\r\n` i `\r` na `\n`. */
function translateNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Wiersze jak iteracja pliku tekstowego, z `\n`. */
function universalLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  const ends = text.endsWith("\n");
  if (ends) lines.pop();
  return lines.map((line, index) => (index < lines.length - 1 || ends ? line + "\n" : line));
}

/** Wiersze pliku UTF-8. */
function readTextLines(path: string): string[] {
  return universalLines(translateNewlines(decodeUtf8(readFileSync(path))));
}

/** Pierwsze `count` punktów kodowych napisu. */
function headCodePoints(text: string, count: number): string {
  return Array.from(text).slice(0, count).join("");
}

/** Odczyt `read(count)` trybu tekstowego. */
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

/** Pierwsze `limit` wierszy pliku UTF-8 z zastępowaniem błędów (`errors="replace"`). */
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
