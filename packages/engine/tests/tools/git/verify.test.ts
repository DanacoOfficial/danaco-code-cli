// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/git/verify.test.ts
// Responsibility:   Moduł verify.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnCommand } from "@danaco-code-cli/crypto/command.ts";
import { generateEd25519KeyPair } from "@danaco-code-cli/crypto/ed25519.ts";
import type { Keychain } from "@danaco-code-cli/crypto/keychain/index.ts";
import { finalizeCommitSigning, judgeVerifications, resolveCommitSigning, verifyCommits } from "@danaco-code-cli/engine/tools/git/index.ts";

const trusted = generateEd25519KeyPair();
const stranger = generateEd25519KeyPair();
const trustDeps = { readDir: async () => ["signer.pub"], readFile: async () => trusted.publicKeyPem };
const enabled = { DANACO_CODE_CLI_CRYPTO_VERIFY_ENABLED: "true", DANACO_CODE_CLI_CRYPTO_ALGORITHMS: "ed25519", DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR: "keys" };

let dir = "";
const hashes: string[] = [];

function keychainWith(entries: Record<string, string>): Keychain {
  return { get: async (account: string) => entries[account] } as unknown as Keychain;
}

async function git(...argv: string[]): Promise<string> {
  const result = await spawnCommand({ argv: ["git", ...argv], cwd: dir });
  if (result.exitCode !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

async function commitSigned(message: string, keyId: string | undefined, privateKey?: string): Promise<void> {
  await git("commit", "-q", "--allow-empty", "-m", message);
  if (keyId !== undefined && privateKey !== undefined) {
    const { config, plan } = resolveCommitSigning({ DANACO_CODE_CLI_CRYPTO_SIGN_KEY_ID: keyId });
    const result = await finalizeCommitSigning({ plan, config, cwd: dir, keychain: keychainWith({ [keyId]: privateKey }) });
    expect(result.status).toBe("signed");
  }
  hashes.push(await git("rev-parse", "HEAD"));
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "danaco-verify-test-"));
  await git("init", "-q");
  await git("config", "user.email", "t@example.test");
  await git("config", "user.name", "Tester");
  await git("config", "commit.gpgsign", "false");
  await commitSigned("bez podpisu", undefined);
  await commitSigned("zaufany", "trusted", trusted.privateKeyPem);
  await commitSigned("obcy", "stranger", stranger.privateKeyPem);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("weryfikacja zakresu: polityka off raportuje stany bez blokady", async () => {
  const result = await verifyCommits({ range: "HEAD~2..HEAD", cwd: dir, env: enabled, trustDeps });
  expect(result.verifications.map((item) => item.report.status)).toEqual(["untrusted", "trusted"]);
  expect(result.verdict).toMatchObject({ policy: "off", blocked: false, offenders: [] });
  expect(result.text).toContain("niezaufany");
  expect(result.text).toContain("zaufany");
});

test("weryfikacja zakresu: polityka warn wymienia rewizje bez zaufanego podpisu, ale nie blokuje", async () => {
  const env = { ...enabled, DANACO_CODE_CLI_CRYPTO_COMMIT_VERIFY_POLICY: "warn" };
  const result = await verifyCommits({ range: "HEAD~2..HEAD", cwd: dir, env, trustDeps });
  expect(result.verdict.blocked).toBe(false);
  expect(result.verdict.offenders).toEqual([hashes[2] ?? ""]);
  expect(result.verdict.message).toContain("ostrzeżenie");
});

test("weryfikacja zakresu: polityka require blokuje rewizję obcego klucza i rewizję bez podpisu", async () => {
  const env = { ...enabled, DANACO_CODE_CLI_CRYPTO_COMMIT_VERIFY_POLICY: "require" };
  const blocked = await verifyCommits({ range: "HEAD~2..HEAD", cwd: dir, env, trustDeps });
  expect(blocked.verdict).toMatchObject({ blocked: true, offenders: [hashes[2] ?? ""] });
  expect(blocked.data).toMatchObject({ blocked: true, policy: "require" });
  const unsigned = await verifyCommits({ refs: [hashes[0] ?? ""], cwd: dir, env, trustDeps });
  expect(unsigned.verifications[0]?.report.status).toBe("unsigned");
  expect(unsigned.verdict.blocked).toBe(true);
});

test("weryfikacja rewizji wskazanej wprost: zaufany podpis przechodzi nawet przy polityce require", async () => {
  const env = { ...enabled, DANACO_CODE_CLI_CRYPTO_COMMIT_VERIFY_POLICY: "require" };
  const result = await verifyCommits({ refs: [hashes[1] ?? ""], cwd: dir, env, trustDeps });
  expect(result.verifications[0]?.report).toMatchObject({ status: "trusted", algorithm: "ed25519", keyId: trusted.keyId });
  expect(result.verdict).toMatchObject({ blocked: false, offenders: [] });
});

test("weryfikacja bez wskazania rewizji obejmuje HEAD, a wyłączona weryfikacja daje stan pominięty bez blokady", async () => {
  const skipped = await verifyCommits({ cwd: dir, env: { DANACO_CODE_CLI_CRYPTO_COMMIT_VERIFY_POLICY: "require" } });
  expect(skipped.verifications.map((item) => item.ref)).toEqual(["HEAD"]);
  expect(skipped.verifications[0]?.report.status).toBe("skipped");
  expect(skipped.verdict.blocked).toBe(false);
  expect(skipped.text).toContain("weryfikacja pominięta");
});

test("weryfikacja zakresu: limit oznacza nadmiarowe rewizje jako pominięte", async () => {
  const result = await verifyCommits({ range: "HEAD", cwd: dir, env: enabled, trustDeps, limit: 1 });
  expect(result.verifications.length).toBe(2);
  expect(result.verifications[1]?.report.status).toBe("skipped");
  expect(result.verifications[1]?.report.reason).toContain("limit");
});

test("weryfikacja zakresu: niepoprawny zakres zgłasza błąd z powodem", async () => {
  await expect(verifyCommits({ range: "nie-istnieje..HEAD", cwd: dir, env: enabled, trustDeps })).rejects.toThrow("nie udało się rozwinąć zakresu");
});

test("ocena polityki: pusty zbiór rewizji nie blokuje", () => {
  expect(judgeVerifications([], "require")).toMatchObject({ blocked: false, offenders: [] });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
