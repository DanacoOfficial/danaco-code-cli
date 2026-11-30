// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/commit-verify
// Odpowiedzialność: Moduł weryfikuje podpis rewizji systemu kontroli wersji. Odczytuje
//   obiekt rewizji przez wstrzykiwanego wykonawcę poleceń, wydziela dane i podpis z
//   nagłówka podpisu, rozpoznaje schemat podpisu i deleguje weryfikację do dyspozytora.
//   Moduł nie modyfikuje repozytorium ani konfiguracji narzędzia kontroli wersji.
// Zależności: domyślny wykonawca poleceń oraz dyspozytor weryfikacji, a także typy
//   wykonawcy, konfiguracji, magazynu zaufania i wyniku weryfikacji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { spawnCommand } from "./command.ts";
import { ED25519_ARMOR_LABEL, unarmorEd25519 } from "./commit-sign.ts";
import { verifySignature } from "./verify.ts";
import type { CommandRunner } from "./command.ts";
import type { CryptoConfig, SignatureAlgorithm } from "./settings.ts";
import type { TrustStore } from "./trust-store.ts";
import type { VerifyResult } from "./verify.ts";

/** Prefiks wiersza nagłówka obiektu rewizji przenoszącego podpis. */
const SIGNATURE_HEADER = "gpgsig ";

/**
 * Wynik rozkładu obiektu rewizji: informacja o obecności podpisu, dane podpisane,
 * sam podpis, rozpoznany schemat podpisu oraz adres poczty autora zatwierdzenia.
 */
interface ParsedCommit {
  signed: boolean;
  payload: string;
  signature: string;
  algorithm: SignatureAlgorithm;
  committerEmail: string;
}

/**
 * Rozpoznaje schemat podpisu na podstawie treści podpisu rewizji.
 *
 * @param signature Treść podpisu wydzielona z obiektu rewizji.
 * @returns Schemat SSH dla podpisu w formacie SSH, schemat Ed25519 dla podpisu w opakowaniu
 *   Ed25519, w przeciwnym razie schemat OpenPGP.
 */
function detectAlgorithm(signature: string): SignatureAlgorithm {
  if (signature.includes("SSH SIGNATURE")) return "ssh";
  if (signature.includes(ED25519_ARMOR_LABEL)) return "ed25519";
  return "openpgp";
}

/**
 * Wydobywa adres poczty autora zatwierdzenia z danych rewizji.
 *
 * @param payload Dane rewizji pozbawione nagłówka podpisu.
 * @returns Adres poczty autora zatwierdzenia albo łańcuch pusty, gdy go nie odnaleziono.
 */
function committerEmail(payload: string): string {
  return /^committer [^<]*<([^>]*)>/m.exec(payload)?.[1] ?? "";
}

/**
 * Rozkłada surową treść obiektu rewizji na dane podpisane i podpis. Wiersze podpisu są
 * składane z nagłówka oraz następujących po nim wierszy kontynuacji, a dane podpisane
 * powstają przez usunięcie bloku podpisu z treści.
 *
 * @param raw Surowa treść obiektu rewizji.
 * @returns Struktura rozkładu rewizji; przy braku nagłówka podpisu pole obecności
 *   podpisu przyjmuje wartość fałsz, a dane podpisane równają się treści wejściowej.
 */
function parseSignedCommit(raw: string): ParsedCommit {
  const lines = raw.split("\n");
  const start = lines.findIndex((line) => line.startsWith(SIGNATURE_HEADER));
  if (start === -1) return { signed: false, payload: raw, signature: "", algorithm: "openpgp", committerEmail: committerEmail(raw) };
  const signatureLines = [lines[start]!.slice(SIGNATURE_HEADER.length)];
  let end = start + 1;
  while (end < lines.length && lines[end]!.startsWith(" ")) {
    signatureLines.push(lines[end]!.slice(1));
    end += 1;
  }
  const payload = [...lines.slice(0, start), ...lines.slice(end)].join("\n");
  const signature = signatureLines.join("\n");
  return { signed: true, payload, signature, algorithm: detectAlgorithm(signature), committerEmail: committerEmail(payload) };
}

/**
 * Żądanie weryfikacji podpisu rewizji: wskazanie rewizji, konfiguracja, magazyn zaufania
 * oraz opcjonalne parametry wykonania (katalog roboczy, nazwa narzędzia, wykonawca poleceń).
 */
interface CommitVerifyRequest {
  ref: string;
  config: CryptoConfig;
  trustStore: TrustStore;
  cwd?: string;
  gitBin?: string;
  runner?: CommandRunner;
}

/**
 * Wynik weryfikacji podpisu rewizji: informacja o możliwości odczytu rewizji, o obecności
 * podpisu, wynik weryfikacji (jeśli rewizja była podpisana) oraz czytelny powód rozstrzygnięcia.
 */
interface CommitVerifyResult {
  readable: boolean;
  signed: boolean;
  result: VerifyResult | undefined;
  reason: string;
}

/**
 * Weryfikuje podpis wskazanej rewizji. Odczytuje obiekt rewizji przez wykonawcę poleceń,
 * rozkłada go na dane i podpis, a następnie deleguje weryfikację do dyspozytora podpisów.
 *
 * @param request Żądanie weryfikacji ze wskazaniem rewizji i konfiguracją.
 * @returns Obietnica rozwiązywana wynikiem weryfikacji; niepowodzenie odczytu rewizji
 *   (pole readable równe fałsz) oraz brak podpisu dają wynik bez rozstrzygnięcia weryfikacji
 *   z odpowiednim powodem.
 */
async function verifyCommitSignature(request: CommitVerifyRequest): Promise<CommitVerifyResult> {
  const runner = request.runner ?? spawnCommand;
  const gitBin = request.gitBin ?? "git";
  const outcome = await runner({ argv: [gitBin, "cat-file", "commit", request.ref], ...(request.cwd !== undefined ? { cwd: request.cwd } : {}) });
  if (outcome.exitCode !== 0) return { readable: false, signed: false, result: undefined, reason: "nie udało się odczytać rewizji: " + outcome.stderr.trim() };
  const parsed = parseSignedCommit(outcome.stdout);
  if (!parsed.signed) return { readable: true, signed: false, result: undefined, reason: "rewizja bez podpisu" };
  const result = await verifySignature({
    algorithm: parsed.algorithm,
    data: parsed.payload,
    signature: parsed.algorithm === "ed25519" ? unarmorEd25519(parsed.signature) : parsed.signature,
    config: request.config,
    trustStore: request.trustStore,
    identity: parsed.committerEmail,
    namespace: "git",
    ...(request.runner !== undefined ? { runner: request.runner } : {}),
  });
  return { readable: true, signed: true, result, reason: result.reason };
}

export { verifyCommitSignature, parseSignedCommit };
export type { CommitVerifyRequest, CommitVerifyResult, ParsedCommit };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/commit-verify.
// ----------------------------------------------------------------------------
