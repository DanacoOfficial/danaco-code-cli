// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/verify
// Odpowiedzialność: Moduł jest jednolitym dyspozytorem weryfikacji podpisów. Na podstawie
//   wskazanego schematu podpisu kieruje żądanie do właściwego weryfikatora, sprawdza
//   zaufanie do klucza wobec magazynu zaufania i zwraca wynik o stałym kształcie. Moduł
//   wyznacza także skutek weryfikacji względem obowiązującej polityki. Weryfikatory
//   OpenPGP oraz SSH korzystają z wstrzykiwanego wykonawcy poleceń.
// Zależności: weryfikatory Ed25519, OpenPGP i SSH, typy wykonawcy poleceń, konfiguracji
//   oraz magazynu zaufania z pozostałych modułów warstwy kryptografii.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { verifyEd25519 } from "./ed25519.ts";
import { verifyOpenpgp } from "./openpgp.ts";
import { verifySshSignature, allowedSignersLine } from "./ssh-signature.ts";
import type { CommandRunner } from "./command.ts";
import type { CryptoConfig, SignatureAlgorithm, VerifyPolicy } from "./settings.ts";
import type { TrustStore } from "./trust-store.ts";

/**
 * Żądanie weryfikacji podpisu: schemat podpisu, dane, podpis, konfiguracja, magazyn
 * zaufania oraz opcjonalne wskazówki (identyfikator klucza, tożsamość, przestrzeń nazw)
 * i wstrzykiwany wykonawca poleceń dla weryfikatorów zewnętrznych.
 */
interface VerifyRequest {
  algorithm: SignatureAlgorithm;
  data: string | Uint8Array;
  signature: string | Uint8Array;
  config: CryptoConfig;
  trustStore: TrustStore;
  keyId?: string;
  identity?: string;
  namespace?: string;
  runner?: CommandRunner;
}

/**
 * Wynik weryfikacji podpisu o stałym kształcie: poprawność podpisu, zaufanie do klucza,
 * identyfikator klucza, zastosowany schemat podpisu oraz czytelny powód rozstrzygnięcia.
 */
interface VerifyResult {
  valid: boolean;
  trusted: boolean;
  keyId: string | undefined;
  algorithm: SignatureAlgorithm;
  reason: string;
}

/**
 * Weryfikuje podpis w schemacie Ed25519, dobierając kandydujące klucze z magazynu
 * zaufania według identyfikatora albo schematu podpisu i sprawdzając podpis kolejno.
 *
 * @param request Żądanie weryfikacji dotyczące schematu Ed25519.
 * @returns Wynik weryfikacji; brak zaufanego klucza oraz niepoprawny podpis dają
 *   rozstrzygnięcie negatywne z odpowiednim powodem.
 */
function verifyEd25519Dispatch(request: VerifyRequest): VerifyResult {
  const candidates = request.keyId !== undefined
    ? [request.trustStore.byKeyId(request.keyId)].filter((key) => key !== undefined)
    : request.trustStore.byAlgorithm("ed25519");
  for (const key of candidates) {
    if (key.algorithm !== "ed25519") continue;
    if (verifyEd25519(key.material, request.data, request.signature)) return { valid: true, trusted: true, keyId: key.keyId, algorithm: "ed25519", reason: "podpis poprawny" };
  }
  const reason = candidates.length === 0 ? "brak zaufanego klucza ed25519" : "podpis nieprawidłowy";
  return { valid: false, trusted: false, keyId: request.keyId, algorithm: "ed25519", reason };
}

/**
 * Weryfikuje podpis w schemacie OpenPGP, przekazując materiał zaufanych kluczy do
 * adaptera narzędzia gpg i sprowadzając jego wynik do stałego kształtu wyniku weryfikacji.
 *
 * @param request Żądanie weryfikacji dotyczące schematu OpenPGP.
 * @returns Obietnica rozwiązywana wynikiem weryfikacji; niedostępność narzędzia daje
 *   rozstrzygnięcie negatywne z odpowiednim powodem.
 */
async function verifyOpenpgpDispatch(request: VerifyRequest): Promise<VerifyResult> {
  const publicKeys = request.trustStore.byAlgorithm("openpgp").map((key) => key.material);
  const base = { data: request.data, signature: request.signature, publicKeys, gpgBin: request.config.gpgBin };
  const result = await verifyOpenpgp(request.runner !== undefined ? { ...base, runner: request.runner } : base);
  const reason = result.available ? result.reason : "gpg niedostępne";
  return { valid: result.valid, trusted: result.valid, keyId: result.keyId, algorithm: "openpgp", reason };
}

/**
 * Weryfikuje podpis w schemacie SSH, budując listę dopuszczonych sygnatariuszy z materiału
 * magazynu zaufania. Schemat SSH wymaga danych i podpisu w postaci tekstowej.
 *
 * @param request Żądanie weryfikacji dotyczące schematu SSH.
 * @returns Obietnica rozwiązywana wynikiem weryfikacji; dane nietekstowe oraz
 *   niedostępność narzędzia dają rozstrzygnięcie negatywne z odpowiednim powodem.
 */
async function verifySshDispatch(request: VerifyRequest): Promise<VerifyResult> {
  const identity = request.identity ?? "";
  const allowedSigners = request.trustStore.byAlgorithm("ssh").map((key) => allowedSignersLine(identity, key.material));
  if (typeof request.data !== "string" || typeof request.signature !== "string") return { valid: false, trusted: false, keyId: undefined, algorithm: "ssh", reason: "podpis ssh wymaga danych tekstowych" };
  const result = await verifySshSignature({
    data: request.data,
    signature: request.signature,
    identity,
    namespace: request.namespace ?? "file",
    allowedSigners,
    sshKeygenBin: request.config.sshKeygenBin,
    ...(request.runner !== undefined ? { runner: request.runner } : {}),
  });
  return { valid: result.valid, trusted: result.valid, keyId: result.identity, algorithm: "ssh", reason: result.available ? result.reason : "ssh-keygen niedostępne" };
}

/**
 * Główny punkt weryfikacji podpisu: sprawdza, czy wskazany schemat jest dozwolony w
 * konfiguracji, a następnie kieruje żądanie do właściwego weryfikatora schematu.
 *
 * @param request Żądanie weryfikacji wraz ze schematem podpisu i konfiguracją.
 * @returns Obietnica rozwiązywana wynikiem weryfikacji; schemat wyłączony w konfiguracji
 *   daje rozstrzygnięcie negatywne z odpowiednim powodem.
 */
async function verifySignature(request: VerifyRequest): Promise<VerifyResult> {
  if (!request.config.algorithms.includes(request.algorithm)) return { valid: false, trusted: false, keyId: request.keyId, algorithm: request.algorithm, reason: "algorytm wyłączony w konfiguracji" };
  if (request.algorithm === "ed25519") return verifyEd25519Dispatch(request);
  if (request.algorithm === "openpgp") return verifyOpenpgpDispatch(request);
  return verifySshDispatch(request);
}

/**
 * Wyznacza skutek weryfikacji względem polityki. Dla polityki "off" wynik jest zawsze
 * akceptowany, dla "warn" akceptowany z ewentualnym ostrzeżeniem, a dla "require"
 * akceptowany wyłącznie przy poprawnym i zaufanym podpisie, w przeciwnym razie blokowany.
 *
 * @param policy Obowiązująca polityka weryfikacji.
 * @param result Wynik weryfikacji podpisu.
 * @returns Struktura wskazująca, czy wynik jest akceptowany, blokowany oraz czy należy
 *   zgłosić ostrzeżenie.
 */
function policyOutcome(policy: VerifyPolicy, result: VerifyResult): { accepted: boolean; blocked: boolean; warn: boolean } {
  const ok = result.valid && result.trusted;
  if (policy === "off") return { accepted: true, blocked: false, warn: false };
  if (policy === "warn") return { accepted: true, blocked: false, warn: !ok };
  return { accepted: ok, blocked: !ok, warn: false };
}

export { verifySignature, policyOutcome };
export type { VerifyRequest, VerifyResult };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/verify.
// ----------------------------------------------------------------------------
