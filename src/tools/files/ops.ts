// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł operacji na plikach podsystemu files. Odpowiada za skan pliku (sha256, końce wierszy,
// BOM), wykrywanie typu (tekst, binarka, obraz, PDF, notatnik), dekodowanie znanych kodowań,
// podział na wiersze, zakresy, numerowanie i odczyt plików pomocniczych.

import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync, readSync, readlinkSync } from "node:fs";
import { constants } from "node:fs";

// --- Skan pliku: sha256, końce wierszy, początek do wykrycia typu ---
/** Wynik jednego przebiegu po pliku zwykłym. */
interface FileScan {
  sha256: string;
  size: number;
  mtime: number;
  mtimeNs: bigint;
  head: Uint8Array;
  eol: string;
  lines: number;
  crlf: number;
  lf: number;
  cr: number;
}

/** Ścieżka wskazuje obiekt inny niż plik zwykły (potok, urządzenie, gniazdo, katalog). */
class NotRegularFileError extends Error {
  /** Tworzy błąd dla wskazanej ścieżki. */
  constructor(path: string) {
    super("not a regular file: " + path);
    this.name = "NotRegularFileError";
  }
}

/** Rozmiar porcji odczytu przy skanowaniu. */
const CHUNK = 1024 * 1024;

/** Nazwa stylu końców wierszy z liczników: `none`, jeden rodzaj albo `mixed`. */
function eolName(crlf: number, lf: number, cr: number): string {
  const kinds = [["crlf", crlf], ["lf", lf], ["cr", cr]].filter(([, count]) => (count as number) > 0).map(([name]) => name as string);
  return kinds.length === 0 ? "none" : kinds.length === 1 ? kinds[0]! : "mixed";
}

/** Czas Unix (sekundy) jako ISO UTC bez ułamków. */
function isoUtc(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Ścieżka pliku otwartego pod deskryptorem (`/proc/self/fd`); pusty napis, gdy niedostępna. */
function openedPath(descriptor: number): string {
  try {
    return readlinkSync("/proc/self/fd/" + descriptor).replace(/ \(deleted\)$/, "");
  } catch {
    return "";
  }
}

/**
 * Otwiera plik zwykły do odczytu bez blokowania na potokach i bez podążania za dowiązaniem
 * w ostatnim członie; `verify` dostaje ścieżkę faktycznie otwartego pliku (ochrona przed podmianą).
 */
function openRegular(path: string, verify?: (actual: string) => void): number {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(descriptor).isFile()) throw new NotRegularFileError(path);
    if (verify !== undefined) {
      const actual = openedPath(descriptor);
      if (actual !== "") verify(actual);
    }
    return descriptor;
  } catch (failure) {
    closeSync(descriptor);
    throw failure;
  }
}

/** Czyta cały plik zwykły przez `openRegular`; zwraca bajty. */
function readRegular(path: string, verify?: (actual: string) => void): Uint8Array {
  const descriptor = openRegular(path, verify);
  try {
    const size = fstatSync(descriptor).size;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const got = readSync(descriptor, buffer, offset, size - offset, offset);
      if (got <= 0) break;
      offset += got;
    }
    return buffer.subarray(0, offset);
  } finally {
    closeSync(descriptor);
  }
}

/** Jeden przebieg po pliku zwykłym: sha256, rozmiar, mtime, liczniki końców wierszy i początek. */
function scanFile(path: string, headBytes: number, verify?: (actual: string) => void): FileScan {
  const descriptor = openRegular(path, verify);
  try {
    const info = fstatSync(descriptor, { bigint: true });
    const digest = createHash("sha256");
    let crlf = 0;
    let lf = 0;
    let cr = 0;
    let size = 0;
    let previousCr = false;
    let head: Uint8Array = new Uint8Array();
    let last = -1;
    const buffer = Buffer.alloc(CHUNK);
    for (;;) {
      const got = readSync(descriptor, buffer, 0, CHUNK, null);
      if (got <= 0) break;
      const chunk = buffer.subarray(0, got);
      if (head.length === 0) head = Uint8Array.from(chunk.subarray(0, headBytes));
      digest.update(chunk);
      size += got;
      let inside = 0;
      let newlines = 0;
      let carriage = 0;
      for (let index = 0; index < got; index++) {
        const byte = chunk[index]!;
        if (byte === 10) {
          newlines++;
          if (index > 0 && chunk[index - 1] === 13) inside++;
        } else if (byte === 13) carriage++;
      }
      const across = previousCr && chunk[0] === 10 ? 1 : 0;
      crlf += inside + across;
      lf += newlines - inside - across;
      cr += carriage - inside - across;
      previousCr = chunk[got - 1] === 13;
      last = chunk[got - 1]!;
    }
    const endsNewline = size > 0 && (last === 10 || last === 13);
    const lines = crlf + lf + cr + (endsNewline || size === 0 ? 0 : 1);
    return { sha256: digest.digest("hex"), size, mtime: Number(info.mtimeNs) / 1e9, mtimeNs: info.mtimeNs, head, eol: eolName(crlf, lf, cr), lines, crlf, lf, cr };
  } finally {
    closeSync(descriptor);
  }
}

// --- Wykrywanie typu i kodowania ---
/** Znaczniki BOM: bajty, nazwa dekodera i nazwa kodowania w wyniku. */
const BOMS: [number[], string, string][] = [
  [[0xff, 0xfe, 0x00, 0x00], "utf-32le", "utf-32le"],
  [[0x00, 0x00, 0xfe, 0xff], "utf-32be", "utf-32be"],
  [[0xef, 0xbb, 0xbf], "utf-8", "utf-8"],
  [[0xff, 0xfe], "utf-16le", "utf-16le"],
  [[0xfe, 0xff], "utf-16be", "utf-16be"],
];

/** `[dekoder, nazwa kodowania, długość BOM]` dla początku pliku; puste nazwy, gdy brak BOM. */
function detectByteOrderMark(head: Uint8Array): [string, string, number] {
  for (const [mark, codec, name] of BOMS) if (mark.every((byte, index) => head[index] === byte)) return [codec, name, mark.length];
  return ["", "", 0];
}

/** Czy początek pliku wygląda na dane binarne (bajt zerowy albo nadmiar znaków sterujących). */
function looksBinary(head: Uint8Array): boolean {
  const [codec] = detectByteOrderMark(head);
  if (codec.startsWith("utf-16") || codec.startsWith("utf-32")) return false;
  if (head.includes(0)) return true;
  if (head.length === 0) return false;
  let odd = 0;
  for (const byte of head) if (byte < 9 || (byte > 13 && byte < 32 && byte !== 27)) odd++;
  return odd / head.length > 0.3;
}

/** Sygnatury plików binarnych z opisem do komunikatu błędu. */
const BINARY_SIGNATURES: [number[], string][] = [
  [[0x50, 0x4b, 0x03, 0x04], "ZIP archive or packed document"], [[0x1f, 0x8b], "gzip archive"], [[0x7f, 0x45, 0x4c, 0x46], "ELF executable"],
  [[...Buffer.from("SQLite format 3")], "SQLite database"], [[0x42, 0x5a, 0x68], "bzip2 archive"], [[0xfd, 0x37, 0x7a, 0x58, 0x5a], "xz archive"],
  [[0x37, 0x7a, 0xbc, 0xaf], "7z archive"], [[...Buffer.from("OggS")], "Ogg audio"], [[...Buffer.from("ID3")], "MP3 audio"], [[...Buffer.from("fLaC")], "FLAC audio"],
];

/** Typy MIME obrazów obsługiwanych bez konwersji. */
const IMAGE_MIME: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
/** Typy MIME obrazów wymagających konwersji. */
const CONVERTIBLE: Record<string, string> = { bmp: "image/bmp", tiff: "image/tiff", ico: "image/x-icon" };

/** Czy początek bajtów zaczyna się od podanej sekwencji. */
function startsWith(head: Uint8Array, prefix: number[] | string, at = 0): boolean {
  const bytes = typeof prefix === "string" ? [...Buffer.from(prefix, "latin1")] : prefix;
  return bytes.every((byte, index) => head[at + index] === byte);
}

/**
 * Typ MIME obrazu rozpoznany po sygnaturze (BMP i ICO także po rozszerzeniu); pusty, gdy nie obraz.
 */
function imageMime(path: string, head: Uint8Array): string {
  const lowered = path.toLowerCase();
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return IMAGE_MIME["png"]!;
  if (startsWith(head, [0xff, 0xd8, 0xff])) return IMAGE_MIME["jpeg"]!;
  if (startsWith(head, "GIF87a") || startsWith(head, "GIF89a")) return IMAGE_MIME["gif"]!;
  if (startsWith(head, "RIFF") && startsWith(head, "WEBP", 8)) return IMAGE_MIME["webp"]!;
  if (startsWith(head, "BM") && head.length > 14 && lowered.endsWith(".bmp")) return CONVERTIBLE["bmp"]!;
  if (startsWith(head, "II*\0") || startsWith(head, "MM\0*")) return CONVERTIBLE["tiff"]!;
  if (startsWith(head, [0, 0, 1, 0]) && lowered.endsWith(".ico")) return CONVERTIBLE["ico"]!;
  return "";
}

/** Rodzaj pliku i szczegół: image+mime, pdf, notebook, binary+opis, text. */
function classify(path: string, head: Uint8Array): [string, string] {
  const mime = imageMime(path, head);
  if (mime !== "") return ["image", mime];
  let skip = 0;
  while (skip < head.length && (head[skip] === 32 || head[skip] === 9 || head[skip] === 10 || head[skip] === 13)) skip++;
  if (startsWith(head, "%PDF-", skip)) return ["pdf", ""];
  if (path.toLowerCase().endsWith(".ipynb") && !looksBinary(head)) return ["notebook", ""];
  if (looksBinary(head)) return ["binary", BINARY_SIGNATURES.find(([magic]) => startsWith(head, magic))?.[1] ?? "binary data"];
  return ["text", ""];
}

/** Nazwy kodowań akceptowane przez dekoder: alias → nazwa TextDecoder. */
const CODEC_ALIASES: Record<string, string> = {
  "utf-8": "utf-8", utf8: "utf-8", "utf-8-sig": "utf-8", cp1250: "windows-1250", "windows-1250": "windows-1250",
  "iso-8859-2": "iso-8859-2", latin2: "iso-8859-2", "iso8859-2": "iso-8859-2", "utf-16": "utf-16le", "utf-16le": "utf-16le",
  "utf-16-le": "utf-16le", "utf-16be": "utf-16be", "utf-16-be": "utf-16be", latin1: "latin1", "iso-8859-1": "latin1", cp1252: "windows-1252",
  "windows-1252": "windows-1252", ascii: "ascii",
};

/** Dekoder dla nazwy kodowania; nieznana nazwa rzuca `RangeError`. */
function decoderFor(name: string, fatal: boolean): TextDecoder {
  const alias = CODEC_ALIASES[name.toLowerCase().replace(/_/g, "-")];
  if (alias === undefined) throw new RangeError("unknown encoding " + name);
  return new TextDecoder(alias as ConstructorParameters<typeof TextDecoder>[0], { fatal, ignoreBOM: true });
}

/** Dekoduje UTF-32 (nieobsługiwane przez TextDecoder) ręcznie. */
function decodeUtf32(raw: Uint8Array, little: boolean): string {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength - (raw.byteLength % 4));
  let out = "";
  for (let index = 0; index < view.byteLength; index += 4) {
    const point = view.getUint32(index, little);
    out += point <= 0x10ffff ? String.fromCodePoint(point) : "�";
  }
  return out;
}

/**
 * Dekoduje bajty: jawne `encoding` ma pierwszeństwo (błędne bajty → U+FFFD); inaczej BOM, potem
 * kolejne kodowania z `fallback`. Zwraca `[tekst, nazwa kodowania, czy był BOM]`.
 */
function decodeBytes(raw: Uint8Array, encoding: string, fallback: readonly string[]): [string, string, boolean] {
  const [codec, name, length] = detectByteOrderMark(raw.subarray(0, 4));
  if (codec !== "" && encoding === "") {
    const body = raw.subarray(length);
    if (codec.startsWith("utf-32")) return [decodeUtf32(body, codec === "utf-32le"), name, true];
    return [decoderFor(codec, false).decode(body), name, true];
  }
  if (encoding !== "") {
    const decoder = decoderFor(encoding, false);
    const text = decoder.decode(raw);
    const utf8 = ["utf-8", "utf8"].includes(encoding.toLowerCase().replace(/_/g, "-"));
    return [utf8 ? text.replace(/^﻿/, "") : text, encoding.toLowerCase(), codec !== ""];
  }
  for (const candidate of fallback) {
    try {
      return [decoderFor(candidate, true).decode(raw), candidate.toLowerCase(), false];
    } catch {
      continue;
    }
  }
  return [new TextDecoder("utf-8", { ignoreBOM: true }).decode(raw), "utf-8", false];
}

/** Nazwa kodowania na podstawie początku pliku (BOM, UTF-8, potem kodowania zapasowe). */
function guessEncoding(head: Uint8Array, fallback: readonly string[]): string {
  const [, name] = detectByteOrderMark(head);
  if (name !== "") return name;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head);
    return "utf-8";
  } catch {
    const trimmed = head.subarray(0, Math.max(0, head.length - 3));
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(trimmed);
      return "utf-8";
    } catch {
      return decodeBytes(head, "", fallback)[1];
    }
  }
}

// --- Wiersze, zakresy, numerowanie ---
/**
 * Wiersze tekstu bez końców (`\n`, `\r\n`, samotne `\r`); bez pustego wiersza po ostatnim końcu.
 */
function splitLines(text: string): string[] {
  const unified = text.includes("\r") ? text.replace(/\r\n/g, "\n").replace(/\r/g, "\n") : text;
  const lines = unified.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Obcina wiersz do `maxColumns` znaków ze znacznikiem liczby pominiętych znaków. */
function truncateLine(line: string, maxColumns: number): string {
  if (maxColumns > 0 && line.length > maxColumns) return line.slice(0, maxColumns) + "…[+" + (line.length - maxColumns) + " chars]";
  return line;
}

/** Wiersze `<numer>\t<tekst>` albo sam tekst, z opcjonalnym wcięciem. */
function numberLines(numbered: readonly [number, string][], numbers: boolean, indent = ""): string[] {
  return numbered.map(([number, text]) => (numbers ? indent + number + "\t" + text : indent + text));
}

/** Scala posortowane zakresy `[od, do]` (sąsiadujące łączy). */
function mergeRanges(ranges: [number, number][]): [number, number][] {
  const merged: [number, number][] = [];
  for (const [low, high] of [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = merged[merged.length - 1];
    if (last !== undefined && low <= last[1] + 1) last[1] = Math.max(last[1], high);
    else merged.push([low, high]);
  }
  return merged;
}

/**
 * Sprawdza listę `[od, do]` (od 1, włącznie) i zwraca zakresy przycięte do pliku; błąd to `Error`.
 */
function parseRanges(ranges: unknown, total: number, maximum: number): [number, number][] {
  if (!Array.isArray(ranges) || ranges.length === 0) throw new Error("field ranges must be a non-empty list of [from, to] pairs");
  if (ranges.length > maximum) throw new Error("field ranges accepts at most " + maximum + " ranges; " + ranges.length + " given");
  const result: [number, number][] = [];
  for (const item of ranges as unknown[]) {
    if (!Array.isArray(item) || item.length !== 2 || !item.every((x) => Number.isInteger(x)))
      throw new Error("each range in ranges must be a pair of integers [from, to], e.g. [10, 40]");
    const [low, high] = item as [number, number];
    if (low < 1 || high < low) throw new Error("range [" + low + ", " + high + "] is invalid: 1 <= from <= to required");
    if (low > total) continue;
    result.push([low, Math.min(high, total)]);
  }
  return mergeRanges(result);
}

/** Zakresy wokół wierszy pasujących do wyrażenia oraz liczba trafień; złe wyrażenie to `Error`. */
function aroundRanges(lines: readonly string[], pattern: string, context: number, maximumMatches: number): [[number, number][], number] {
  let expression: RegExp;
  try {
    expression = new RegExp(pattern);
  } catch (failure) {
    throw new Error("expression around.pattern is invalid: " + (failure instanceof Error ? failure.message : String(failure)));
  }
  const hits: number[] = [];
  lines.forEach((line, index) => {
    if (expression.test(line)) hits.push(index + 1);
  });
  const ranges = hits.slice(0, maximumMatches).map((n): [number, number] => [Math.max(1, n - context), Math.min(lines.length, n + context)]);
  return [mergeRanges(ranges), hits.length];
}

/** Strony PDF ze specyfikacji `3`, `1-5`, `2,5-7` w granicach dokumentu; błąd to `Error`. */
function parsePages(spec: string, total: number, maximum: number): number[] {
  const pages = new Set<number>();
  for (const part of spec.trim().split(/\s*,\s*/)) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (match === null) throw new Error("field pages has an invalid form " + JSON.stringify(spec) + "; examples: 3, 1-5, 2,5-7");
    const low = Number(match[1]);
    const high = Number(match[2] ?? match[1]);
    if (low < 1 || high < low) throw new Error("page range " + part + " is invalid");
    for (let page = low; page <= Math.min(high, total); page++) pages.add(page);
  }
  if (pages.size === 0) throw new Error("document has " + total + " pages; pages points outside the document");
  const result = [...pages].sort((a, b) => a - b);
  if (result.length > maximum) throw new Error("one call reads at most " + maximum + " PDF pages; pages selects " + result.length);
  return result;
}

// --- Pliki pomocnicze ---
/** Zwraca cały plik jako bajty bez kontroli typu (pliki pomocnicze podsystemu). */
function readAllBytes(path: string): Uint8Array {
  return readFileSync(path);
}

export {
  NotRegularFileError, CODEC_ALIASES, IMAGE_MIME, CONVERTIBLE, aroundRanges, classify, decodeBytes, decoderFor, detectByteOrderMark,
  eolName, guessEncoding, isoUtc, looksBinary, mergeRanges, numberLines, openRegular, parsePages, parseRanges, readAllBytes, readRegular,
  scanFile, splitLines, truncateLine,
};
export type { FileScan };
