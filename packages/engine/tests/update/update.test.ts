// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/update/update.test.ts
// Responsibility:   Testy sektora samoaktualizacji: manifest wydania, weryfikacja podpisu i sumy SHA-256, atomowa podmiana pliku wykonywalnego z kopią zapasową, wycofanie po niepowodzeniu oraz konfiguracja adresu źródła. Pobieranie odbywa się przez wstrzyknięty fetch oraz lokalny serwer testowy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { TrustStore, generateEd25519KeyPair, resolveCryptoConfig } from "@danaco-code-cli/crypto/index.ts";
import type { Ed25519KeyPair } from "@danaco-code-cli/crypto/index.ts";
import { runUpdateCommand } from "@danaco-code-cli/engine/commands/builtin/update.ts";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import {
  CURRENT_VERSION,
  ReplaceError,
  UpdateError,
  checkForUpdate,
  compareVersions,
  parseManifest,
  resolveUpdateConfig,
  runUpdate,
  signManifest,
  targetName,
} from "@danaco-code-cli/engine/update/index.ts";
import type { FetchLike, ReleaseManifest, UnsignedManifest } from "@danaco-code-cli/engine/update/index.ts";

const UPDATES_HOST = "https://updates.example.test";
const GATEWAY_HOST = "https://gateway.example.test";
const MANIFEST_URL = `${UPDATES_HOST}/v1/updates/stable/manifest.json`;
const ARTIFACT_URL = `${UPDATES_HOST}/files/danaco-code`;
const TARGET = "linux-x64";
const OLD_CONTENT = "#!/bin/sh\necho 'Danaco Code 1.0.0'\n";
const NEW_CONTENT = "#!/bin/sh\necho 'Danaco Code 1.2.0'\n";

let workDir = "";
let targetPath = "";
const keys: Ed25519KeyPair = generateEd25519KeyPair();

function sha256(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

function trustStoreFor(pair: Ed25519KeyPair): TrustStore {
  const store = new TrustStore();
  store.add({ keyId: pair.keyId, algorithm: "ed25519", material: pair.publicKeyPem, source: "test" });
  return store;
}

function unsignedManifest(overrides: Partial<UnsignedManifest> = {}, content: string = NEW_CONTENT): UnsignedManifest {
  return {
    schemaVersion: 1,
    product: "danaco-code",
    channel: "stable",
    version: "1.2.0",
    artifacts: { [TARGET]: { url: ARTIFACT_URL, sha256: sha256(content), size: Buffer.byteLength(content) } },
    ...overrides,
  };
}

function signedManifest(overrides: Partial<UnsignedManifest> = {}, content: string = NEW_CONTENT): ReleaseManifest {
  return signManifest(unsignedManifest(overrides, content), keys.privateKeyPem, keys.keyId);
}

function routedFetch(routes: Record<string, string | Uint8Array>): FetchLike {
  return async (input) => {
    const body = routes[input];
    if (body === undefined) return new Response("brak", { status: 404 });
    return new Response(body);
  };
}

function baseOptions(manifest: ReleaseManifest, artifact: string = NEW_CONTENT) {
  return {
    env: {},
    manifestUrl: MANIFEST_URL,
    fetch: routedFetch({ [MANIFEST_URL]: JSON.stringify(manifest), [ARTIFACT_URL]: artifact }),
    trustStore: trustStoreFor(keys),
    cryptoConfig: resolveCryptoConfig({}),
    currentVersion: "1.0.0",
    target: TARGET,
    targetPath,
  };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("oczekiwano odrzucenia obietnicy");
}

async function leftovers(): Promise<string[]> {
  return (await readdir(workDir)).filter((name) => name.startsWith(".danaco-update-"));
}

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), "danaco-update-test-"));
  targetPath = join(workDir, "danaco-code");
  await writeFile(targetPath, OLD_CONTENT, { mode: 0o755 });
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

test("a valid signed manifest installs the newer version and keeps a backup of the previous one", async () => {
  const manifest = signedManifest();
  const check = await checkForUpdate(baseOptions(manifest));
  expect(check).toMatchObject({ available: true, latestVersion: "1.2.0", currentVersion: "1.0.0", target: TARGET });
  expect(check.artifact?.sha256).toBe(sha256(NEW_CONTENT));

  const result = await runUpdate(baseOptions(manifest));
  expect(result).toMatchObject({ status: "updated", latestVersion: "1.2.0", targetPath, backupPath: `${targetPath}.previous` });
  expect(await readFile(targetPath, "utf8")).toBe(NEW_CONTENT);
  expect(await readFile(`${targetPath}.previous`, "utf8")).toBe(OLD_CONTENT);
  expect((await stat(targetPath)).mode & 0o111).not.toBe(0);
  expect(await leftovers()).toEqual([]);
});

test("a relative artifact address is resolved against the manifest address", async () => {
  const manifest = signedManifest({ artifacts: { [TARGET]: { url: "../../../files/danaco-code", sha256: sha256(NEW_CONTENT) } } });
  const check = await checkForUpdate(baseOptions(manifest));
  expect(check.artifact?.url).toBe(ARTIFACT_URL);
});

test("no installation happens when the published version is not newer", async () => {
  const manifest = signedManifest({ version: "1.0.0" }, OLD_CONTENT);
  const check = await checkForUpdate(baseOptions(manifest));
  expect(check.available).toBe(false);
  const result = await runUpdate(baseOptions(manifest));
  expect(result).toMatchObject({ status: "up-to-date", currentVersion: "1.0.0", latestVersion: "1.0.0" });
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
  expect(existsSync(`${targetPath}.previous`)).toBe(false);
});

test("a manifest signed by a key outside the trust store is rejected", async () => {
  const foreign = generateEd25519KeyPair();
  const manifest = signManifest(unsignedManifest(), foreign.privateKeyPem, foreign.keyId);
  const error = await rejection(runUpdate(baseOptions(manifest)));
  expect(error).toBeInstanceOf(UpdateError);
  expect((error as UpdateError).code).toBe("ERR_UPDATE_NO_TRUSTED_KEY");
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
});

test("a manifest modified after signing fails the signature check", async () => {
  const manifest = signedManifest();
  const tampered: ReleaseManifest = { ...manifest, version: "9.9.9" };
  const error = await rejection(checkForUpdate(baseOptions(tampered)));
  expect((error as UpdateError).code).toBe("ERR_UPDATE_SIGNATURE_INVALID");
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
});

test("a signature made with another key under the trusted key identifier is rejected", async () => {
  const foreign = generateEd25519KeyPair();
  const manifest = signManifest(unsignedManifest(), foreign.privateKeyPem, keys.keyId);
  const error = await rejection(runUpdate(baseOptions(manifest)));
  expect((error as UpdateError).code).toBe("ERR_UPDATE_SIGNATURE_INVALID");
});

test("a pinned key identifier different from the manifest key is rejected", async () => {
  const manifest = signedManifest();
  const error = await rejection(runUpdate({ ...baseOptions(manifest), env: { DANACO_CODE_CLI_UPDATE_KEY_ID: "0".repeat(64) } }));
  expect((error as UpdateError).code).toBe("ERR_UPDATE_KEY_MISMATCH");
});

test("an empty trust store yields an explicit error instead of skipping verification", async () => {
  const manifest = signedManifest();
  const error = await rejection(checkForUpdate({ ...baseOptions(manifest), trustStore: new TrustStore() }));
  expect((error as UpdateError).code).toBe("ERR_UPDATE_NO_TRUSTED_KEY");
});

test("an artifact with a different checksum is rejected and leaves the installed file untouched", async () => {
  const manifest = signedManifest();
  const forged = "#!/bin/sh\necho 'Danaco Code 1.2.0'\n#\n";
  const manifestWithoutSize = signedManifest({ artifacts: { [TARGET]: { url: ARTIFACT_URL, sha256: sha256(NEW_CONTENT) } } });
  const error = await rejection(runUpdate(baseOptions(manifestWithoutSize, forged)));
  expect((error as UpdateError).code).toBe("ERR_UPDATE_CHECKSUM_MISMATCH");
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
  expect(existsSync(`${targetPath}.previous`)).toBe(false);
  expect(await leftovers()).toEqual([]);

  const shorter = await rejection(runUpdate(baseOptions(manifest, "#!/bin/sh\n")));
  expect((shorter as UpdateError).code).toBe("ERR_UPDATE_SIZE_MISMATCH");
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
});

test("a failed replacement restores the previous version on a POSIX platform", async () => {
  const manifest = signedManifest();
  const failing = {
    rename: async (from: string, to: string) => {
      if (basename(from) === "artifact") throw new Error("symulowane niepowodzenie zmiany nazwy");
      await rename(from, to);
    },
  };
  const error = await rejection(runUpdate({ ...baseOptions(manifest), platform: "linux", fs: failing }));
  expect(error).toBeInstanceOf(ReplaceError);
  expect((error as ReplaceError).code).toBe("ERR_UPDATE_REPLACE_FAILED");
  expect((error as ReplaceError).rolledBack).toBe(true);
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
  expect(existsSync(`${targetPath}.previous`)).toBe(false);
  expect(await leftovers()).toEqual([]);
});

test("a failed replacement restores the renamed executable on Windows", async () => {
  const manifest = signedManifest();
  const calls: string[] = [];
  const failing = {
    rename: async (from: string, to: string) => {
      calls.push(`${basename(from)}->${basename(to)}`);
      if (basename(from) === "artifact") throw new Error("symulowane niepowodzenie zmiany nazwy");
      await rename(from, to);
    },
  };
  const error = await rejection(runUpdate({ ...baseOptions(manifest), platform: "win32", healthCheck: null, fs: failing }));
  expect((error as ReplaceError).code).toBe("ERR_UPDATE_REPLACE_FAILED");
  expect((error as ReplaceError).rolledBack).toBe(true);
  expect(calls).toEqual(["danaco-code->danaco-code.previous", "artifact->danaco-code", "danaco-code.previous->danaco-code"]);
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
});

test("a successful replacement on Windows moves the old file aside by renaming it", async () => {
  const manifest = signedManifest();
  const calls: string[] = [];
  const recording = {
    rename: async (from: string, to: string) => {
      calls.push(`${basename(from)}->${basename(to)}`);
      await rename(from, to);
    },
  };
  const result = await runUpdate({ ...baseOptions(manifest), platform: "win32", healthCheck: null, fs: recording });
  expect(result.status).toBe("updated");
  expect(calls).toEqual(["danaco-code->danaco-code.previous", "artifact->danaco-code"]);
  expect(await readFile(targetPath, "utf8")).toBe(NEW_CONTENT);
  expect(await readFile(`${targetPath}.previous`, "utf8")).toBe(OLD_CONTENT);
});

test("a new version failing the health check is rolled back", async () => {
  const wrong = "#!/bin/sh\necho 'Danaco Code 0.0.1'\n";
  const manifest = signedManifest({}, wrong);
  const error = await rejection(runUpdate(baseOptions(manifest, wrong)));
  expect(error).toBeInstanceOf(ReplaceError);
  expect((error as ReplaceError).code).toBe("ERR_UPDATE_HEALTH_CHECK_FAILED");
  expect((error as ReplaceError).rolledBack).toBe(true);
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
});

test("a custom health check that rejects restores the previous version", async () => {
  const manifest = signedManifest();
  const healthCheck = async () => {
    throw new Error("odrzucone");
  };
  const error = await rejection(runUpdate({ ...baseOptions(manifest), healthCheck }));
  expect((error as ReplaceError).code).toBe("ERR_UPDATE_HEALTH_CHECK_FAILED");
  expect(await readFile(targetPath, "utf8")).toBe(OLD_CONTENT);
});

test("a missing source address is reported explicitly", async () => {
  expect(resolveUpdateConfig({}).manifestUrl).toBeUndefined();
  const manifest = signedManifest();
  const { manifestUrl: _omitted, ...options } = baseOptions(manifest);
  const error = await rejection(checkForUpdate(options));
  expect(error).toBeInstanceOf(UpdateError);
  expect((error as UpdateError).code).toBe("ERR_UPDATE_NO_SOURCE");
  const failedRun = await rejection(runUpdate(options));
  expect((failedRun as UpdateError).code).toBe("ERR_UPDATE_NO_SOURCE");
});

test("the source address is taken from the explicit variable or derived from the interface address", () => {
  expect(resolveUpdateConfig({ DANACO_CODE_CLI_UPDATE_URL: MANIFEST_URL }).manifestUrl).toBe(MANIFEST_URL);
  expect(resolveUpdateConfig({ DANACO_CODE_CLI_CODE_API_URL: GATEWAY_HOST }).manifestUrl).toBe(
    `${GATEWAY_HOST}/v1/updates/stable/manifest.json`,
  );
  expect(resolveUpdateConfig({ DANACO_CODE_CLI_CODE_API_URL: `${GATEWAY_HOST}:8443`, DANACO_CODE_CLI_UPDATE_CHANNEL: "beta" }).manifestUrl).toBe(
    `${GATEWAY_HOST}:8443/v1/updates/beta/manifest.json`,
  );
  expect(resolveUpdateConfig({ DANACO_CODE_CLI_CODE_API_URL: GATEWAY_HOST, DANACO_CODE_CLI_UPDATE_URL: MANIFEST_URL }).manifestUrl).toBe(MANIFEST_URL);
});

test("the manifest is fetched from the address derived from the interface address", async () => {
  const manifest = signedManifest();
  const derived = `${GATEWAY_HOST}/v1/updates/stable/manifest.json`;
  const { manifestUrl: _omitted, ...options } = baseOptions(manifest);
  const fetched: string[] = [];
  const recording: FetchLike = async (input, init) => {
    fetched.push(input);
    return routedFetch({ [derived]: JSON.stringify(manifest), [ARTIFACT_URL]: NEW_CONTENT })(input, init);
  };
  const check = await checkForUpdate({ ...options, fetch: recording, env: { DANACO_CODE_CLI_CODE_API_URL: GATEWAY_HOST } });
  expect(check.available).toBe(true);
  expect(fetched).toEqual([derived]);
});

test("an unencrypted address is rejected unless explicitly allowed", async () => {
  const manifest = signedManifest();
  const plain = UPDATES_HOST.replace("https:", "http:") + "/manifest.json";
  const rejected = await rejection(checkForUpdate({ ...baseOptions(manifest), manifestUrl: plain }));
  expect((rejected as UpdateError).code).toBe("ERR_UPDATE_INSECURE_SOURCE");
  const options = { ...baseOptions(manifest), env: { DANACO_CODE_CLI_UPDATE_ALLOW_INSECURE: "true" }, manifestUrl: plain };
  const allowed = await rejection(checkForUpdate({ ...options, fetch: routedFetch({}) }));
  expect((allowed as UpdateError).code).toBe("ERR_UPDATE_FETCH_FAILED");
});

test("a failing manifest request, a malformed manifest and a missing target artifact are reported", async () => {
  const manifest = signedManifest();
  const unreachable = await rejection(checkForUpdate({ ...baseOptions(manifest), fetch: routedFetch({}) }));
  expect((unreachable as UpdateError).code).toBe("ERR_UPDATE_FETCH_FAILED");

  const malformed = await rejection(checkForUpdate({ ...baseOptions(manifest), fetch: routedFetch({ [MANIFEST_URL]: "{nie json" }) }));
  expect((malformed as UpdateError).code).toBe("ERR_UPDATE_MANIFEST_INVALID");

  const noArtifact = await rejection(runUpdate({ ...baseOptions(manifest), target: "darwin-arm64" }));
  expect((noArtifact as UpdateError).code).toBe("ERR_UPDATE_NO_ARTIFACT");
});

test("manifest parsing rejects foreign products, bad versions and malformed checksums", () => {
  const good = JSON.stringify(signedManifest());
  expect(parseManifest(good).version).toBe("1.2.0");
  const mutate = (change: (value: Record<string, unknown>) => void): string => {
    const value = JSON.parse(good) as Record<string, unknown>;
    change(value);
    return JSON.stringify(value);
  };
  expect(() => parseManifest(mutate((v) => (v.product = "inny")))).toThrow(UpdateError);
  expect(() => parseManifest(mutate((v) => (v.version = "1.2")))).toThrow(UpdateError);
  expect(() => parseManifest(mutate((v) => (v.schemaVersion = 2)))).toThrow(UpdateError);
  expect(() => parseManifest(mutate((v) => delete v.signature))).toThrow(UpdateError);
  expect(() => parseManifest(mutate((v) => (v.artifacts = {})))).toThrow(UpdateError);
  expect(() => parseManifest(mutate((v) => (v.artifacts = { [TARGET]: { url: ARTIFACT_URL, sha256: "abc" } })))).toThrow(UpdateError);
});

test("versions are compared according to Semantic Versioning precedence", () => {
  expect(compareVersions("1.2.0", "1.1.9")).toBe(1);
  expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBe(-1);
  expect(compareVersions("1.0.0-rc.2", "1.0.0-rc.10")).toBe(-1);
  expect(compareVersions("1.0.0-alpha", "1.0.0-1")).toBe(1);
  expect(compareVersions("1.0.0+build.5", "1.0.0")).toBe(0);
  expect(() => compareVersions("jeden", "1.0.0")).toThrow();
  expect(CURRENT_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  expect(targetName("win32", "x64")).toBe("windows-x64");
  expect(targetName("linux", "arm64")).toBe("linux-arm64");
});

test("the installation refuses to replace an interpreter process without an explicit target", async () => {
  const manifest = signedManifest();
  const { targetPath: _omitted, ...options } = baseOptions(manifest);
  const error = await rejection(runUpdate(options));
  expect((error as UpdateError).code).toBe("ERR_UPDATE_NOT_STANDALONE");
});

test("the update is installed from a local test server over HTTP when explicitly allowed", async () => {
  const manifestFor = (origin: string): ReleaseManifest =>
    signManifest(unsignedManifest({ artifacts: { [TARGET]: { url: `${origin}/files/danaco-code`, sha256: sha256(NEW_CONTENT) } } }), keys.privateKeyPem, keys.keyId);
  const server = Bun.serve({
    port: 0,
    fetch(request): Response {
      const url = new URL(request.url);
      if (url.pathname === "/manifest.json") return new Response(JSON.stringify(manifestFor(url.origin)));
      if (url.pathname === "/files/danaco-code") return new Response(NEW_CONTENT);
      return new Response("brak", { status: 404 });
    },
  });
  try {
    const result = await runUpdate({
      env: { DANACO_CODE_CLI_UPDATE_URL: `${server.url.origin}/manifest.json`, DANACO_CODE_CLI_UPDATE_ALLOW_INSECURE: "1" },
      trustStore: trustStoreFor(keys),
      cryptoConfig: resolveCryptoConfig({}),
      currentVersion: "1.0.0",
      target: TARGET,
      targetPath,
    });
    expect(result.status).toBe("updated");
    expect(await readFile(targetPath, "utf8")).toBe(NEW_CONTENT);
  } finally {
    await server.stop(true);
  }
});

test("the update command reports the outcome and is registered among the built-in commands", async () => {
  const manifest = signedManifest();
  const checked = await runUpdateCommand("check", "1.0.0", baseOptions(manifest));
  expect(checked.text).toContain("1.2.0");
  const installed = await runUpdateCommand("", "1.0.0", baseOptions(manifest));
  expect(installed.text).toContain("Zainstalowano wersję 1.2.0");
  const current = await runUpdateCommand("", "1.2.0", baseOptions(manifest));
  expect(current.text).toContain("jest aktualna");
  expect((await runUpdateCommand("zly", "1.0.0")).text).toContain("Użycie");
  const failed = await runUpdateCommand("check", "1.0.0", { env: {} });
  expect(failed.text).toContain("ERR_UPDATE_NO_SOURCE");
  expect(createBuiltinRegistry().find("update")?.name).toBe("update");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
