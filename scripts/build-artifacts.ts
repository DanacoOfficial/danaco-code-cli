// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0
// Moduł: build-artifacts (narzędzia budowy plików wykonywalnych).
// Odpowiedzialność: moduł rozpoznaje format pliku wykonywalnego po nagłówku (ELF, Mach-O, PE), porównuje
//   go z formatem oczekiwanym dla celu kompilacji, wylicza sumę SHA-256 artefaktu oraz zapisuje sumy
//   kontrolne obok artefaktów i w zbiorczym pliku SHA256SUMS.
// Zależności: moduły node:crypto i node:fs.
// Autor: Danaco Official — Danaco Agent.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

/** Rozpoznany format pliku wykonywalnego. */
type BinaryFormat = "elf" | "macho" | "pe" | "unknown";

/** Opis zbudowanego artefaktu: położenie, rozmiar, suma kontrolna i wynik kontroli formatu. */
interface ArtifactReport {
  readonly file: string;
  readonly bunTarget: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly format: BinaryFormat;
  readonly expected: BinaryFormat;
  readonly formatOk: boolean;
}

const MACHO_MAGIC: readonly (readonly number[])[] = [
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xfe, 0xed, 0xfa, 0xce],
  [0xca, 0xfe, 0xba, 0xbe],
];

function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((value, index) => bytes[index] === value);
}

/**
 * Rozpoznaje format pliku wykonywalnego po jego nagłówku.
 *
 * @param bytes Początkowa zawartość pliku; do rozpoznania PE potrzebne jest co najmniej 1024 bajtów.
 * @returns Rozpoznany format albo `unknown`, gdy nagłówek nie odpowiada żadnemu ze znanych formatów.
 */
function detectBinaryFormat(bytes: Uint8Array): BinaryFormat {
  if (startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46])) return "elf";
  if (MACHO_MAGIC.some((magic) => startsWith(bytes, magic))) return "macho";
  if (bytes[0] === 0x4d && bytes[1] === 0x5a && bytes.length >= 0x40) {
    const offset = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0x3c, true);
    if (offset + 4 <= bytes.length && startsWith(bytes.subarray(offset), [0x50, 0x45, 0, 0])) return "pe";
  }
  return "unknown";
}

/**
 * Wyznacza format pliku wykonywalnego oczekiwany dla celu kompilacji.
 *
 * @param bunTarget Nazwa celu w postaci akceptowanej przez kompilator, na przykład `bun-linux-x64`.
 * @returns Format oczekiwany dla systemu operacyjnego celu.
 */
function expectedFormat(bunTarget: string): BinaryFormat {
  if (bunTarget.includes("windows")) return "pe";
  if (bunTarget.includes("darwin")) return "macho";
  return "elf";
}

/**
 * Wylicza sumę SHA-256 zawartości w zapisie szesnastkowym.
 *
 * @param bytes Zawartość artefaktu.
 * @returns Skrót SHA-256 małymi literami.
 */
function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Opisuje zbudowany artefakt: odczytuje plik, wylicza sumę SHA-256 i porównuje format z oczekiwanym.
 *
 * @param file Ścieżka zbudowanego pliku.
 * @param bunTarget Cel kompilacji, z którego plik powstał.
 * @returns Raport artefaktu.
 */
function describeArtifact(file: string, bunTarget: string): ArtifactReport {
  const bytes = new Uint8Array(readFileSync(file));
  const format = detectBinaryFormat(bytes);
  const expected = expectedFormat(bunTarget);
  return { file, bunTarget, sizeBytes: bytes.length, sha256: sha256Hex(bytes), format, expected, formatOk: format === expected };
}

/**
 * Zapisuje sumy kontrolne artefaktów: plik `<artefakt>.sha256` obok każdego artefaktu oraz zbiorczy
 * plik SHA256SUMS w katalogu wyjściowym, w formacie zgodnym z poleceniem `sha256sum --check`.
 *
 * @param directory Katalog wyjściowy budowy.
 * @param reports Raporty artefaktów zbudowanych w katalogu.
 * @returns Ścieżka zbiorczego pliku sum kontrolnych.
 */
function writeChecksums(directory: string, reports: readonly ArtifactReport[]): string {
  for (const report of reports) {
    writeFileSync(`${report.file}.sha256`, `${report.sha256}  ${basename(report.file)}\n`);
  }
  const summary = join(directory, "SHA256SUMS");
  writeFileSync(summary, reports.map((report) => `${report.sha256}  ${basename(report.file)}\n`).join(""));
  return summary;
}

export { detectBinaryFormat, expectedFormat, sha256Hex, describeArtifact, writeChecksums };
export type { ArtifactReport, BinaryFormat };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
