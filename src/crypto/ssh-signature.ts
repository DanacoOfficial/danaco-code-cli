// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/ssh-signature
// Odpowiedzialność: Moduł weryfikuje podpisy SSH przy użyciu narzędzia ssh-keygen w
//   trybie weryfikacji, posługując się listą dopuszczonych sygnatariuszy zbudowaną z
//   materiału magazynu zaufania. Brak narzędzia jest zgłaszany jako niedostępność.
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
 * Żądanie weryfikacji podpisu SSH: podpisane dane, podpis, tożsamość sygnatariusza,
 * przestrzeń nazw podpisu, lista dopuszczonych sygnatariuszy oraz opcjonalna nazwa
 * narzędzia ssh-keygen i wstrzykiwany wykonawca poleceń.
 */
interface SshVerifyRequest {
  data: string;
  signature: string;
  identity: string;
  namespace: string;
  allowedSigners: string[];
  sshKeygenBin?: string;
  runner?: CommandRunner;
}

/**
 * Wynik weryfikacji podpisu SSH: dostępność narzędzia, poprawność podpisu, tożsamość
 * ustalona z komunikatu narzędzia oraz czytelny powód rozstrzygnięcia.
 */
interface SshSignatureResult {
  available: boolean;
  valid: boolean;
  identity: string | undefined;
  reason: string;
}

/**
 * Buduje pojedynczy wiersz listy dopuszczonych sygnatariuszy z tożsamości i materiału
 * klucza publicznego. Jeśli materiał już rozpoczyna się od danej tożsamości, pozostaje
 * niezmieniony; w przeciwnym razie tożsamość jest dopisywana przed kluczem.
 *
 * @param identity Tożsamość sygnatariusza.
 * @param publicKey Materiał klucza publicznego sygnatariusza.
 * @returns Wiersz w formacie listy dopuszczonych sygnatariuszy narzędzia ssh-keygen.
 */
function allowedSignersLine(identity: string, publicKey: string): string {
  const key = publicKey.trim();
  return key.startsWith(identity + " ") ? key : identity + " " + key;
}

/**
 * Weryfikuje podpis SSH wobec listy dopuszczonych sygnatariuszy. Dane listy oraz podpis
 * są zapisywane w tymczasowym katalogu, podpisane dane są przekazywane narzędziu przez
 * wejście standardowe, a katalog jest usuwany po zakończeniu operacji.
 *
 * @param request Żądanie weryfikacji z danymi, podpisem, tożsamością i listą sygnatariuszy.
 * @returns Obietnica rozwiązywana wynikiem weryfikacji; brak narzędzia (błąd ENOENT)
 *   daje wynik oznaczający niedostępność, a inny błąd wynik oznaczający niepowodzenie.
 * @sideEffect Tworzy i usuwa tymczasowy katalog z plikami listy sygnatariuszy i podpisu.
 */
async function verifySshSignature(request: SshVerifyRequest): Promise<SshSignatureResult> {
  const bin = request.sshKeygenBin ?? "ssh-keygen";
  const runner = request.runner ?? spawnCommand;
  const home = await mkdtemp(join(tmpdir(), "danaco-ssh-"));
  try {
    const signersPath = join(home, "allowed_signers");
    const sigPath = join(home, "payload.sig");
    await writeFile(signersPath, request.allowedSigners.join("\n") + "\n");
    await writeFile(sigPath, request.signature.endsWith("\n") ? request.signature : request.signature + "\n");
    const outcome = await runner({
      argv: [bin, "-Y", "verify", "-f", signersPath, "-I", request.identity, "-n", request.namespace, "-s", sigPath],
      stdin: request.data,
    });
    const valid = outcome.exitCode === 0;
    const matched = /Good "[^"]*" signature for (\S+)/.exec(outcome.stdout + outcome.stderr);
    return { available: true, valid, identity: matched?.[1] ?? (valid ? request.identity : undefined), reason: valid ? "podpis poprawny" : outcome.stderr.trim() || "podpis nieprawidłowy" };
  } catch (cause) {
    const reason = String(cause);
    if (reason.includes("ENOENT")) return { available: false, valid: false, identity: undefined, reason: "ssh-keygen niedostępne" };
    return { available: true, valid: false, identity: undefined, reason: "błąd weryfikacji ssh: " + reason };
  } finally {
    await rm(home, { recursive: true, force: true }).catch(() => undefined);
  }
}

export { verifySshSignature, allowedSignersLine };
export type { SshVerifyRequest, SshSignatureResult };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/ssh-signature.
// ----------------------------------------------------------------------------
