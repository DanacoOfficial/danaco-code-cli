// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/openpgp
// Odpowiedzialność: Moduł jest adapterem weryfikacji podpisów OpenPGP opartym o systemowe
//   narzędzie gpg uruchamiane w izolowanym katalogu domowym. Brak narzędzia jest zgłaszany
//   jako niedostępność, a decyzję o skutku tej niedostępności podejmuje warstwa polityki
//   w module dyspozytora weryfikacji.
// Zależności: moduł node:fs/promises (mkdtemp, rm, writeFile), node:os (tmpdir),
//   node:path (join) oraz domyślny wykonawca poleceń z modułu command.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCommand } from "./command.ts";
import type { CommandRunner } from "./command.ts";

/**
 * Żądanie weryfikacji podpisu OpenPGP: dane, podpis, materiał zaufanych kluczy
 * publicznych oraz opcjonalna nazwa narzędzia gpg i wstrzykiwany wykonawca poleceń.
 */
interface OpenpgpVerifyRequest {
  data: Uint8Array | string;
  signature: Uint8Array | string;
  publicKeys: string[];
  gpgBin?: string;
  runner?: CommandRunner;
}

/**
 * Wynik weryfikacji OpenPGP: dostępność narzędzia, poprawność podpisu, identyfikator
 * klucza ustalony z komunikatu stanu oraz czytelny powód rozstrzygnięcia.
 */
interface OpenpgpResult {
  available: boolean;
  valid: boolean;
  keyId: string | undefined;
  reason: string;
}

/**
 * Sprawdza dostępność narzędzia gpg przez próbę odczytania jego wersji.
 *
 * @param gpgBin Nazwa lub ścieżka narzędzia gpg; domyślnie "gpg".
 * @param runner Wykonawca poleceń; domyślnie domyślny wykonawca modułu.
 * @returns Obietnica rozwiązywana wartością logiczną: prawda, gdy narzędzie jest
 *   dostępne i zwraca zerowy kod zakończenia; fałsz także przy błędzie uruchomienia.
 */
async function openpgpAvailable(gpgBin = "gpg", runner: CommandRunner = spawnCommand): Promise<boolean> {
  try {
    return (await runner({ argv: [gpgBin, "--version"] })).exitCode === 0;
  } catch {
    return false;
  }
}

/**
 * Odczytuje rozstrzygnięcie weryfikacji z komunikatu stanu narzędzia gpg.
 * Rozpoznaje wiersze VALIDSIG oraz GOODSIG jako podpis poprawny, a BADSIG jako
 * podpis nieprawidłowy, wydobywając identyfikator klucza, gdy jest obecny.
 *
 * @param status Treść komunikatu stanu narzędzia gpg.
 * @returns Para: rozstrzygnięcie poprawności podpisu oraz identyfikator klucza,
 *   jeśli został podany przez narzędzie.
 */
function parseStatus(status: string): { valid: boolean; keyId: string | undefined } {
  const validSig = /\[GNUPG:\] VALIDSIG ([0-9A-Fa-f]+)/.exec(status);
  if (validSig?.[1] !== undefined) return { valid: true, keyId: validSig[1] };
  const goodSig = /\[GNUPG:\] GOODSIG ([0-9A-Fa-f]+)/.exec(status);
  if (goodSig?.[1] !== undefined) return { valid: true, keyId: goodSig[1] };
  const badSig = /\[GNUPG:\] BADSIG ([0-9A-Fa-f]+)/.exec(status);
  return { valid: false, keyId: badSig?.[1] };
}

/**
 * Weryfikuje podpis OpenPGP wobec zaufanych kluczy publicznych. Operacja przebiega w
 * izolowanym, tymczasowym katalogu domowym narzędzia gpg, do którego importowane są
 * klucze oraz zapisywane dane i podpis; katalog jest usuwany po zakończeniu.
 *
 * @param request Żądanie weryfikacji z danymi, podpisem i materiałem kluczy.
 * @returns Obietnica rozwiązywana wynikiem weryfikacji; przy braku narzędzia wynik
 *   oznacza niedostępność, a przy błędzie operacji wynik oznacza podpis nieprawidłowy.
 * @sideEffect Tworzy i usuwa tymczasowy katalog domowy narzędzia gpg oraz pliki w nim.
 */
async function verifyOpenpgp(request: OpenpgpVerifyRequest): Promise<OpenpgpResult> {
  const gpgBin = request.gpgBin ?? "gpg";
  const runner = request.runner ?? spawnCommand;
  if (!(await openpgpAvailable(gpgBin, runner))) return { available: false, valid: false, keyId: undefined, reason: "gpg niedostępne" };
  const home = await mkdtemp(join(tmpdir(), "danaco-gpg-"));
  const base = ["--homedir", home, "--batch", "--no-tty"];
  try {
    const keysPath = join(home, "trusted.asc");
    await writeFile(keysPath, request.publicKeys.join("\n"));
    await runner({ argv: [gpgBin, ...base, "--import", keysPath] });
    const dataPath = join(home, "payload");
    const sigPath = join(home, "payload.sig");
    await writeFile(dataPath, Buffer.from(request.data));
    await writeFile(sigPath, Buffer.from(request.signature));
    const outcome = await runner({ argv: [gpgBin, ...base, "--status-fd=1", "--verify", sigPath, dataPath] });
    const parsed = parseStatus(outcome.stdout + "\n" + outcome.stderr);
    return { available: true, valid: parsed.valid, keyId: parsed.keyId, reason: parsed.valid ? "podpis poprawny" : "podpis nieprawidłowy" };
  } catch (cause) {
    return { available: true, valid: false, keyId: undefined, reason: "błąd weryfikacji gpg: " + String(cause) };
  } finally {
    await rm(home, { recursive: true, force: true }).catch(() => undefined);
  }
}

export { openpgpAvailable, verifyOpenpgp, parseStatus };
export type { OpenpgpVerifyRequest, OpenpgpResult };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/openpgp.
// ----------------------------------------------------------------------------
