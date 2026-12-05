// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/verify.test.ts
// Responsibility:   Moduł verify.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { generateEd25519KeyPair, signEd25519 } from "@danaco-code-cli/crypto/ed25519.ts";
import { resolveCryptoConfig } from "@danaco-code-cli/crypto/settings.ts";
import { TrustStore } from "@danaco-code-cli/crypto/trust-store.ts";
import type { TrustedKey } from "@danaco-code-cli/crypto/trust-store.ts";
import { policyOutcome, verifySignature } from "@danaco-code-cli/crypto/verify.ts";

function storeWith(keys: TrustedKey[]): TrustStore {
  const store = new TrustStore();
  for (const key of keys) store.add(key);
  return store;
}

const allAlgos = resolveCryptoConfig({ DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ed25519,openpgp,ssh" });

test("verify: zaufany klucz Ed25519 daje podpis ważny i zaufany", async () => {
  const pair = generateEd25519KeyPair();
  const signature = signEd25519(pair.privateKeyPem, "dane");
  const store = storeWith([{ keyId: pair.keyId, algorithm: "ed25519", material: pair.publicKeyPem, source: "inline" }]);
  const result = await verifySignature({ algorithm: "ed25519", data: "dane", signature, config: allAlgos, trustStore: store });
  expect(result.valid).toBe(true);
  expect(result.trusted).toBe(true);
  expect(result.keyId).toBe(pair.keyId);
});

test("verify: brak klucza w magazynie oznacza podpis niezaufany", async () => {
  const pair = generateEd25519KeyPair();
  const signature = signEd25519(pair.privateKeyPem, "dane");
  const result = await verifySignature({ algorithm: "ed25519", data: "dane", signature, config: allAlgos, trustStore: new TrustStore() });
  expect(result.valid).toBe(false);
  expect(result.reason).toBe("brak zaufanego klucza ed25519");
});

test("verify: zmienione dane unieważniają podpis zaufanego klucza", async () => {
  const pair = generateEd25519KeyPair();
  const signature = signEd25519(pair.privateKeyPem, "dane");
  const store = storeWith([{ keyId: pair.keyId, algorithm: "ed25519", material: pair.publicKeyPem, source: "inline" }]);
  const result = await verifySignature({ algorithm: "ed25519", data: "inne", signature, config: allAlgos, trustStore: store });
  expect(result.valid).toBe(false);
});

test("verify: algorytm spoza konfiguracji jest odrzucany", async () => {
  const config = resolveCryptoConfig({ DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ed25519" });
  const result = await verifySignature({ algorithm: "ssh", data: "x", signature: "y", config, trustStore: new TrustStore() });
  expect(result.valid).toBe(false);
  expect(result.reason).toBe("algorytm wyłączony w konfiguracji");
});

test("verify: OpenPGP przez wstrzyknięty runner z poprawnym statusem gpg", async () => {
  const runner: CommandRunner = async ({ argv }) => {
    if (argv.includes("--version")) return { exitCode: 0, stdout: "gpg 2.4", stderr: "" };
    if (argv.includes("--verify")) return { exitCode: 0, stdout: "[GNUPG:] VALIDSIG ABCDEF0123 2026", stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const store = storeWith([{ keyId: "pgp-1", algorithm: "openpgp", material: "-----BEGIN PGP PUBLIC KEY BLOCK-----\nx\n-----END PGP PUBLIC KEY BLOCK-----", source: "inline" }]);
  const result = await verifySignature({ algorithm: "openpgp", data: "dane", signature: "-----BEGIN PGP SIGNATURE-----\ns\n-----END PGP SIGNATURE-----", config: allAlgos, trustStore: store, runner });
  expect(result.valid).toBe(true);
  expect(result.keyId).toBe("ABCDEF0123");
});

test("verify: SSH przez wstrzyknięty runner z poprawnym podpisem", async () => {
  const runner: CommandRunner = async ({ argv }) => {
    if (argv.includes("verify")) return { exitCode: 0, stdout: 'Good "git" signature for osoba@przyklad', stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const store = storeWith([{ keyId: "ssh-1", algorithm: "ssh", material: "ssh-ed25519 AAAAblob", source: "inline" }]);
  const result = await verifySignature({ algorithm: "ssh", data: "dane", signature: "-----BEGIN SSH SIGNATURE-----\ns\n-----END SSH SIGNATURE-----", identity: "osoba@przyklad", namespace: "git", config: allAlgos, trustStore: store, runner });
  expect(result.valid).toBe(true);
  expect(result.keyId).toBe("osoba@przyklad");
});

test("policyOutcome: off przepuszcza, warn ostrzega, require blokuje", () => {
  const invalid = { valid: false, trusted: false, keyId: undefined, algorithm: "ed25519" as const, reason: "x" };
  expect(policyOutcome("off", invalid).accepted).toBe(true);
  expect(policyOutcome("warn", invalid)).toMatchObject({ accepted: true, warn: true });
  expect(policyOutcome("require", invalid)).toMatchObject({ accepted: false, blocked: true });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
