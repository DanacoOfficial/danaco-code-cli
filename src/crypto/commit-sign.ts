// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/commit-sign
// Odpowiedzialność: Moduł podpisuje obiekt rewizji systemu kontroli wersji w schemacie
//   Ed25519. Definiuje opakowanie tekstowe podpisu Ed25519 przenoszone w nagłówku podpisu
//   rewizji, wstawia podpis do surowej treści rewizji oraz odczytuje go z powrotem.
//   Moduł operuje wyłącznie na tekście i nie wykonuje poleceń systemu kontroli wersji.
// Zależności: operacje Ed25519 z modułu ed25519 oraz typy błędów warstwy kryptografii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { signEd25519 } from "./ed25519.ts";
import { CryptoError } from "./errors.ts";
import type { PrivateKeyInput } from "./ed25519.ts";

/** Etykieta opakowania podpisu Ed25519 występująca w wierszach początku i końca podpisu. */
const ED25519_ARMOR_LABEL = "DANACO ED25519 SIGNATURE";
/** Prefiks wiersza nagłówka obiektu rewizji przenoszącego podpis. */
const SIGNATURE_HEADER = "gpgsig ";
/** Liczba znaków Base64 w pojedynczym wierszu opakowania podpisu. */
const ARMOR_LINE_WIDTH = 64;

/**
 * Opakowuje podpis Ed25519 zapisany w kodowaniu Base64 w blok tekstowy z wierszami
 * początku i końca oraz treścią podzieloną na wiersze o stałej szerokości.
 *
 * @param signatureBase64 Podpis Ed25519 w kodowaniu Base64.
 * @returns Blok tekstowy podpisu, wiersze rozdzielone znakiem nowego wiersza, bez wiersza końcowego.
 */
function armorEd25519(signatureBase64: string): string {
  const body: string[] = [];
  for (let offset = 0; offset < signatureBase64.length; offset += ARMOR_LINE_WIDTH) body.push(signatureBase64.slice(offset, offset + ARMOR_LINE_WIDTH));
  return ["-----BEGIN " + ED25519_ARMOR_LABEL + "-----", ...body, "-----END " + ED25519_ARMOR_LABEL + "-----"].join("\n");
}

/**
 * Wydobywa podpis Ed25519 w kodowaniu Base64 z bloku tekstowego utworzonego przez
 * funkcję opakowującą; wiersze początku i końca oraz białe znaki są pomijane.
 *
 * @param armored Blok tekstowy podpisu.
 * @returns Podpis w kodowaniu Base64 albo łańcuch pusty, gdy blok nie zawiera treści podpisu.
 */
function unarmorEd25519(armored: string): string {
  return armored
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("-----"))
    .join("");
}

/**
 * Rozstrzyga, czy surowa treść obiektu rewizji zawiera już nagłówek podpisu.
 *
 * @param raw Surowa treść obiektu rewizji.
 * @returns Prawda, gdy w bloku nagłówków rewizji występuje nagłówek podpisu.
 */
function hasCommitSignature(raw: string): boolean {
  const cut = raw.indexOf("\n\n");
  const headers = cut === -1 ? raw : raw.slice(0, cut);
  return headers.split("\n").some((line) => line.startsWith(SIGNATURE_HEADER));
}

/**
 * Wstawia opakowany podpis do bloku nagłówków surowej treści rewizji jako nagłówek
 * podpisu z wierszami kontynuacji poprzedzonymi spacją.
 *
 * @param raw Surowa treść niepodpisanej rewizji.
 * @param armored Opakowany podpis do wstawienia.
 * @returns Surowa treść rewizji z nagłówkiem podpisu umieszczonym na końcu bloku nagłówków.
 */
function embedCommitSignature(raw: string, armored: string): string {
  const cut = raw.indexOf("\n\n");
  const headers = cut === -1 ? raw : raw.slice(0, cut);
  const rest = cut === -1 ? "" : raw.slice(cut);
  const block = SIGNATURE_HEADER + armored.split("\n").join("\n ");
  return headers + "\n" + block + rest;
}

/**
 * Podpisuje surową treść rewizji kluczem Ed25519 i zwraca treść rewizji z dołączonym
 * podpisem. Podpisywane są bajty treści rewizji bez nagłówka podpisu, co odpowiada danym
 * odtwarzanym przez weryfikator rewizji.
 *
 * @param raw Surowa treść niepodpisanej rewizji.
 * @param privateKey Klucz prywatny Ed25519 w dowolnej dopuszczalnej postaci.
 * @returns Surowa treść rewizji z podpisem Ed25519 w nagłówku podpisu.
 * @throws CryptoError o kodzie ERR_CRYPTO_COMMIT_SIGNED, gdy rewizja zawiera już podpis.
 */
function signCommitObject(raw: string, privateKey: PrivateKeyInput): string {
  if (hasCommitSignature(raw)) throw new CryptoError("ERR_CRYPTO_COMMIT_SIGNED", "rewizja zawiera już podpis");
  return embedCommitSignature(raw, armorEd25519(signEd25519(privateKey, raw)));
}

export { ED25519_ARMOR_LABEL, armorEd25519, unarmorEd25519, hasCommitSignature, embedCommitSignature, signCommitObject };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/commit-sign.
// ----------------------------------------------------------------------------
