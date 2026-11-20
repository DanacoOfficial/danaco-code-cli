// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import type { CommandRunner } from "../../../src/crypto/command.ts";
import { createKeychain, resolveKeychainBackend } from "../../../src/crypto/keychain/index.ts";
import { resolveCryptoConfig } from "../../../src/crypto/settings.ts";

const noopRunner: CommandRunner = async () => ({ exitCode: 0, stdout: "", stderr: "" });

test("resolveKeychainBackend: auto mapuje platformę, nieznana degraduje do pliku", () => {
  expect(resolveKeychainBackend("auto", "darwin")).toBe("macos");
  expect(resolveKeychainBackend("auto", "win32")).toBe("windows");
  expect(resolveKeychainBackend("auto", "linux")).toBe("libsecret");
  expect(resolveKeychainBackend("auto", "freebsd")).toBe("file");
  expect(resolveKeychainBackend("file", "darwin")).toBe("file");
});

test("createKeychain: wybiera backend zgodny z platformą", () => {
  const config = resolveCryptoConfig({ HOME: "/home/tester" });
  expect(createKeychain(config, { platform: "darwin", runner: noopRunner }).backend).toBe("macos");
  expect(createKeychain(config, { platform: "linux", runner: noopRunner }).backend).toBe("libsecret");
  expect(createKeychain(config, { platform: "win32", runner: noopRunner }).backend).toBe("windows");
  expect(createKeychain(config, { platform: "freebsd", runner: noopRunner }).backend).toBe("file");
});

test("createKeychain: jawny backend file ma pierwszeństwo przed platformą", () => {
  const config = resolveCryptoConfig({ DANACO_CRYPTO_KEYCHAIN_BACKEND: "file", HOME: "/home/tester" });
  expect(createKeychain(config, { platform: "darwin", runner: noopRunner }).backend).toBe("file");
});
