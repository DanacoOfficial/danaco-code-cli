// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/commit-sign.test.ts
// Responsibility:   Moduł commit-sign.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { armorEd25519, embedCommitSignature, hasCommitSignature, signCommitObject, unarmorEd25519 } from "@danaco-code-cli/crypto/commit-sign.ts";
import { parseSignedCommit, verifyCommitSignature } from "@danaco-code-cli/crypto/commit-verify.ts";
import { generateEd25519KeyPair } from "@danaco-code-cli/crypto/ed25519.ts";
import { resolveCryptoConfig } from "@danaco-code-cli/crypto/settings.ts";
import { TrustStore } from "@danaco-code-cli/crypto/trust-store.ts";

const rawCommit = ["tree 1111", "parent 2222", "author A <a@x> 1 +0000", "committer C <c@x> 1 +0000", "", "wiadomość rewizji", ""].join("\n");

test("armorEd25519 i unarmorEd25519: opakowanie jest odwracalne", () => {
  const base64 = Buffer.from("x".repeat(100)).toString("base64");
  const armored = armorEd25519(base64);
  expect(armored.startsWith("-----BEGIN DANACO ED25519 SIGNATURE-----")).toBe(true);
  expect(armored.endsWith("-----END DANACO ED25519 SIGNATURE-----")).toBe(true);
  expect(unarmorEd25519(armored)).toBe(base64);
});

test("embedCommitSignature: nagłówek podpisu trafia do bloku nagłówków i nie zmienia ładunku", () => {
  const embedded = embedCommitSignature(rawCommit, armorEd25519("QUJD"));
  expect(hasCommitSignature(embedded)).toBe(true);
  expect(hasCommitSignature(rawCommit)).toBe(false);
  expect(parseSignedCommit(embedded).payload).toBe(rawCommit);
});

test("signCommitObject: rewizja podpisana kluczem Ed25519 weryfikuje się wobec zaufanego klucza", async () => {
  const pair = generateEd25519KeyPair();
  const signed = signCommitObject(rawCommit, pair.privateKeyPem);
  const runner: CommandRunner = async () => ({ exitCode: 0, stdout: signed, stderr: "" });
  const config = resolveCryptoConfig({ DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ed25519" });
  const store = new TrustStore();
  store.add({ keyId: pair.keyId, algorithm: "ed25519", material: pair.publicKeyPem, source: "test" });
  const outcome = await verifyCommitSignature({ ref: "HEAD", config, trustStore: store, runner });
  expect(outcome.readable).toBe(true);
  expect(outcome.signed).toBe(true);
  expect(outcome.result).toMatchObject({ valid: true, trusted: true, keyId: pair.keyId, algorithm: "ed25519" });
});

test("signCommitObject: zmieniona treść rewizji daje podpis niezaufany", async () => {
  const pair = generateEd25519KeyPair();
  const tampered = signCommitObject(rawCommit, pair.privateKeyPem).replace("wiadomość rewizji", "inna wiadomość");
  const runner: CommandRunner = async () => ({ exitCode: 0, stdout: tampered, stderr: "" });
  const config = resolveCryptoConfig({ DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ed25519" });
  const store = new TrustStore();
  store.add({ keyId: pair.keyId, algorithm: "ed25519", material: pair.publicKeyPem, source: "test" });
  const outcome = await verifyCommitSignature({ ref: "HEAD", config, trustStore: store, runner });
  expect(outcome.result).toMatchObject({ valid: false, trusted: false });
});

test("signCommitObject: rewizja już podpisana jest odrzucana błędem", () => {
  const pair = generateEd25519KeyPair();
  const signed = signCommitObject(rawCommit, pair.privateKeyPem);
  expect(() => signCommitObject(signed, pair.privateKeyPem)).toThrow("rewizja zawiera już podpis");
});

test("verifyCommitSignature: niepowodzenie odczytu rewizji jest oznaczone jako nieczytelne", async () => {
  const runner: CommandRunner = async () => ({ exitCode: 128, stdout: "", stderr: "fatal: bad object" });
  const config = resolveCryptoConfig({});
  const outcome = await verifyCommitSignature({ ref: "HEAD", config, trustStore: new TrustStore(), runner });
  expect(outcome).toMatchObject({ readable: false, signed: false });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
