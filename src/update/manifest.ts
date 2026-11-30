// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: update/manifest.
// Odpowiedzialność: definiuje format manifestu wydania (wersja semantyczna, artefakty per cel,
//   sumy SHA-256, podpis Ed25519 i odcisk klucza), waliduje jego kształt, wyznacza kanoniczną
//   postać podpisywanych danych oraz weryfikuje podpis manifestu wobec magazynu zaufanych kluczy.
// Zależności: crypto/index, update/errors, update/version.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { signEd25519, verifySignature } from "../crypto/index.ts";
import type { CryptoConfig, PrivateKeyInput, TrustStore } from "../crypto/index.ts";
import { UpdateError } from "./errors.ts";
import { isValidVersion } from "./version.ts";

/** Nazwa produktu, dla którego wydawane są manifesty. */
const MANIFEST_PRODUCT = "danaco-code";
/** Jedyna obsługiwana wersja schematu manifestu. */
const MANIFEST_SCHEMA_VERSION = 1;

/**
 * Opis artefaktu wydania dla jednego celu (system operacyjny i architektura). Adres może być
 * bezwzględny albo względny wobec adresu manifestu; pole `size` jest opcjonalne.
 */
interface ManifestArtifact {
  url: string;
  sha256: string;
  size?: number;
}

/** Podpis manifestu: schemat, odcisk klucza publicznego oraz wartość w kodowaniu Base64. */
interface ManifestSignature {
  algorithm: "ed25519";
  keyId: string;
  value: string;
}

/** Treść manifestu wydania bez podpisu; stanowi dane poddawane podpisaniu. */
interface UnsignedManifest {
  schemaVersion: number;
  product: string;
  channel: string;
  version: string;
  publishedAt?: string;
  notes?: string;
  artifacts: Record<string, ManifestArtifact>;
}

/** Manifest wydania wraz z podpisem. */
interface ReleaseManifest extends UnsignedManifest {
  signature: ManifestSignature;
}

const SHA256_PATTERN = /^[0-9a-fA-F]{64}$/;

function invalid(message: string): UpdateError {
  return new UpdateError("ERR_UPDATE_MANIFEST_INVALID", `manifest wydania jest nieprawidłowy: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseArtifact(target: string, value: unknown): ManifestArtifact {
  if (!isRecord(value)) throw invalid(`artefakt ${target} nie jest obiektem`);
  const { url, sha256, size } = value;
  if (typeof url !== "string" || url.trim() === "") throw invalid(`artefakt ${target} nie ma adresu`);
  if (typeof sha256 !== "string" || !SHA256_PATTERN.test(sha256)) throw invalid(`artefakt ${target} ma niepoprawną sumę SHA-256`);
  const artifact: ManifestArtifact = { url, sha256: sha256.toLowerCase() };
  if (size !== undefined) {
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 1) throw invalid(`artefakt ${target} ma niepoprawny rozmiar`);
    artifact.size = size;
  }
  return artifact;
}

function parseSignature(value: unknown): ManifestSignature {
  if (!isRecord(value)) throw invalid("brak podpisu");
  const { algorithm, keyId, value: signature } = value;
  if (algorithm !== "ed25519") throw invalid("podpis musi używać schematu ed25519");
  if (typeof keyId !== "string" || keyId.trim() === "") throw invalid("podpis nie zawiera odcisku klucza");
  if (typeof signature !== "string" || signature.trim() === "") throw invalid("podpis nie zawiera wartości");
  return { algorithm, keyId: keyId.trim(), value: signature.trim() };
}

/**
 * Parsuje i waliduje kształt manifestu wydania. Funkcja nie weryfikuje podpisu; weryfikację
 * wykonuje {@link verifyManifestSignature}.
 *
 * @param text Treść manifestu w formacie JSON.
 * @returns Zwalidowany manifest z podpisem.
 * @throws {@link UpdateError} Z kodem `ERR_UPDATE_MANIFEST_INVALID`, gdy treść nie jest poprawnym
 *   manifestem: niepoprawny JSON, nieobsługiwany schemat, obca nazwa produktu, niepoprawna wersja,
 *   brak artefaktów, niepoprawna suma kontrolna albo brak podpisu.
 */
function parseManifest(text: string): ReleaseManifest {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    throw new UpdateError("ERR_UPDATE_MANIFEST_INVALID", "manifest wydania nie jest poprawnym dokumentem JSON", { cause });
  }
  if (!isRecord(data)) throw invalid("korzeń dokumentu nie jest obiektem");
  if (data.schemaVersion !== MANIFEST_SCHEMA_VERSION) throw invalid("nieobsługiwana wersja schematu");
  if (data.product !== MANIFEST_PRODUCT) throw invalid("manifest dotyczy innego produktu");
  if (typeof data.channel !== "string" || data.channel === "") throw invalid("brak kanału wydania");
  if (typeof data.version !== "string" || !isValidVersion(data.version)) throw invalid("wersja nie jest wersją semantyczną");
  if (!isRecord(data.artifacts) || Object.keys(data.artifacts).length === 0) throw invalid("brak artefaktów");
  const artifacts: Record<string, ManifestArtifact> = {};
  for (const [target, artifact] of Object.entries(data.artifacts)) artifacts[target] = parseArtifact(target, artifact);
  const manifest: ReleaseManifest = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    product: MANIFEST_PRODUCT,
    channel: data.channel,
    version: data.version,
    artifacts,
    signature: parseSignature(data.signature),
  };
  if (typeof data.publishedAt === "string") manifest.publishedAt = data.publishedAt;
  if (typeof data.notes === "string") manifest.notes = data.notes;
  return manifest;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (isRecord(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) sorted[key] = canonicalValue(value[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Wyznacza kanoniczną postać manifestu poddawaną podpisowi: dokument JSON bez pola `signature`,
 * z kluczami obiektów uporządkowanymi leksykograficznie i bez zbędnych odstępów.
 *
 * @param manifest Manifest z podpisem albo bez niego.
 * @returns Kanoniczny zapis JSON jako łańcuch znaków.
 */
function canonicalManifest(manifest: UnsignedManifest | ReleaseManifest): string {
  const { signature: _signature, ...unsigned } = manifest as ReleaseManifest;
  return JSON.stringify(canonicalValue(unsigned));
}

/**
 * Podpisuje manifest kluczem prywatnym Ed25519. Funkcja służy narzędziom wydawniczym oraz
 * testom; klucz prywatny nigdy nie jest częścią pliku wykonywalnego dla użytkownika.
 *
 * @param manifest Treść manifestu bez podpisu.
 * @param privateKey Klucz prywatny Ed25519 w dowolnej obsługiwanej postaci.
 * @param keyId Odcisk odpowiadającego mu klucza publicznego.
 * @returns Manifest wraz z podpisem.
 */
function signManifest(manifest: UnsignedManifest, privateKey: PrivateKeyInput, keyId: string): ReleaseManifest {
  const value = signEd25519(privateKey, canonicalManifest(manifest));
  return { ...manifest, signature: { algorithm: "ed25519", keyId, value } };
}

/** Parametry weryfikacji podpisu manifestu. */
interface ManifestVerification {
  trustStore: TrustStore;
  config: CryptoConfig;
  pinnedKeyId?: string | undefined;
}

/**
 * Weryfikuje podpis manifestu przez sektor kryptografii. Klucz wskazany w manifeście musi
 * należeć do magazynu zaufanych kluczy, a po ustawieniu odcisku wymaganego musi mu odpowiadać.
 *
 * @param manifest Manifest wydania wraz z podpisem.
 * @param verification Magazyn zaufania, konfiguracja kryptografii i opcjonalny odcisk wymagany.
 * @returns Obietnica rozwiązywana po poprawnej weryfikacji.
 * @throws {@link UpdateError} Z kodem `ERR_UPDATE_KEY_MISMATCH`, `ERR_UPDATE_NO_TRUSTED_KEY` albo
 *   `ERR_UPDATE_SIGNATURE_INVALID`.
 */
async function verifyManifestSignature(manifest: ReleaseManifest, verification: ManifestVerification): Promise<void> {
  const { keyId } = manifest.signature;
  if (verification.pinnedKeyId !== undefined && verification.pinnedKeyId !== keyId) {
    throw new UpdateError("ERR_UPDATE_KEY_MISMATCH", "odcisk klucza w manifeście różni się od wymaganego odcisku klucza wydawcy");
  }
  if (!verification.trustStore.isTrusted(keyId, "ed25519")) {
    throw new UpdateError("ERR_UPDATE_NO_TRUSTED_KEY", `klucz podpisu manifestu nie należy do zaufanych kluczy: ${keyId}`);
  }
  const config: CryptoConfig = { ...verification.config, algorithms: ["ed25519"] };
  const result = await verifySignature({
    algorithm: "ed25519",
    data: canonicalManifest(manifest),
    signature: manifest.signature.value,
    config,
    trustStore: verification.trustStore,
    keyId,
  });
  if (!result.valid || !result.trusted) {
    throw new UpdateError("ERR_UPDATE_SIGNATURE_INVALID", `podpis manifestu jest nieprawidłowy: ${result.reason}`);
  }
}

export {
  MANIFEST_PRODUCT,
  MANIFEST_SCHEMA_VERSION,
  parseManifest,
  canonicalManifest,
  signManifest,
  verifyManifestSignature,
};
export type { ManifestArtifact, ManifestSignature, UnsignedManifest, ReleaseManifest, ManifestVerification };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
