// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: tools/git/signature-verification
// Odpowiedzialność: Moduł łączy narzędzia git z weryfikacją podpisów warstwy kryptografii.
//   Buduje weryfikator podpisów rewizji na podstawie zmiennych DANACO_CRYPTO_* i magazynu
//   zaufanych kluczy, a wynik każdej weryfikacji sprowadza do jednego z pięciu stanów:
//   zaufany, niezaufany, brak podpisu, pominięty albo nieodczytana rewizja. Brak
//   konfiguracji nie jest błędem: weryfikacja jest wówczas pomijana z czytelnym powodem.
// Zależności: konfiguracja, magazyn zaufania, weryfikacja rewizji i polityka z modułu
//   crypto oraz typ wykonawcy poleceń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { policyOutcome } from "../../crypto/verify.ts";
import { verifyCommitSignature } from "../../crypto/commit-verify.ts";
import { resolveCryptoConfig } from "../../crypto/settings.ts";
import { loadTrustStore } from "../../crypto/trust-store.ts";
import type { CommandRunner } from "../../crypto/command.ts";
import type { CryptoConfig, SignatureAlgorithm, VerifyPolicy } from "../../crypto/settings.ts";
import type { TrustStore, TrustStoreDeps } from "../../crypto/trust-store.ts";

/** Stan podpisu rewizji: zaufany, niezaufany, brak podpisu, weryfikacja pominięta albo rewizja nieodczytana. */
type SignatureStatus = "trusted" | "untrusted" | "unsigned" | "skipped" | "unreadable";

/**
 * Raport podpisu pojedynczej rewizji: stan, obowiązująca polityka rewizji, informacja
 * o blokadzie wynikającej z polityki, schemat i identyfikator klucza (gdy znane) oraz
 * czytelny powód rozstrzygnięcia.
 */
interface SignatureReport {
  status: SignatureStatus;
  signed: boolean;
  policy: VerifyPolicy;
  blocked: boolean;
  algorithm: SignatureAlgorithm | undefined;
  keyId: string | undefined;
  reason: string;
}

/** Opcje budowy weryfikatora: źródło zmiennych środowiska, wykonawca poleceń, nazwa narzędzia git i zależności plikowe magazynu zaufania. */
interface VerifierOptions {
  env?: Record<string, string | undefined>;
  runner?: CommandRunner;
  gitBin?: string;
  trustDeps?: TrustStoreDeps;
}

/** Weryfikator podpisów rewizji powiązany z jedną konfiguracją i jednym magazynem zaufania. */
interface SignatureVerifier {
  /** Konfiguracja warstwy kryptografii, według której pracuje weryfikator. */
  readonly config: CryptoConfig;
  /** Powód pominięcia weryfikacji albo wartość pominięta, gdy weryfikacja jest aktywna. */
  readonly skipReason: string | undefined;
  /** Weryfikuje podpis jednej rewizji w repozytorium wskazanym katalogiem roboczym. */
  verify(ref: string, cwd?: string): Promise<SignatureReport>;
  /** Weryfikuje podpisy wielu rewizji, nie więcej niż wskazany limit; pozostałe otrzymują stan pominięty. */
  verifyAll(refs: readonly string[], cwd?: string, limit?: number): Promise<SignatureReport[]>;
}

/** Domyślny największy zbiór rewizji weryfikowanych jednym wywołaniem wykazu. */
const DEFAULT_VERIFY_LIMIT = 50;

/** Powód pominięcia przy wyłączonej weryfikacji. */
const DISABLED_REASON = "weryfikacja podpisów wyłączona: ustaw DANACO_CRYPTO_VERIFY_ENABLED=true oraz zaufane klucze w DANACO_CRYPTO_TRUSTED_KEYS lub DANACO_CRYPTO_TRUSTED_KEYS_DIR";
/** Powód pominięcia przy pustym magazynie zaufania. */
const NO_KEYS_REASON = "brak zaufanych kluczy: ustaw DANACO_CRYPTO_TRUSTED_KEYS lub DANACO_CRYPTO_TRUSTED_KEYS_DIR";

/**
 * Buduje raport o stanie pominiętym.
 *
 * @param policy Obowiązująca polityka rewizji.
 * @param reason Powód pominięcia weryfikacji.
 * @returns Raport o stanie pominiętym, bez blokady.
 */
function skippedReport(policy: VerifyPolicy, reason: string): SignatureReport {
  return { status: "skipped", signed: false, policy, blocked: false, algorithm: undefined, keyId: undefined, reason };
}

/**
 * Weryfikuje rewizję przez warstwę kryptografii i sprowadza wynik do raportu.
 *
 * @param ref Nazwa lub skrót rewizji.
 * @param cwd Katalog roboczy repozytorium.
 * @param config Konfiguracja warstwy kryptografii.
 * @param trustStore Magazyn zaufanych kluczy.
 * @param options Opcje wykonawcy poleceń i narzędzia git.
 * @returns Raport podpisu rewizji.
 */
async function verifyOne(ref: string, cwd: string | undefined, config: CryptoConfig, trustStore: TrustStore, options: VerifierOptions): Promise<SignatureReport> {
  const outcome = await verifyCommitSignature({
    ref,
    config,
    trustStore,
    ...(cwd !== undefined ? { cwd } : {}),
    ...(options.gitBin !== undefined ? { gitBin: options.gitBin } : {}),
    ...(options.runner !== undefined ? { runner: options.runner } : {}),
  });
  const policy = config.commitPolicy;
  if (!outcome.readable) return { status: "unreadable", signed: false, policy, blocked: false, algorithm: undefined, keyId: undefined, reason: outcome.reason };
  if (!outcome.signed || outcome.result === undefined) {
    const blocked = policy === "require";
    return { status: "unsigned", signed: false, policy, blocked, algorithm: undefined, keyId: undefined, reason: outcome.reason };
  }
  const result = outcome.result;
  const trusted = result.valid && result.trusted;
  const effect = policyOutcome(policy, result);
  return { status: trusted ? "trusted" : "untrusted", signed: true, policy, blocked: effect.blocked, algorithm: result.algorithm, keyId: result.keyId, reason: result.reason };
}

/**
 * Tworzy weryfikator podpisów rewizji. Konfiguracja pochodzi ze zmiennych DANACO_CRYPTO_*.
 * Gdy weryfikacja jest wyłączona albo magazyn zaufania jest pusty, weryfikator nie uruchamia
 * żadnego procesu, a każde żądanie kończy się stanem pominiętym z powodem pominięcia.
 *
 * @param options Opcje budowy: źródło środowiska, wykonawca poleceń, narzędzie git i zależności plikowe.
 * @returns Obietnica rozwiązywana weryfikatorem podpisów rewizji.
 */
async function createSignatureVerifier(options: VerifierOptions = {}): Promise<SignatureVerifier> {
  const config = resolveCryptoConfig(options.env ?? process.env);
  const store = config.verifyEnabled ? await loadTrustStore(config, options.trustDeps) : undefined;
  const skipReason = store === undefined ? DISABLED_REASON : store.size === 0 ? NO_KEYS_REASON : undefined;
  const verify = async (ref: string, cwd?: string): Promise<SignatureReport> => {
    if (store === undefined || skipReason !== undefined) return skippedReport(config.commitPolicy, skipReason ?? DISABLED_REASON);
    return verifyOne(ref, cwd, config, store, options);
  };
  const verifyAll = async (refs: readonly string[], cwd?: string, limit = DEFAULT_VERIFY_LIMIT): Promise<SignatureReport[]> => {
    const reports: SignatureReport[] = [];
    for (const [index, ref] of refs.entries()) {
      reports.push(index < limit ? await verify(ref, cwd) : skippedReport(config.commitPolicy, "przekroczono limit weryfikacji: " + String(limit) + " rewizji"));
    }
    return reports;
  };
  return { config, skipReason, verify, verifyAll };
}

/** Polskie nazwy stanów podpisu stosowane w wierszach wyniku narzędzi. */
const STATUS_LABELS: Record<SignatureStatus, string> = {
  trusted: "zaufany",
  untrusted: "niezaufany",
  unsigned: "brak podpisu",
  skipped: "weryfikacja pominięta",
  unreadable: "rewizja nieodczytana",
};

/**
 * Składa jednowierszowy opis podpisu rewizji do wyniku tekstowego narzędzia.
 *
 * @param report Raport podpisu rewizji.
 * @returns Wiersz w postaci „podpis: stan (schemat, klucz) — powód”.
 */
function signatureLine(report: SignatureReport): string {
  const details = [report.algorithm, report.keyId === undefined ? undefined : "klucz " + report.keyId].filter((part): part is string => part !== undefined);
  const suffix = details.length > 0 ? " (" + details.join(", ") + ")" : "";
  const blocked = report.blocked ? " [polityka: require]" : "";
  return "podpis: " + STATUS_LABELS[report.status] + suffix + " — " + report.reason + blocked;
}

/**
 * Przekształca raport podpisu na dane strukturalne wyniku narzędzia, w nazwach pól
 * zgodnych z konwencją danych narzędzi git.
 *
 * @param report Raport podpisu rewizji.
 * @returns Obiekt danych z polami: status, signed, policy, blocked, algorithm, key_id, reason.
 */
function signatureData(report: SignatureReport): Record<string, unknown> {
  return { status: report.status, signed: report.signed, policy: report.policy, blocked: report.blocked, algorithm: report.algorithm ?? null, key_id: report.keyId ?? null, reason: report.reason };
}

export { createSignatureVerifier, signatureLine, signatureData, STATUS_LABELS, DEFAULT_VERIFY_LIMIT };
export type { SignatureStatus, SignatureReport, SignatureVerifier, VerifierOptions };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: tools/git/signature-verification.
// ----------------------------------------------------------------------------
