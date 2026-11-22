// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: update/version.
// Odpowiedzialność: wyznacza wersję bieżącego wydania Code CLI oraz porównuje wersje zapisane w
//   notacji Semantic Versioning 2.0.0 wraz z identyfikatorami wersji wstępnej.
// Zależności: manifest pakietu produktu (wersja wbudowana w plik wykonywalny w czasie budowy).
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import manifest from "../../package.json";

/** Wersja bieżącego wydania Code CLI, wbudowana z manifestu pakietu produktu. */
const CURRENT_VERSION: string = manifest.version;

/** Rozłożona wersja semantyczna; metadane budowy nie biorą udziału w porównaniu. */
interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: readonly string[];
}

const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/**
 * Rozkłada tekst wersji na składowe zgodnie ze specyfikacją Semantic Versioning 2.0.0.
 *
 * @param text Wersja w postaci `MAJOR.MINOR.PATCH`, z opcjonalną wersją wstępną i metadanymi budowy.
 * @returns Rozłożona wersja albo wartość `undefined`, gdy tekst nie spełnia specyfikacji.
 */
function parseVersion(text: string): ParsedVersion | undefined {
  const match = SEMVER_PATTERN.exec(text.trim());
  if (match === null) return undefined;
  const [, major, minor, patch, prerelease] = match;
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    prerelease: prerelease === undefined ? [] : prerelease.split("."),
  };
}

/**
 * Rozstrzyga, czy tekst jest poprawną wersją semantyczną.
 *
 * @param text Sprawdzany tekst.
 * @returns Prawda, gdy tekst spełnia specyfikację Semantic Versioning 2.0.0.
 */
function isValidVersion(text: string): boolean {
  return parseVersion(text) !== undefined;
}

function comparePrerelease(left: readonly string[], right: readonly string[]): number {
  if (left.length === 0 && right.length === 0) return 0;
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const difference = Number(a) - Number(b);
      if (difference !== 0) return difference < 0 ? -1 : 1;
    } else if (aNumeric) {
      return -1;
    } else if (bNumeric) {
      return 1;
    } else if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Porównuje dwie wersje semantyczne według reguł pierwszeństwa Semantic Versioning 2.0.0.
 *
 * @param left Pierwsza wersja.
 * @param right Druga wersja.
 * @returns Wartość -1, gdy pierwsza wersja jest starsza, 0 przy równości, 1, gdy jest nowsza.
 * @throws Error, gdy któryś z argumentów nie jest poprawną wersją semantyczną.
 */
function compareVersions(left: string, right: string): -1 | 0 | 1 {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (a === undefined) throw new Error(`nieprawidłowa wersja semantyczna: ${left}`);
  if (b === undefined) throw new Error(`nieprawidłowa wersja semantyczna: ${right}`);
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  const pre = comparePrerelease(a.prerelease, b.prerelease);
  return pre < 0 ? -1 : pre > 0 ? 1 : 0;
}

export { CURRENT_VERSION, parseVersion, isValidVersion, compareVersions };
export type { ParsedVersion };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
