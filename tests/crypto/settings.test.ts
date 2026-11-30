// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import { groupNames } from "../../src/config/index.ts";
import { CRYPTO, resolveCryptoConfig } from "../../src/crypto/settings.ts";

test("settings: domyślne wartości są neutralne", () => {
  const config = resolveCryptoConfig({ HOME: "/home/tester" });
  expect(config.verifyEnabled).toBe(false);
  expect(config.commitPolicy).toBe("off");
  expect(config.releasePolicy).toBe("off");
  expect(config.pluginPolicy).toBe("off");
  expect(config.algorithms).toEqual(["ed25519"]);
  expect(config.gpgBin).toBe("gpg");
  expect(config.sshKeygenBin).toBe("ssh-keygen");
  expect(config.keychainBackend).toBe("auto");
  expect(config.keychainService).toBe("danaco-code");
  expect(config.signAlgorithm).toBe("ed25519");
  expect(config.digest).toBe("sha256");
  expect(config.trustedKeysDir).toBeUndefined();
  expect(config.keychainFilePath.endsWith("keychain.json")).toBe(true);
});

test("settings: zmienne DANACO_CRYPTO_* nadpisują i są normalizowane", () => {
  const config = resolveCryptoConfig({
    DANACO_CRYPTO_VERIFY_ENABLED: "1",
    DANACO_CRYPTO_COMMIT_VERIFY_POLICY: "REQUIRE",
    DANACO_CRYPTO_RELEASE_VERIFY_POLICY: "warn",
    DANACO_CRYPTO_ALGORITHMS: "ssh, openpgp, nieznany",
    DANACO_CRYPTO_KEYCHAIN_BACKEND: "file",
    DANACO_CRYPTO_KEYCHAIN_FILE_PATH: "/tmp/kc.json",
    DANACO_CRYPTO_DIGEST: "sha512",
    DANACO_CRYPTO_TRUSTED_KEYS_DIR: "/etc/danaco/trusted",
  });
  expect(config.verifyEnabled).toBe(true);
  expect(config.commitPolicy).toBe("require");
  expect(config.releasePolicy).toBe("warn");
  expect(config.algorithms).toEqual(["ssh", "openpgp"]);
  expect(config.keychainBackend).toBe("file");
  expect(config.keychainFilePath).toBe("/tmp/kc.json");
  expect(config.digest).toBe("sha512");
  expect(config.trustedKeysDir).toBe("/etc/danaco/trusted");
});

test("settings: błędna polityka i pusta lista algorytmów wracają do wartości domyślnych", () => {
  const config = resolveCryptoConfig({ DANACO_CRYPTO_COMMIT_VERIFY_POLICY: "zawsze", DANACO_CRYPTO_ALGORITHMS: "xxx" });
  expect(config.commitPolicy).toBe("off");
  expect(config.algorithms).toEqual(["ed25519"]);
});

test("settings: grupa udostępnia zmienną główną i krótkie nazwy członków", () => {
  const names = groupNames(CRYPTO);
  expect(names[0]).toBe("DANACO_CODE_CLI_CRYPTO");
  expect(names).toContain("DANACO_CRYPTO_VERIFY_ENABLED");
  expect(names).toContain("DANACO_CRYPTO_KEYCHAIN_BACKEND");
});
