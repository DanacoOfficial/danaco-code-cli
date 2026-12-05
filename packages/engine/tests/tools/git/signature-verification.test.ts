// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/git/signature-verification.test.ts
// Responsibility:   Moduł signature-verification.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { signCommitObject } from "@danaco-code-cli/crypto/commit-sign.ts";
import { generateEd25519KeyPair } from "@danaco-code-cli/crypto/ed25519.ts";
import { createSignatureVerifier, signatureData, signatureLine } from "@danaco-code-cli/engine/tools/git/index.ts";

const rawCommit = ["tree 1111", "author A <a@x> 1 +0000", "committer C <c@x> 1 +0000", "", "komunikat", ""].join("\n");
const pair = generateEd25519KeyPair();
const trustDeps = { readDir: async () => ["signer.pub"], readFile: async () => pair.publicKeyPem };
const enabled = { DANACO_CODE_CLI_CRYPTO_VERIFY_ENABLED: "true", DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ed25519", DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR: "keys" };

function serving(stdout: string, exitCode = 0): CommandRunner {
  return async () => ({ exitCode, stdout, stderr: exitCode === 0 ? "" : "fatal: bad object" });
}

test("weryfikator: wyłączona weryfikacja daje stan pominięty z jasnym powodem i bez uruchamiania procesu", async () => {
  let calls = 0;
  const runner: CommandRunner = async () => {
    calls += 1;
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const verifier = await createSignatureVerifier({ env: {}, runner });
  const report = await verifier.verify("HEAD");
  expect(report.status).toBe("skipped");
  expect(report.reason).toContain("DANACO_CODE_CLI_CRYPTO_VERIFY_ENABLED");
  expect(verifier.skipReason).toBeDefined();
  expect(calls).toBe(0);
});

test("weryfikator: włączona weryfikacja bez kluczy daje stan pominięty z powodem o kluczach", async () => {
  const verifier = await createSignatureVerifier({ env: { DANACO_CODE_CLI_CRYPTO_VERIFY_ENABLED: "true" }, runner: serving("") });
  const report = await verifier.verify("HEAD");
  expect(report.status).toBe("skipped");
  expect(report.reason).toContain("DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS");
});

test("weryfikator: podpis zaufanego klucza daje stan zaufany", async () => {
  const verifier = await createSignatureVerifier({ env: enabled, trustDeps, runner: serving(signCommitObject(rawCommit, pair.privateKeyPem)) });
  const report = await verifier.verify("HEAD");
  expect(report).toMatchObject({ status: "trusted", signed: true, algorithm: "ed25519", keyId: pair.keyId, blocked: false });
  expect(signatureLine(report)).toContain("zaufany");
  expect(signatureData(report)).toMatchObject({ status: "trusted", key_id: pair.keyId });
});

test("weryfikator: podpis obcego klucza daje stan niezaufany, a polityka require blokuje", async () => {
  const stranger = generateEd25519KeyPair();
  const env = { ...enabled, DANACO_CODE_CLI_CRYPTO_COMMIT_VERIFY_POLICY: "require" };
  const verifier = await createSignatureVerifier({ env, trustDeps, runner: serving(signCommitObject(rawCommit, stranger.privateKeyPem)) });
  const report = await verifier.verify("HEAD");
  expect(report).toMatchObject({ status: "untrusted", signed: true, blocked: true, policy: "require" });
  expect(signatureLine(report)).toContain("[polityka: require]");
});

test("weryfikator: rewizja bez podpisu daje stan brak podpisu", async () => {
  const verifier = await createSignatureVerifier({ env: enabled, trustDeps, runner: serving(rawCommit) });
  const report = await verifier.verify("HEAD");
  expect(report).toMatchObject({ status: "unsigned", signed: false, blocked: false });
  expect(signatureLine(report)).toContain("brak podpisu");
});

test("weryfikator: nieodczytana rewizja daje stan nieodczytana", async () => {
  const verifier = await createSignatureVerifier({ env: enabled, trustDeps, runner: serving("", 128) });
  const report = await verifier.verify("niema");
  expect(report.status).toBe("unreadable");
  expect(report.reason).toContain("bad object");
});

test("weryfikator: verifyAll stosuje limit i oznacza nadmiarowe rewizje jako pominięte", async () => {
  const verifier = await createSignatureVerifier({ env: enabled, trustDeps, runner: serving(rawCommit) });
  const reports = await verifier.verifyAll(["a", "b", "c"], undefined, 2);
  expect(reports.map((report) => report.status)).toEqual(["unsigned", "unsigned", "skipped"]);
  expect(reports[2]?.reason).toContain("limit");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
