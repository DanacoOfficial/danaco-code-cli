// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/git/commit-signing.test.ts
// Responsibility:   Moduł commit-signing.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCommand } from "@danaco-code-cli/crypto/command.ts";
import type { CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { generateEd25519KeyPair } from "@danaco-code-cli/crypto/ed25519.ts";
import type { Keychain } from "@danaco-code-cli/crypto/keychain/index.ts";
import { createSignatureVerifier, finalizeCommitSigning, planCommitSigning, resolveCommitSigning, signingData, signingLine } from "@danaco-code-cli/engine/tools/git/index.ts";

function keychainWith(entries: Record<string, string>): Keychain {
  return { get: async (account: string) => entries[account] } as unknown as Keychain;
}

test("plan: brak klucza podpisu nie wymusza podpisywania i podaje powód", () => {
  const { plan } = resolveCommitSigning({});
  expect(plan.mode).toBe("disabled");
  expect(plan.commitArgs).toEqual([]);
  expect(plan.reason).toContain("DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID");
});

test("plan: OpenPGP i SSH używają natywnego podpisywania git", () => {
  const gpg = resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: "ABCD", DANACO_CODE_CLI_CRYPTO_SIGN_ALGORITHM: "openpgp", DANACO_CODE_CLI_CRYPTO_GPG_BIN: "gpg2" }).plan;
  expect(gpg).toMatchObject({ mode: "native", config: ["gpg.format=openpgp", "gpg.program=gpg2"], commitArgs: ["--gpg-sign=ABCD"] });
  const ssh = planCommitSigning(resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: "klucz.pub", DANACO_CODE_CLI_CRYPTO_SIGN_ALGORITHM: "ssh" }).config);
  expect(ssh).toMatchObject({ mode: "native", config: ["gpg.format=ssh", "gpg.ssh.program=ssh-keygen"], commitArgs: ["--gpg-sign=klucz.pub"] });
});

test("plan: Ed25519 nie dodaje argumentów polecenia", () => {
  const { plan } = resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: "k1" });
  expect(plan).toMatchObject({ mode: "ed25519", algorithm: "ed25519", commitArgs: [], config: [] });
});

test("finalizacja: plan wyłączony zwraca stan niewykonany bez uruchamiania procesów", async () => {
  const { config, plan } = resolveCommitSigning({});
  let calls = 0;
  const runner: CommandRunner = async () => {
    calls += 1;
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const result = await finalizeCommitSigning({ plan, config, runner });
  expect(result.status).toBe("not_requested");
  expect(signingLine(result)).toContain("niewykonane");
  expect(calls).toBe(0);
});

test("finalizacja: tryb natywny potwierdza obecność podpisu albo zgłasza niepowodzenie", async () => {
  const { config, plan } = resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: "ABCD", DANACO_CODE_CLI_CRYPTO_SIGN_ALGORITHM: "openpgp" });
  const withSignature = "tree 1\ngpgsig -----BEGIN PGP SIGNATURE-----\n x\n -----END PGP SIGNATURE-----\n\nm\n";
  const runnerFor = (commit: string): CommandRunner => async ({ argv }) => ({ exitCode: 0, stdout: argv.includes("rev-parse") ? "abc123\n" : commit, stderr: "" });
  expect((await finalizeCommitSigning({ plan, config, runner: runnerFor(withSignature) })).status).toBe("signed");
  const failed = await finalizeCommitSigning({ plan, config, runner: runnerFor("tree 1\n\nm\n") });
  expect(failed.status).toBe("failed");
  expect(signingData(failed)).toMatchObject({ status: "failed", key_id: "ABCD" });
});

test("finalizacja: Ed25519 bez klucza w składzie zgłasza niepowodzenie z powodem", async () => {
  const { config, plan } = resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: "brak" });
  const runner: CommandRunner = async ({ argv }) => ({ exitCode: 0, stdout: argv.includes("rev-parse") ? "abc\n" : "tree 1\n\nm\n", stderr: "" });
  const result = await finalizeCommitSigning({ plan, config, runner, keychain: keychainWith({}) });
  expect(result.status).toBe("failed");
  expect(result.reason).toContain("brak klucza podpisu");
});

test("finalizacja: Ed25519 podpisuje rzeczywistą rewizję, a weryfikator uznaje ją za zaufaną", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-sign-test-"));
  try {
    const run = (argv: string[]) => spawnCommand({ argv: ["git", ...argv], cwd: dir });
    await run(["init", "-q"]);
    await run(["config", "user.email", "t@example.test"]);
    await run(["config", "user.name", "Tester"]);
    await run(["config", "commit.gpgsign", "false"]);
    await run(["commit", "-q", "--allow-empty", "-m", "rewizja próbna"]);
    const before = (await run(["rev-parse", "HEAD"])).stdout.trim();
    const pair = generateEd25519KeyPair();
    const { config, plan } = resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: "k1" });
    const result = await finalizeCommitSigning({ plan, config, cwd: dir, keychain: keychainWith({ k1: pair.privateKeyPem }) });
    expect(result.status).toBe("signed");
    expect(result.hash).not.toBe(before);
    expect((await run(["rev-parse", "HEAD"])).stdout.trim()).toBe(result.hash);
    const env = { DANACO_CODE_CLI_CRYPTO_VERIFY_ENABLED: "true", DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ed25519", DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR: "keys" };
    const trustDeps = { readDir: async () => ["signer.pub"], readFile: async () => pair.publicKeyPem };
    const verifier = await createSignatureVerifier({ env, trustDeps });
    expect(await verifier.verify("HEAD", dir)).toMatchObject({ status: "trusted", algorithm: "ed25519", keyId: pair.keyId });
    expect((await run(["fsck", "--strict"])).exitCode).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("opcja sign: false wyłącza podpisywanie mimo skonfigurowanego klucza", async () => {
  const { config, plan } = resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: "k1" }, { sign: false });
  expect(plan).toMatchObject({ mode: "disabled", required: false, commitArgs: [] });
  expect(plan.reason).toContain("sign=false");
  const result = await finalizeCommitSigning({ plan, config, runner: async () => ({ exitCode: 0, stdout: "", stderr: "" }) });
  expect(result.status).toBe("not_requested");
});

test("opcja sign: true bez skonfigurowanego klucza kończy się niepowodzeniem z powodem", async () => {
  const { config, plan } = resolveCommitSigning({}, { sign: true });
  expect(plan).toMatchObject({ mode: "disabled", required: true });
  const result = await finalizeCommitSigning({ plan, config });
  expect(result.status).toBe("failed");
  expect(result.reason).toContain("DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID");
});

test("opcja sign: true z kluczem zachowuje plan podpisywania zgodny z konfiguracją", () => {
  const { plan } = resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: "ABCD", DANACO_CODE_CLI_CRYPTO_SIGN_ALGORITHM: "openpgp" }, { sign: true });
  expect(plan).toMatchObject({ mode: "native", required: true, commitArgs: ["--gpg-sign=ABCD"] });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
