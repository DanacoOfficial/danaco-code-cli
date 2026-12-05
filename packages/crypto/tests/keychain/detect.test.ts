// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/keychain/detect.test.ts
// Responsibility:   Moduł detect.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import type { CommandRunner } from "@danaco-code-cli/crypto/command.ts";
import { createKeychain, resolveKeychainBackend } from "@danaco-code-cli/crypto/keychain/index.ts";
import { resolveCryptoConfig } from "@danaco-code-cli/crypto/settings.ts";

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
  const config = resolveCryptoConfig({ DANACO_CODE_CLI_CRYPTO_KEYCHAIN_BACKEND: "file", HOME: "/home/tester" });
  expect(createKeychain(config, { platform: "darwin", runner: noopRunner }).backend).toBe("file");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
