// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/src/commit-sign-local.ts
// Responsibility:   Podpisuje surową treść rewizji lokalnie programami OpenPGP (gpg) i SSH (ssh-keygen) i wstawia podpis do nagłówka rewizji, aby rewizję utworzoną na celu zdalnym podpisać kluczem dostępnym wyłącznie na hoście lokalnym.
// Dependencies:     moduły command, commit-sign i errors pakietu crypto.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { spawnCommand } from "./command.ts";
import type { CommandResult, CommandRunner } from "./command.ts";
import { embedCommitSignature, hasCommitSignature } from "./commit-sign.ts";
import { CryptoError } from "./errors.ts";

/** To przestrzeń nazw podpisu SSH stosowana przez narzędzie git dla rewizji. */
const SSH_NAMESPACE = "git";

/** To domyślna nazwa programu OpenPGP. */
const DEFAULT_GPG = "gpg";

/** To domyślna nazwa programu podpisu SSH. */
const DEFAULT_SSH_KEYGEN = "ssh-keygen";

/**
 * To żądanie podpisania rewizji programem lokalnym: surowa treść rewizji, schemat podpisu, identyfikator klucza, nazwy programów
 * oraz opcjonalny wykonawca poleceń hosta lokalnego.
 */
interface LocalSignRequest {
  raw: string;
  algorithm: "openpgp" | "ssh";
  /** To identyfikator klucza OpenPGP albo ścieżka pliku klucza SSH (prywatnego albo publicznego klucza z agenta). */
  keyId: string;
  gpgBin?: string;
  sshKeygenBin?: string;
  runner?: CommandRunner;
}

/**
 * Podpisuje surową treść rewizji lokalnym programem gpg albo ssh-keygen i zwraca treść rewizji z podpisem w nagłówku. Podpisywane są
 * bajty treści rewizji bez nagłówka podpisu, tak jak robi to narzędzie git, więc podpis jest rozpoznawany przez weryfikację natywną.
 *
 * @param request Żądanie podpisania.
 * @returns Obietnica rozwiązywana treścią rewizji z nagłówkiem podpisu.
 * @throws CryptoError o kodzie ERR_CRYPTO_COMMIT_SIGNED, gdy rewizja zawiera już podpis.
 * @throws CryptoError o kodzie ERR_CRYPTO_SIGN_UNAVAILABLE, gdy program podpisujący nie istnieje.
 * @throws CryptoError o kodzie ERR_CRYPTO_SIGN_FAILED, gdy program zakończył się niepowodzeniem albo nie zwrócił podpisu.
 */
async function signCommitObjectLocally(request: LocalSignRequest): Promise<string> {
  if (hasCommitSignature(request.raw)) throw new CryptoError("ERR_CRYPTO_COMMIT_SIGNED", "rewizja zawiera już podpis");
  const runner = request.runner ?? spawnCommand;
  const argv =
    request.algorithm === "openpgp"
      ? [request.gpgBin ?? DEFAULT_GPG, "--batch", "--no-tty", "--armor", "--detach-sign", "--local-user", request.keyId]
      : [request.sshKeygenBin ?? DEFAULT_SSH_KEYGEN, "-Y", "sign", "-n", SSH_NAMESPACE, "-f", request.keyId];
  let outcome: CommandResult;
  try {
    outcome = await runner({ argv, stdin: request.raw });
  } catch (cause) {
    if (String(cause).includes("ENOENT")) throw new CryptoError("ERR_CRYPTO_SIGN_UNAVAILABLE", "program podpisujący niedostępny: " + (argv[0] ?? ""), { cause });
    throw new CryptoError("ERR_CRYPTO_SIGN_FAILED", "podpisanie lokalne nie powiodło się: " + String(cause), { cause });
  }
  const signature = outcome.stdout.trim();
  if (outcome.exitCode !== 0 || signature === "") {
    throw new CryptoError("ERR_CRYPTO_SIGN_FAILED", "podpisanie lokalne nie powiodło się: " + (outcome.stderr.trim() || "program nie zwrócił podpisu"));
  }
  return embedCommitSignature(request.raw, signature);
}

export { signCommitObjectLocally };
export type { LocalSignRequest };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
