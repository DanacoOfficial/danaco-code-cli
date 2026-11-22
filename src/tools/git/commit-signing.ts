// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: tools/git/commit-signing
// Odpowiedzialność: Moduł umożliwia podpisywanie rewizji tworzonych przez narzędzia git.
//   Na podstawie zmiennych DANACO_CRYPTO_* wyznacza plan podpisywania: dla schematów
//   OpenPGP i SSH wskazuje ustawienia i argumenty natywnego podpisywania polecenia
//   tworzącego rewizję, a dla schematu Ed25519 podpisuje świeżo utworzoną rewizję kluczem
//   ze składu poświadczeń. Gdy klucz podpisu nie jest skonfigurowany, podpisywanie nie
//   jest wymuszane, a wynik zawiera czytelną informację o jego niewykonaniu.
// Zależności: konfiguracja, skład poświadczeń, podpisywanie obiektu rewizji i wykonawca
//   poleceń z modułu crypto.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { spawnCommand } from "../../crypto/command.ts";
import { hasCommitSignature, signCommitObject } from "../../crypto/commit-sign.ts";
import { createKeychain } from "../../crypto/keychain/index.ts";
import { resolveCryptoConfig } from "../../crypto/settings.ts";
import type { CommandRunner } from "../../crypto/command.ts";
import type { Keychain } from "../../crypto/keychain/index.ts";
import type { CryptoConfig, SignatureAlgorithm } from "../../crypto/settings.ts";
import type { EnvSource } from "../../config/env.ts";

/** Sposób podpisania rewizji: brak, natywnie przez narzędzie git albo przez dopisanie podpisu Ed25519. */
type CommitSigningMode = "disabled" | "native" | "ed25519";

/**
 * Plan podpisywania rewizji: sposób podpisania, schemat i identyfikator klucza, ustawienia
 * konfiguracji git w postaci „klucz=wartość”, argumenty polecenia tworzącego rewizję oraz
 * czytelny opis stanu planu.
 */
interface CommitSigningPlan {
  mode: CommitSigningMode;
  algorithm: SignatureAlgorithm;
  keyId: string | undefined;
  /** Ustawienia konfiguracji git do przekazania jako `-c klucz=wartość` przed poleceniem tworzącym rewizję. */
  config: string[];
  /** Argumenty polecenia tworzącego rewizję włączające natywne podpisywanie. */
  commitArgs: string[];
  reason: string;
  /** Prawda, gdy wywołujący zażądał podpisania jawnie (`sign: true`); brak podpisu jest wówczas niepowodzeniem. */
  required: boolean;
}

/** Opcje planowania podpisywania: jawne żądanie albo wyłączenie podpisu dla pojedynczej operacji. */
interface CommitSigningOptions {
  /** `true` wymaga podpisu, `false` go wyłącza; pominięcie pozostawia decyzję konfiguracji. */
  sign?: boolean;
}

/** Wynik podpisywania rewizji: stan, schemat, klucz, skrót rewizji po podpisaniu oraz powód rozstrzygnięcia. */
interface CommitSigningOutcome {
  status: "signed" | "not_requested" | "failed";
  algorithm: SignatureAlgorithm | undefined;
  keyId: string | undefined;
  hash: string;
  reason: string;
}

/** Żądanie domknięcia podpisywania: plan, konfiguracja, katalog repozytorium oraz zależności wstrzykiwane. */
interface FinalizeRequest {
  plan: CommitSigningPlan;
  config: CryptoConfig;
  cwd?: string;
  gitBin?: string;
  runner?: CommandRunner;
  keychain?: Keychain;
}

/** Powód niewykonania podpisywania przy braku skonfigurowanego klucza. */
const NOT_CONFIGURED_REASON = "podpisywanie nieskonfigurowane: ustaw DANACO_CRYPTO_SIGN_KEY_ID (oraz DANACO_CRYPTO_SIGN_ALGORITHM)";

/**
 * Wyznacza plan podpisywania rewizji z konfiguracji. Brak identyfikatora klucza podpisu daje
 * plan wyłączony; podpisywanie nie jest wymuszane.
 *
 * @param config Konfiguracja warstwy kryptografii.
 * @param options Opcje operacji: `sign: false` wyłącza podpisywanie, a `sign: true` czyni je wymaganym.
 * @returns Plan podpisywania; dla schematów OpenPGP i SSH z ustawieniami oraz argumentami
 *   natywnego podpisywania, dla schematu Ed25519 bez argumentów (podpis dopisywany po rewizji).
 */
function planCommitSigning(config: CryptoConfig, options: CommitSigningOptions = {}): CommitSigningPlan {
  const keyId = config.signKeyId;
  const algorithm = config.signAlgorithm;
  const required = options.sign === true;
  if (options.sign === false) return { mode: "disabled", algorithm, keyId: undefined, config: [], commitArgs: [], reason: "podpisywanie wyłączone parametrem sign=false", required: false };
  if (keyId === undefined || keyId.trim() === "") return { mode: "disabled", algorithm, keyId: undefined, config: [], commitArgs: [], reason: NOT_CONFIGURED_REASON, required };
  if (algorithm === "openpgp") return { mode: "native", algorithm, keyId, config: ["gpg.format=openpgp", "gpg.program=" + config.gpgBin], commitArgs: ["--gpg-sign=" + keyId], reason: "podpisywanie natywne OpenPGP", required };
  if (algorithm === "ssh") return { mode: "native", algorithm, keyId, config: ["gpg.format=ssh", "gpg.ssh.program=" + config.sshKeygenBin], commitArgs: ["--gpg-sign=" + keyId], reason: "podpisywanie natywne SSH", required };
  return { mode: "ed25519", algorithm, keyId, config: [], commitArgs: [], reason: "podpis Ed25519 dopisywany po utworzeniu rewizji", required };
}

/**
 * Wyznacza plan podpisywania rewizji bezpośrednio ze zmiennych środowiska.
 *
 * @param env Źródło zmiennych środowiska; domyślnie zmienne procesu.
 * @param options Opcje operacji przekazywane do planowania.
 * @returns Konfiguracja warstwy kryptografii wraz z planem podpisywania.
 */
function resolveCommitSigning(env: EnvSource = process.env, options: CommitSigningOptions = {}): { config: CryptoConfig; plan: CommitSigningPlan } {
  const config = resolveCryptoConfig(env);
  return { config, plan: planCommitSigning(config, options) };
}

/**
 * Buduje wynik podpisywania.
 *
 * @param status Stan podpisywania.
 * @param plan Plan podpisywania.
 * @param hash Skrót rewizji po operacji; pusty, gdy nieznany.
 * @param reason Powód rozstrzygnięcia.
 * @returns Wynik podpisywania rewizji.
 */
function outcome(status: CommitSigningOutcome["status"], plan: CommitSigningPlan, hash: string, reason: string): CommitSigningOutcome {
  return { status, algorithm: plan.mode === "disabled" ? undefined : plan.algorithm, keyId: plan.keyId, hash, reason };
}

/**
 * Domyka podpisywanie świeżo utworzonej rewizji HEAD. Dla planu wyłączonego zwraca informację
 * o niewykonaniu podpisywania. Dla podpisywania natywnego potwierdza, że rewizja zawiera podpis.
 * Dla schematu Ed25519 pobiera klucz ze składu poświadczeń, podpisuje obiekt rewizji, zapisuje
 * go w bazie obiektów i przesuwa bieżącą gałąź na podpisaną rewizję z kontrolą poprzedniej
 * wartości; operacja dotyczy wyłącznie rewizji utworzonej tuż wcześniej.
 *
 * @param request Żądanie domknięcia podpisywania.
 * @returns Obietnica rozwiązywana wynikiem podpisywania; niepowodzenie nie jest zgłaszane
 *   wyjątkiem, lecz stanem „failed” z powodem.
 * @sideEffect Dla schematu Ed25519 zapisuje nowy obiekt rewizji i aktualizuje wskazanie HEAD.
 */
async function finalizeCommitSigning(request: FinalizeRequest): Promise<CommitSigningOutcome> {
  const plan = request.plan;
  if (plan.mode === "disabled") return outcome(plan.required ? "failed" : "not_requested", plan, "", plan.reason);
  const runner = request.runner ?? spawnCommand;
  const git = request.gitBin ?? "git";
  const cwd = request.cwd !== undefined ? { cwd: request.cwd } : {};
  const read = await runner({ argv: [git, "cat-file", "commit", "HEAD"], ...cwd });
  if (read.exitCode !== 0) return outcome("failed", plan, "", "nie udało się odczytać rewizji: " + read.stderr.trim());
  const head = await runner({ argv: [git, "rev-parse", "HEAD"], ...cwd });
  const oldHash = head.stdout.trim();
  if (plan.mode === "native") {
    return hasCommitSignature(read.stdout)
      ? outcome("signed", plan, oldHash, plan.reason)
      : outcome("failed", plan, oldHash, "narzędzie git nie dołączyło podpisu; sprawdź ustawienia DANACO_CRYPTO_SIGN_KEY_ID i narzędzia podpisującego");
  }
  if (hasCommitSignature(read.stdout)) return outcome("signed", plan, oldHash, "rewizja zawiera już podpis");
  const keychain = request.keychain ?? createKeychain(request.config);
  const privateKey = await keychain.get(plan.keyId ?? "");
  if (privateKey === undefined) return outcome("failed", plan, oldHash, "brak klucza podpisu w składzie poświadczeń: " + (plan.keyId ?? ""));
  let signed: string;
  try {
    signed = signCommitObject(read.stdout, privateKey);
  } catch (cause) {
    return outcome("failed", plan, oldHash, "podpisanie rewizji nie powiodło się: " + (cause instanceof Error ? cause.message : String(cause)));
  }
  const written = await runner({ argv: [git, "hash-object", "-t", "commit", "-w", "--stdin"], stdin: signed, ...cwd });
  const newHash = written.stdout.trim();
  if (written.exitCode !== 0 || newHash === "") return outcome("failed", plan, oldHash, "zapis podpisanej rewizji nie powiódł się: " + written.stderr.trim());
  const moved = await runner({ argv: [git, "update-ref", "-m", "podpisanie rewizji", "HEAD", newHash, oldHash], ...cwd });
  if (moved.exitCode !== 0) return outcome("failed", plan, oldHash, "aktualizacja HEAD nie powiodła się: " + moved.stderr.trim());
  return outcome("signed", plan, newHash, plan.reason);
}

/**
 * Składa jednowierszowy opis wyniku podpisywania do wyniku tekstowego narzędzia.
 *
 * @param result Wynik podpisywania rewizji.
 * @returns Wiersz w postaci „podpisanie: stan (schemat, klucz) — powód”.
 */
function signingLine(result: CommitSigningOutcome): string {
  const labels = { signed: "podpisano", not_requested: "niewykonane", failed: "niepowodzenie" } as const;
  const details = [result.algorithm, result.keyId === undefined ? undefined : "klucz " + result.keyId].filter((part): part is string => part !== undefined);
  return "podpisanie: " + labels[result.status] + (details.length > 0 ? " (" + details.join(", ") + ")" : "") + " — " + result.reason;
}

/**
 * Przekształca wynik podpisywania na dane strukturalne wyniku narzędzia.
 *
 * @param result Wynik podpisywania rewizji.
 * @returns Obiekt danych z polami: status, algorithm, key_id, hash, reason.
 */
function signingData(result: CommitSigningOutcome): Record<string, unknown> {
  return { status: result.status, algorithm: result.algorithm ?? null, key_id: result.keyId ?? null, hash: result.hash, reason: result.reason };
}

export { planCommitSigning, resolveCommitSigning, finalizeCommitSigning, signingLine, signingData };
export type { CommitSigningMode, CommitSigningPlan, CommitSigningOptions, CommitSigningOutcome, FinalizeRequest };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: tools/git/commit-signing.
// ----------------------------------------------------------------------------
