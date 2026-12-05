// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/src/hash.ts
// Responsibility:   Moduł udostępnia jednolity punkt obliczania skrótów kryptograficznych dla komponentów warstwy kryptografii. Algorytm skrótu jest wybierany spośród rodziny SHA-2, a wynik jest zwracany w zapisie szesnastkowym, co zapewnia spójny format sum kontrolnych w całym produkcie.
// Dependencies:     moduł node:crypto (funkcja createHash) oraz node:fs/promises (funkcja readFile) biblioteki standardowej środowiska uruchomieniowego.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

/**
 * Zbiór identyfikatorów obsługiwanych algorytmów skrótu z rodziny SHA-2.
 * Typ ogranicza wartości przyjmowane przez funkcje modułu do algorytmów
 * faktycznie dostępnych w środowisku uruchomieniowym.
 */
type DigestAlgorithm = "sha256" | "sha384" | "sha512";

/** Pełna lista obsługiwanych algorytmów skrótu, w kolejności rosnącej długości wyniku. */
const SUPPORTED_DIGESTS: readonly DigestAlgorithm[] = ["sha256", "sha384", "sha512"];
/** Algorytm skrótu stosowany domyślnie, gdy konfiguracja nie wskazuje innego. */
const DEFAULT_DIGEST: DigestAlgorithm = "sha256";

/**
 * Rozstrzyga, czy podany łańcuch znaków nazywa obsługiwany algorytm skrótu.
 *
 * @param value Nazwa algorytmu do sprawdzenia.
 * @returns Wartość logiczna będąca jednocześnie zawężeniem typu do DigestAlgorithm,
 *   prawda wyłącznie dla nazwy należącej do zbioru obsługiwanych algorytmów.
 */
function isDigestAlgorithm(value: string): value is DigestAlgorithm {
  return (SUPPORTED_DIGESTS as readonly string[]).includes(value);
}

/**
 * Normalizuje wartość konfiguracyjną nazwy algorytmu skrótu do wartości pewnej.
 * Wejście jest sprowadzane do małych liter i pozbawiane białych znaków brzegowych;
 * wartość nierozpoznana lub pominięta jest zastępowana algorytmem domyślnym.
 *
 * @param value Nazwa algorytmu z konfiguracji albo wartość pominięta.
 * @returns Rozpoznany algorytm skrótu lub DEFAULT_DIGEST, gdy wejście jest nieznane.
 */
function normalizeDigest(value: string | undefined): DigestAlgorithm {
  if (value === undefined) return DEFAULT_DIGEST;
  const lower = value.toLowerCase().trim();
  return isDigestAlgorithm(lower) ? lower : DEFAULT_DIGEST;
}

/**
 * Oblicza skrót podanych danych wskazanym algorytmem i zwraca go w zapisie szesnastkowym.
 *
 * @param data Dane wejściowe w postaci łańcucha znaków lub ciągu bajtów.
 * @param algorithm Algorytm skrótu do zastosowania; domyślnie DEFAULT_DIGEST.
 * @returns Skrót danych zapisany jako łańcuch znaków szesnastkowych.
 */
function hash(data: string | Uint8Array, algorithm: DigestAlgorithm = DEFAULT_DIGEST): string {
  return createHash(algorithm).update(data).digest("hex");
}

/**
 * Oblicza skrót zawartości pliku wskazanego ścieżką i zwraca go w zapisie szesnastkowym.
 *
 * @param path Ścieżka pliku, którego zawartość zostanie zahaszowana.
 * @param algorithm Algorytm skrótu do zastosowania; domyślnie DEFAULT_DIGEST.
 * @returns Obietnica rozwiązywana skrótem zawartości pliku w zapisie szesnastkowym.
 * @throws Błąd zgłaszany przez funkcję odczytu pliku, gdy pliku nie można odczytać.
 */
async function hashFile(path: string, algorithm: DigestAlgorithm = DEFAULT_DIGEST): Promise<string> {
  return hash(await readFile(path), algorithm);
}

export { hash, hashFile, normalizeDigest, isDigestAlgorithm, SUPPORTED_DIGESTS, DEFAULT_DIGEST };
export type { DigestAlgorithm };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
