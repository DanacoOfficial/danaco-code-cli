// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/commit-sign-local.test.ts
// Responsibility:   Testy lokalnego podpisu rewizji: argumenty programów gpg i ssh-keygen, wstawienie podpisu do nagłówka, odmowa dla rewizji już podpisanej oraz błędy wykonania (brak programu, kod niezerowy, pusty podpis, wyjątek wykonawcy).
// Dependencies:     bun:test, moduły commit-sign, commit-sign-local, command i errors pakietu crypto.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { CommandInput, CommandResult } from "@danaco-code-cli/crypto/command.ts";
import { embedCommitSignature, hasCommitSignature } from "@danaco-code-cli/crypto/commit-sign.ts";
import { signCommitObjectLocally } from "@danaco-code-cli/crypto/commit-sign-local.ts";
import { CryptoError } from "@danaco-code-cli/crypto/errors.ts";

/** Surowa treść rewizji bez podpisu. */
const RAW = "tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904\nauthor A <a@example.org> 1 +0000\ncommitter A <a@example.org> 1 +0000\n\nopis zmiany\n";

/** Podpis OpenPGP w postaci pancerza. */
const SIGNATURE = "-----BEGIN PGP SIGNATURE-----\n\niQEzBAABCAAdFiEE\n=abcd\n-----END PGP SIGNATURE-----";

/** Zapamiętane wywołania wykonawcy próbnego. */
function recorder(result: CommandResult): { calls: CommandInput[]; run: (input: CommandInput) => Promise<CommandResult> } {
  const calls: CommandInput[] = [];
  return {
    calls,
    run: async (input) => {
      calls.push(input);
      return result;
    },
  };
}

/** Oczekuje błędu podpisu i zwraca jego kod. */
async function failureCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CryptoError) return error.code;
    throw error;
  }
  throw new Error("oczekiwano błędu");
}

test("an OpenPGP signature is requested from gpg over the raw commit and embedded in the header", async () => {
  const probe = recorder({ exitCode: 0, stdout: `${SIGNATURE}\n`, stderr: "" });
  const signed = await signCommitObjectLocally({ raw: RAW, algorithm: "openpgp", keyId: "ABCD1234", runner: probe.run });
  expect(probe.calls).toEqual([{ argv: ["gpg", "--batch", "--no-tty", "--armor", "--detach-sign", "--local-user", "ABCD1234"], stdin: RAW }]);
  expect(hasCommitSignature(signed)).toBe(true);
  expect(signed).toBe(embedCommitSignature(RAW, SIGNATURE));
  expect(signed.endsWith("opis zmiany\n")).toBe(true);
});

test("an SSH signature is requested from ssh-keygen in the git namespace", async () => {
  const probe = recorder({ exitCode: 0, stdout: "-----BEGIN SSH SIGNATURE-----\nAAAA\n-----END SSH SIGNATURE-----\n", stderr: "" });
  const signed = await signCommitObjectLocally({ raw: RAW, algorithm: "ssh", keyId: "/klucze/id_ed25519.pub", runner: probe.run });
  expect(probe.calls[0]?.argv).toEqual(["ssh-keygen", "-Y", "sign", "-n", "git", "-f", "/klucze/id_ed25519.pub"]);
  expect(probe.calls[0]?.stdin).toBe(RAW);
  expect(hasCommitSignature(signed)).toBe(true);
});

test("the names of the programs can be replaced", async () => {
  const probe = recorder({ exitCode: 0, stdout: SIGNATURE, stderr: "" });
  await signCommitObjectLocally({ raw: RAW, algorithm: "openpgp", keyId: "K", gpgBin: "/opt/gpg2", runner: probe.run });
  await signCommitObjectLocally({ raw: RAW, algorithm: "ssh", keyId: "K", sshKeygenBin: "/opt/ssh-keygen", runner: probe.run });
  expect(probe.calls.map((call) => call.argv[0])).toEqual(["/opt/gpg2", "/opt/ssh-keygen"]);
});

test("a commit that already carries a signature is refused before any program runs", async () => {
  const probe = recorder({ exitCode: 0, stdout: SIGNATURE, stderr: "" });
  const signed = embedCommitSignature(RAW, SIGNATURE);
  expect(await failureCode(signCommitObjectLocally({ raw: signed, algorithm: "openpgp", keyId: "K", runner: probe.run }))).toBe("ERR_CRYPTO_COMMIT_SIGNED");
  expect(probe.calls).toHaveLength(0);
});

test("a missing program is reported as unavailable", async () => {
  const run = async (): Promise<CommandResult> => {
    throw new Error("spawn gpg ENOENT");
  };
  expect(await failureCode(signCommitObjectLocally({ raw: RAW, algorithm: "openpgp", keyId: "K", runner: run }))).toBe("ERR_CRYPTO_SIGN_UNAVAILABLE");
});

test("any other failure of the runner is reported as a failed signing with the cause", async () => {
  const run = async (): Promise<CommandResult> => {
    throw new Error("przekroczono limit czasu");
  };
  try {
    await signCommitObjectLocally({ raw: RAW, algorithm: "ssh", keyId: "K", runner: run });
    throw new Error("oczekiwano błędu");
  } catch (error) {
    expect(error).toBeInstanceOf(CryptoError);
    expect((error as CryptoError).code).toBe("ERR_CRYPTO_SIGN_FAILED");
    expect((error as CryptoError).message).toContain("przekroczono limit czasu");
  }
});

test("a non-zero exit code is reported with the error output of the program", async () => {
  const probe = recorder({ exitCode: 2, stdout: "", stderr: "gpg: brak klucza tajnego\n" });
  try {
    await signCommitObjectLocally({ raw: RAW, algorithm: "openpgp", keyId: "K", runner: probe.run });
    throw new Error("oczekiwano błędu");
  } catch (error) {
    expect((error as CryptoError).code).toBe("ERR_CRYPTO_SIGN_FAILED");
    expect((error as CryptoError).message).toContain("brak klucza tajnego");
  }
});

test("a program that succeeds without a signature is reported as a failed signing", async () => {
  const probe = recorder({ exitCode: 0, stdout: "  \n", stderr: "" });
  try {
    await signCommitObjectLocally({ raw: RAW, algorithm: "openpgp", keyId: "K", runner: probe.run });
    throw new Error("oczekiwano błędu");
  } catch (error) {
    expect((error as CryptoError).code).toBe("ERR_CRYPTO_SIGN_FAILED");
    expect((error as CryptoError).message).toContain("program nie zwrócił podpisu");
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
