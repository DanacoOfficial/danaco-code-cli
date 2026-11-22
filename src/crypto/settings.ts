// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/settings
// Odpowiedzialność: Moduł definiuje grupę zmiennych konfiguracyjnych DANACO_CRYPTO_*
//   oraz rozwiązuje je do znormalizowanej konfiguracji warstwy kryptografii. Wartości
//   domyślne są neutralne: weryfikacja pozostaje wyłączona, polityki przyjmują stan
//   "off", a backend składu poświadczeń jest dobierany automatycznie według platformy.
// Zależności: moduł node:path (funkcja join), narzędzia konfiguracji (defineGroup,
//   readGroup, dataHome, typ EnvSource) oraz normalizacja algorytmu skrótu z modułu hash.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { join } from "node:path";
import { defineGroup, readGroup } from "../config/group.ts";
import { dataHome } from "../config/platform.ts";
import type { EnvSource } from "../config/env.ts";
import { normalizeDigest } from "./hash.ts";
import type { DigestAlgorithm } from "./hash.ts";

/** Polityka reakcji na wynik weryfikacji: brak egzekwowania, ostrzeżenie albo wymaganie. */
type VerifyPolicy = "off" | "warn" | "require";
/** Obsługiwane schematy podpisu: Ed25519, OpenPGP oraz SSH. */
type SignatureAlgorithm = "ed25519" | "openpgp" | "ssh";
/** Nazwa backendu składu poświadczeń, z wartością "auto" dobór według platformy. */
type KeychainBackendName = "auto" | "file" | "macos" | "windows" | "libsecret";

/**
 * Deklaracja grupy zmiennych środowiskowych DANACO_CRYPTO_* wraz z ich rodzajami
 * i wartościami domyślnymi. Grupa stanowi źródło surowych wartości konfiguracji sektora.
 */
const CRYPTO = defineGroup("CRYPTO", {
  VERIFY_ENABLED: { kind: "boolean", fallback: false },
  COMMIT_VERIFY_POLICY: { kind: "string", fallback: "off" },
  RELEASE_VERIFY_POLICY: { kind: "string", fallback: "off" },
  PLUGIN_VERIFY_POLICY: { kind: "string", fallback: "off" },
  ALGORITHMS: { kind: "list", fallback: ["ed25519"] },
  TRUSTED_KEYS: { kind: "list", fallback: [] },
  TRUSTED_KEYS_DIR: { kind: "optional" },
  GPG_BIN: { kind: "string", fallback: "gpg" },
  SSH_KEYGEN_BIN: { kind: "string", fallback: "ssh-keygen" },
  KEYCHAIN_BACKEND: { kind: "string", fallback: "auto" },
  KEYCHAIN_SERVICE: { kind: "string", fallback: "danaco-code" },
  KEYCHAIN_FILE_PATH: { kind: "optional" },
  SIGN_KEY_ID: { kind: "optional" },
  SIGN_ALGORITHM: { kind: "string", fallback: "ed25519" },
  DIGEST: { kind: "string", fallback: "sha256" },
});

/**
 * Znormalizowana konfiguracja warstwy kryptografii uzyskana z grupy zmiennych
 * środowiskowych. Zawiera stan włączenia weryfikacji, polityki dla poszczególnych
 * przedmiotów weryfikacji, zestaw dozwolonych algorytmów, materiał zaufanych kluczy,
 * nazwy narzędzi zewnętrznych oraz parametry składu poświadczeń i podpisywania.
 */
interface CryptoConfig {
  verifyEnabled: boolean;
  commitPolicy: VerifyPolicy;
  releasePolicy: VerifyPolicy;
  pluginPolicy: VerifyPolicy;
  algorithms: SignatureAlgorithm[];
  trustedKeys: string[];
  trustedKeysDir: string | undefined;
  gpgBin: string;
  sshKeygenBin: string;
  keychainBackend: KeychainBackendName;
  keychainService: string;
  keychainFilePath: string;
  signKeyId: string | undefined;
  signAlgorithm: SignatureAlgorithm;
  digest: DigestAlgorithm;
}

/** Pełna lista dopuszczalnych polityk weryfikacji. */
const VERIFY_POLICIES: readonly VerifyPolicy[] = ["off", "warn", "require"];
/** Pełna lista obsługiwanych schematów podpisu. */
const SIGNATURE_ALGORITHMS: readonly SignatureAlgorithm[] = ["ed25519", "openpgp", "ssh"];
/** Pełna lista nazw backendów składu poświadczeń. */
const KEYCHAIN_BACKENDS: readonly KeychainBackendName[] = ["auto", "file", "macos", "windows", "libsecret"];

/**
 * Normalizuje wartość konfiguracyjną polityki weryfikacji do wartości pewnej.
 *
 * @param value Nazwa polityki z konfiguracji.
 * @returns Rozpoznana polityka albo "off", gdy wartość jest nieznana.
 */
function normalizePolicy(value: string): VerifyPolicy {
  const lower = value.toLowerCase().trim();
  return (VERIFY_POLICIES as readonly string[]).includes(lower) ? (lower as VerifyPolicy) : "off";
}

/**
 * Normalizuje pojedynczą nazwę schematu podpisu do wartości pewnej.
 *
 * @param value Nazwa schematu podpisu z konfiguracji.
 * @param fallback Wartość zwracana, gdy nazwa jest nierozpoznana.
 * @returns Rozpoznany schemat podpisu albo wartość zastępcza.
 */
function normalizeAlgorithm(value: string, fallback: SignatureAlgorithm): SignatureAlgorithm {
  const lower = value.toLowerCase().trim();
  return (SIGNATURE_ALGORITHMS as readonly string[]).includes(lower) ? (lower as SignatureAlgorithm) : fallback;
}

/**
 * Normalizuje listę nazw schematów podpisu, odrzucając wartości nierozpoznane
 * i usuwając powtórzenia.
 *
 * @param values Lista nazw schematów podpisu z konfiguracji.
 * @returns Lista rozpoznanych, niepowtarzających się schematów; przy braku
 *   trafień lista zawierająca wyłącznie schemat Ed25519.
 */
function normalizeAlgorithms(values: string[]): SignatureAlgorithm[] {
  const picked = values.map((value) => value.toLowerCase().trim()).filter((value): value is SignatureAlgorithm => (SIGNATURE_ALGORITHMS as readonly string[]).includes(value));
  return picked.length > 0 ? [...new Set(picked)] : ["ed25519"];
}

/**
 * Normalizuje nazwę backendu składu poświadczeń do wartości pewnej.
 *
 * @param value Nazwa backendu z konfiguracji.
 * @returns Rozpoznana nazwa backendu albo "auto", gdy wartość jest nieznana.
 */
function normalizeBackend(value: string): KeychainBackendName {
  const lower = value.toLowerCase().trim();
  return (KEYCHAIN_BACKENDS as readonly string[]).includes(lower) ? (lower as KeychainBackendName) : "auto";
}

/**
 * Odczytuje grupę zmiennych DANACO_CRYPTO_* ze wskazanego źródła środowiska i buduje
 * znormalizowaną konfigurację warstwy kryptografii. Ścieżka pliku składu poświadczeń jest
 * rozwiązywana z katalogu danych, gdy konfiguracja nie podaje jej wprost.
 *
 * @param env Źródło zmiennych środowiskowych; domyślnie zmienne procesu.
 * @returns Znormalizowana konfiguracja warstwy kryptografii.
 */
function resolveCryptoConfig(env: EnvSource = process.env): CryptoConfig {
  const raw = readGroup(CRYPTO, env);
  return {
    verifyEnabled: raw.VERIFY_ENABLED,
    commitPolicy: normalizePolicy(raw.COMMIT_VERIFY_POLICY),
    releasePolicy: normalizePolicy(raw.RELEASE_VERIFY_POLICY),
    pluginPolicy: normalizePolicy(raw.PLUGIN_VERIFY_POLICY),
    algorithms: normalizeAlgorithms(raw.ALGORITHMS),
    trustedKeys: raw.TRUSTED_KEYS,
    trustedKeysDir: raw.TRUSTED_KEYS_DIR,
    gpgBin: raw.GPG_BIN,
    sshKeygenBin: raw.SSH_KEYGEN_BIN,
    keychainBackend: normalizeBackend(raw.KEYCHAIN_BACKEND),
    keychainService: raw.KEYCHAIN_SERVICE,
    keychainFilePath: raw.KEYCHAIN_FILE_PATH ?? join(dataHome({ env }), "keychain.json"),
    signKeyId: raw.SIGN_KEY_ID,
    signAlgorithm: normalizeAlgorithm(raw.SIGN_ALGORITHM, "ed25519"),
    digest: normalizeDigest(raw.DIGEST),
  };
}

export { CRYPTO, resolveCryptoConfig, normalizePolicy, normalizeAlgorithm, normalizeAlgorithms, normalizeBackend };
export { VERIFY_POLICIES, SIGNATURE_ALGORITHMS, KEYCHAIN_BACKENDS };
export type { CryptoConfig, VerifyPolicy, SignatureAlgorithm, KeychainBackendName };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/settings.
// ----------------------------------------------------------------------------
