// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/ed25519
// Odpowiedzialność: Moduł realizuje generowanie par kluczy, tworzenie podpisów
//   oraz weryfikację podpisów w schemacie Ed25519 w oparciu wyłącznie o bibliotekę
//   standardową środowiska uruchomieniowego, bez zależności zewnętrznych. Moduł
//   wyznacza także odcisk klucza publicznego służący jako jego stały identyfikator.
// Zależności: moduł node:crypto (funkcje createHash, createPrivateKey,
//   createPublicKey, generateKeyPairSync, sign, verify oraz typ KeyObject).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";

/** Dopuszczalne postacie klucza publicznego: obiekt klucza, tekst PEM lub ciąg bajtów. */
type PublicKeyInput = KeyObject | string | Uint8Array;
/** Dopuszczalne postacie klucza prywatnego: obiekt klucza, tekst PEM lub ciąg bajtów. */
type PrivateKeyInput = KeyObject | string | Uint8Array;

/**
 * Para kluczy Ed25519 wraz z identyfikatorem wyznaczonym z klucza publicznego.
 */
interface Ed25519KeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
  keyId: string;
}

/**
 * Sprowadza klucz publiczny podany w dowolnej dopuszczalnej postaci do obiektu klucza.
 *
 * @param input Klucz publiczny jako obiekt klucza, tekst PEM lub ciąg bajtów.
 * @returns Obiekt klucza publicznego gotowy do użycia w operacjach kryptograficznych.
 */
function toPublicKey(input: PublicKeyInput): KeyObject {
  if (typeof input === "string") return createPublicKey(input);
  if (input instanceof Uint8Array) return createPublicKey(Buffer.from(input));
  return input;
}

/**
 * Sprowadza klucz prywatny podany w dowolnej dopuszczalnej postaci do obiektu klucza.
 *
 * @param input Klucz prywatny jako obiekt klucza, tekst PEM lub ciąg bajtów.
 * @returns Obiekt klucza prywatnego gotowy do użycia w operacjach kryptograficznych.
 */
function toPrivateKey(input: PrivateKeyInput): KeyObject {
  if (typeof input === "string") return createPrivateKey(input);
  if (input instanceof Uint8Array) return createPrivateKey(Buffer.from(input));
  return input;
}

/**
 * Sprowadza podpis do postaci bajtowej, dekodując zapis tekstowy z kodowania Base64.
 *
 * @param value Podpis jako ciąg bajtów albo łańcuch znaków w kodowaniu Base64.
 * @returns Podpis w postaci ciągu bajtów.
 */
function toBytes(value: Uint8Array | string): Uint8Array {
  return typeof value === "string" ? Buffer.from(value, "base64") : value;
}

/**
 * Wyznacza odcisk klucza publicznego jako skrót SHA-256 jego reprezentacji DER w formacie SPKI.
 * Odcisk pełni rolę stałego identyfikatora klucza w magazynie zaufania.
 *
 * @param input Klucz publiczny w dowolnej dopuszczalnej postaci.
 * @returns Odcisk klucza zapisany jako łańcuch znaków szesnastkowych.
 */
function fingerprintPublicKey(input: PublicKeyInput): string {
  const der = toPublicKey(input).export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("hex");
}

/**
 * Generuje nową parę kluczy Ed25519 i wyznacza identyfikator jej klucza publicznego.
 *
 * @returns Para kluczy w formacie PEM (klucz publiczny SPKI, klucz prywatny PKCS#8)
 *   wraz z identyfikatorem będącym odciskiem klucza publicznego.
 */
function generateEd25519KeyPair(): Ed25519KeyPair {
  const pair = generateKeyPairSync("ed25519");
  const publicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const privateKeyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { publicKeyPem, privateKeyPem, keyId: fingerprintPublicKey(pair.publicKey) };
}

/**
 * Tworzy podpis Ed25519 dla podanych danych przy użyciu klucza prywatnego.
 *
 * @param privateKey Klucz prywatny w dowolnej dopuszczalnej postaci.
 * @param data Dane do podpisania w postaci łańcucha znaków lub ciągu bajtów.
 * @returns Podpis zapisany jako łańcuch znaków w kodowaniu Base64.
 */
function signEd25519(privateKey: PrivateKeyInput, data: Uint8Array | string): string {
  return sign(null, Buffer.from(data), toPrivateKey(privateKey)).toString("base64");
}

/**
 * Weryfikuje podpis Ed25519 dla podanych danych wobec klucza publicznego.
 * Niepowodzenie operacji kryptograficznej jest traktowane jako podpis nieprawidłowy.
 *
 * @param publicKey Klucz publiczny w dowolnej dopuszczalnej postaci.
 * @param data Dane, których podpis jest weryfikowany.
 * @param signature Podpis jako ciąg bajtów albo łańcuch znaków w kodowaniu Base64.
 * @returns Prawda, gdy podpis jest poprawny wobec danych i klucza; w przeciwnym
 *   razie fałsz, także przy błędzie operacji weryfikacji.
 */
function verifyEd25519(publicKey: PublicKeyInput, data: Uint8Array | string, signature: Uint8Array | string): boolean {
  try {
    return verify(null, Buffer.from(data), toPublicKey(publicKey), toBytes(signature));
  } catch {
    return false;
  }
}

export { generateEd25519KeyPair, signEd25519, verifyEd25519, fingerprintPublicKey };
export type { Ed25519KeyPair, PublicKeyInput, PrivateKeyInput };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/ed25519.
// ----------------------------------------------------------------------------
