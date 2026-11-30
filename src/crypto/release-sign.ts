// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/release-sign
// Odpowiedzialność: Moduł obsługuje podpisywanie i weryfikację wydania. Podpisywanie
//   buduje listę sum kontrolnych plików w formacie zgodnym z narzędziami systemowymi i
//   podpisuje ją kluczem Ed25519 pobranym ze składu poświadczeń. Weryfikacja sprawdza
//   poprawność podpisu listy oraz zgodność sum kontrolnych z zawartością plików.
// Zależności: operacje Ed25519, typy błędów, funkcje skrótu, dyspozytor weryfikacji,
//   kontrakt składu poświadczeń oraz node:path (basename, join).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { basename, join } from "node:path";
import { signEd25519 } from "./ed25519.ts";
import { CryptoError } from "./errors.ts";
import { hashFile, normalizeDigest } from "./hash.ts";
import { verifySignature } from "./verify.ts";
import type { DigestAlgorithm } from "./hash.ts";
import type { Keychain } from "./keychain/types.ts";
import type { CryptoConfig } from "./settings.ts";
import type { TrustStore } from "./trust-store.ts";
import type { VerifyResult } from "./verify.ts";

/**
 * Pojedynczy wpis listy sum kontrolnych: skrót zawartości pliku oraz nazwa pliku.
 */
interface SumEntry {
  hash: string;
  name: string;
}

/**
 * Składa listę wpisów sum kontrolnych w tekst w formacie zgodnym z narzędziami systemowymi,
 * w którym każdy wiersz zawiera skrót i nazwę pliku rozdzielone dwiema spacjami.
 *
 * @param entries Lista wpisów sum kontrolnych.
 * @returns Tekst listy sum kontrolnych zakończony znakiem nowego wiersza.
 */
function buildSumsFile(entries: SumEntry[]): string {
  return entries.map((entry) => entry.hash + "  " + entry.name).join("\n") + "\n";
}

/**
 * Rozkłada tekst listy sum kontrolnych na wpisy, akceptując zapis z opcjonalnym znakiem
 * trybu binarnego przed nazwą pliku i sprowadzając skrót do małych liter.
 *
 * @param content Tekst listy sum kontrolnych.
 * @returns Lista rozpoznanych wpisów sum kontrolnych; wiersze niepasujące są pomijane.
 */
function parseSumsFile(content: string): SumEntry[] {
  const entries: SumEntry[] = [];
  for (const line of content.split("\n")) {
    const matched = /^([0-9A-Fa-f]+)\s+\*?(.+)$/.exec(line.trim());
    if (matched?.[1] !== undefined && matched[2] !== undefined) entries.push({ hash: matched[1].toLowerCase(), name: matched[2] });
  }
  return entries;
}

/**
 * Oblicza sumy kontrolne wskazanych plików wydania wskazanym algorytmem skrótu.
 *
 * @param filePaths Lista ścieżek plików wydania.
 * @param digest Algorytm skrótu stosowany do obliczeń.
 * @returns Obietnica rozwiązywana listą wpisów sum kontrolnych, po jednym na plik,
 *   z nazwą pliku sprowadzoną do jego nazwy podstawowej.
 */
async function hashReleaseFiles(filePaths: string[], digest: DigestAlgorithm): Promise<SumEntry[]> {
  return Promise.all(filePaths.map(async (path) => ({ hash: await hashFile(path, digest), name: basename(path) })));
}

/**
 * Żądanie podpisania wydania: lista plików, skład poświadczeń, identyfikator klucza
 * podpisu oraz opcjonalny algorytm skrótu.
 */
interface SignReleaseRequest {
  filePaths: string[];
  keychain: Keychain;
  signKeyId: string;
  digest?: DigestAlgorithm;
}

/**
 * Wynik podpisania wydania: tekst listy sum kontrolnych, jej podpis, identyfikator
 * użytego klucza oraz zastosowany schemat podpisu.
 */
interface ReleaseSignature {
  sums: string;
  signature: string;
  keyId: string;
  algorithm: "ed25519";
}

/**
 * Podpisuje wydanie: pobiera klucz prywatny ze składu poświadczeń, buduje listę sum
 * kontrolnych plików i podpisuje ją w schemacie Ed25519.
 *
 * @param request Żądanie podpisania z listą plików i identyfikatorem klucza podpisu.
 * @returns Obietnica rozwiązywana podpisem wydania wraz z listą sum kontrolnych.
 * @throws CryptoError o kodzie ERR_CRYPTO_SIGN_KEY_MISSING, gdy skład poświadczeń nie
 *   zawiera klucza o wskazanym identyfikatorze.
 */
async function signRelease(request: SignReleaseRequest): Promise<ReleaseSignature> {
  const privateKeyPem = await request.keychain.get(request.signKeyId);
  if (privateKeyPem === undefined) throw new CryptoError("ERR_CRYPTO_SIGN_KEY_MISSING", "brak klucza podpisu w składzie: " + request.signKeyId);
  const sums = buildSumsFile(await hashReleaseFiles(request.filePaths, request.digest ?? "sha256"));
  return { sums, signature: signEd25519(privateKeyPem, sums), keyId: request.signKeyId, algorithm: "ed25519" };
}

/**
 * Żądanie weryfikacji podpisu wydania: tekst listy sum kontrolnych, podpis, konfiguracja,
 * magazyn zaufania oraz opcjonalny identyfikator oczekiwanego klucza.
 */
interface VerifyReleaseRequest {
  sums: string;
  signature: string;
  config: CryptoConfig;
  trustStore: TrustStore;
  keyId?: string;
}

/**
 * Weryfikuje podpis listy sum kontrolnych wydania w schemacie Ed25519, delegując
 * sprawdzenie do dyspozytora weryfikacji.
 *
 * @param request Żądanie weryfikacji z listą sum kontrolnych i jej podpisem.
 * @returns Obietnica rozwiązywana wynikiem weryfikacji podpisu.
 */
async function verifyReleaseSignature(request: VerifyReleaseRequest): Promise<VerifyResult> {
  return verifySignature({
    algorithm: "ed25519",
    data: request.sums,
    signature: request.signature,
    config: request.config,
    trustStore: request.trustStore,
    ...(request.keyId !== undefined ? { keyId: request.keyId } : {}),
  });
}

/**
 * Wynik sprawdzenia zgodności sum kontrolnych z plikami: ogólne rozstrzygnięcie oraz
 * lista nazw plików, dla których skrót nie zgadza się z oczekiwanym.
 */
interface DigestCheck {
  ok: boolean;
  mismatches: string[];
}

/**
 * Sprawdza zgodność sum kontrolnych z zawartością plików w podanym katalogu. Dla każdego
 * wpisu obliczany jest skrót pliku i porównywany z wartością oczekiwaną; pliku, którego
 * nie można odczytać, dotyczy skrót pusty, co skutkuje rozbieżnością.
 *
 * @param sums Tekst listy sum kontrolnych.
 * @param dir Katalog, w którym poszukiwane są pliki wymienione na liście.
 * @param digest Algorytm skrótu stosowany do obliczeń; domyślnie algorytm domyślny.
 * @returns Obietnica rozwiązywana wynikiem sprawdzenia z listą rozbieżności.
 */
async function verifyReleaseDigests(sums: string, dir: string, digest = normalizeDigest(undefined)): Promise<DigestCheck> {
  const mismatches: string[] = [];
  for (const entry of parseSumsFile(sums)) {
    const actual = await hashFile(join(dir, entry.name), digest).catch(() => "");
    if (actual !== entry.hash) mismatches.push(entry.name);
  }
  return { ok: mismatches.length === 0, mismatches };
}

export { signRelease, verifyReleaseSignature, verifyReleaseDigests, buildSumsFile, parseSumsFile, hashReleaseFiles };
export type { SignReleaseRequest, ReleaseSignature, VerifyReleaseRequest, SumEntry, DigestCheck };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/release-sign.
// ----------------------------------------------------------------------------
