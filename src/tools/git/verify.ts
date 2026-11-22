// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: tools/git/verify
// Odpowiedzialność: Moduł realizuje weryfikację podpisów rewizji na potrzeby narzędzia
//   GitVerify oraz kontroli polityki przed operacjami git. Przyjmuje listę rewizji albo zakres,
//   rozwija zakres poleceniem rev-list, weryfikuje każdą rewizję przez warstwę kryptografii
//   i składa wynik: raporty rewizji, rozstrzygnięcie polityki (czy operację należy zablokować),
//   wiersze tekstowe oraz dane strukturalne.
// Zależności: weryfikator podpisów rewizji z modułu signature-verification oraz wykonawca
//   poleceń z modułu crypto.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { spawnCommand } from "../../crypto/command.ts";
import { DEFAULT_VERIFY_LIMIT, createSignatureVerifier, signatureData, signatureLine } from "./signature-verification.ts";
import type { CommandRunner } from "../../crypto/command.ts";
import type { VerifyPolicy } from "../../crypto/settings.ts";
import type { SignatureReport, VerifierOptions } from "./signature-verification.ts";

/** Żądanie weryfikacji: rewizje wprost albo zakres, katalog repozytorium, limit i zależności wstrzykiwane. */
interface VerifyCommitsRequest {
  /** Nazwy lub skróty rewizji; przy braku oraz braku zakresu weryfikowana jest rewizja HEAD. */
  refs?: readonly string[];
  /** Zakres rewizji w składni git, na przykład `origin/main..HEAD`; rozwijany poleceniem rev-list. */
  range?: string;
  cwd?: string;
  /** Największa liczba weryfikowanych rewizji; pozostałe otrzymują stan pominięty. */
  limit?: number;
  gitBin?: string;
  runner?: CommandRunner;
  env?: VerifierOptions["env"];
  trustDeps?: VerifierOptions["trustDeps"];
}

/** Raport jednej rewizji: skrót lub nazwa rewizji wraz z raportem podpisu. */
interface CommitVerification {
  ref: string;
  report: SignatureReport;
}

/** Rozstrzygnięcie polityki dla zbioru rewizji: blokada, polityka oraz rewizje, które ją wywołały. */
interface PolicyVerdict {
  policy: VerifyPolicy;
  blocked: boolean;
  offenders: string[];
  message: string;
}

/** Wynik weryfikacji zbioru rewizji: raporty, rozstrzygnięcie polityki, tekst i dane strukturalne. */
interface VerifyCommitsResult {
  verifications: CommitVerification[];
  verdict: PolicyVerdict;
  text: string;
  data: Record<string, unknown>;
}

/** Długość skróconego skrótu rewizji w wierszach wyniku. */
const SHORT_HASH_LENGTH = 12;

/**
 * Rozwija zakres rewizji do listy skrótów poleceniem rev-list.
 *
 * @param range Zakres rewizji w składni git.
 * @param limit Największa liczba rewizji do pobrania; pobierana jest jedna więcej, aby wykryć przekroczenie.
 * @param git Nazwa lub ścieżka programu git.
 * @param runner Wykonawca poleceń.
 * @param cwd Katalog roboczy repozytorium.
 * @returns Lista skrótów rewizji, od najnowszej.
 * @throws Error, gdy zakres jest niepoprawny albo polecenie zakończyło się niepowodzeniem.
 */
async function expandRange(range: string, limit: number, git: string, runner: CommandRunner, cwd: string | undefined): Promise<string[]> {
  const result = await runner({ argv: [git, "rev-list", "--max-count=" + String(limit + 1), range, "--"], ...(cwd !== undefined ? { cwd } : {}) });
  if (result.exitCode !== 0) throw new Error("nie udało się rozwinąć zakresu „" + range + "”: " + result.stderr.trim());
  return result.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/**
 * Wyznacza rozstrzygnięcie polityki dla raportów rewizji. Blokadę powodują wyłącznie raporty
 * oznaczone jako blokujące przez weryfikator, czyli niezaufane lub niepodpisane rewizje przy
 * polityce require; polityka warn jedynie wymienia rewizje bez zaufanego podpisu.
 *
 * @param verifications Raporty rewizji.
 * @param policy Obowiązująca polityka weryfikacji rewizji.
 * @returns Rozstrzygnięcie polityki z listą rewizji, które ją wywołały.
 */
function judgeVerifications(verifications: readonly CommitVerification[], policy: VerifyPolicy): PolicyVerdict {
  const blocking = verifications.filter((item) => item.report.blocked).map((item) => item.ref);
  const untrusted = verifications.filter((item) => item.report.status === "untrusted" || item.report.status === "unsigned").map((item) => item.ref);
  if (blocking.length > 0) return { policy, blocked: true, offenders: blocking, message: "polityka require blokuje operację: rewizje bez zaufanego podpisu: " + blocking.join(", ") };
  if (policy === "warn" && untrusted.length > 0) return { policy, blocked: false, offenders: untrusted, message: "ostrzeżenie: rewizje bez zaufanego podpisu: " + untrusted.join(", ") };
  return { policy, blocked: false, offenders: [], message: "polityka nie zgłasza zastrzeżeń" };
}

/**
 * Weryfikuje podpisy rewizji wskazanych wprost albo zakresem i ocenia wynik według polityki
 * DANACO_CRYPTO_COMMIT_VERIFY_POLICY. Gdy weryfikacja jest wyłączona albo magazyn zaufania jest
 * pusty, każda rewizja otrzymuje stan pominięty z powodem, a polityka nie blokuje operacji.
 *
 * @param request Żądanie weryfikacji.
 * @returns Obietnica rozwiązywana wynikiem weryfikacji.
 * @throws Error, gdy zakres rewizji jest niepoprawny.
 */
async function verifyCommits(request: VerifyCommitsRequest = {}): Promise<VerifyCommitsResult> {
  const runner = request.runner ?? spawnCommand;
  const git = request.gitBin ?? "git";
  const limit = request.limit ?? DEFAULT_VERIFY_LIMIT;
  const verifier = await createSignatureVerifier({
    ...(request.env !== undefined ? { env: request.env } : {}),
    runner,
    gitBin: git,
    ...(request.trustDeps !== undefined ? { trustDeps: request.trustDeps } : {}),
  });
  const refs = request.range !== undefined ? await expandRange(request.range, limit, git, runner, request.cwd) : [...(request.refs ?? ["HEAD"])];
  const reports = await verifier.verifyAll(refs, request.cwd, limit);
  const verifications = refs.map((ref, index) => ({ ref, report: reports[index] as SignatureReport }));
  const verdict = judgeVerifications(verifications, verifier.config.commitPolicy);
  const lines = verifications.map((item) => item.ref.slice(0, SHORT_HASH_LENGTH) + " " + signatureLine(item.report));
  if (verifier.skipReason !== undefined) lines.unshift("weryfikacja pominięta: " + verifier.skipReason);
  lines.push("polityka " + verdict.policy + ": " + verdict.message);
  const data = {
    policy: verdict.policy,
    blocked: verdict.blocked,
    offenders: verdict.offenders,
    commits: verifications.map((item) => ({ ref: item.ref, ...signatureData(item.report) })),
  };
  return { verifications, verdict, text: lines.join("\n"), data };
}

export { verifyCommits, judgeVerifications };
export type { VerifyCommitsRequest, VerifyCommitsResult, CommitVerification, PolicyVerdict };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: tools/git/verify.
// ----------------------------------------------------------------------------
