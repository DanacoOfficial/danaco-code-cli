// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/auth/token-store.test.ts
// Responsibility:   Testy magazynu poświadczeń użytkownika Danaco: zapis w magazynie kluczy systemu, przejście na zaszyfrowany plik w katalogu konfiguracji użytkownika, gdy magazyn systemowy jest niedostępny, odporność na uszkodzony zapis oraz usuwanie poświadczeń ze wszystkich składów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENCRYPTED_FILE_NAME, KEYCHAIN_ACCOUNT, createTokenStore, parseCredentials } from "@danaco-code-cli/engine/auth/token-store.ts";
import type { Keychain } from "@danaco-code-cli/crypto/keychain/index.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-token-store-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function memoryKeychain(backend: string, failing = false): Keychain & { secrets: Map<string, string> } {
  const secrets = new Map<string, string>();
  const guard = (): void => {
    if (failing) throw new Error("skład niedostępny");
  };
  return {
    backend,
    secrets,
    get: async (account) => (guard(), secrets.get(account)),
    set: async (account, secret) => (guard(), void secrets.set(account, secret)),
    delete: async (account) => (guard(), secrets.delete(account)),
    list: async () => (guard(), [...secrets.keys()]),
  };
}

const LOGIN = { accessToken: "acc-1", refreshToken: "ref-1", expiresAt: 5, user: null };

test("the credentials go to the system key store under the product account", async () => {
  const primary = memoryKeychain("system");
  const fallback = memoryKeychain("encrypted-file");
  const store = createTokenStore({ env: {}, keychain: primary, fallback });
  await store.write({ login: LOGIN });
  expect(JSON.parse(primary.secrets.get(KEYCHAIN_ACCOUNT) ?? "{}")).toEqual({ login: LOGIN });
  expect(fallback.secrets.size).toBe(0);
  expect(store.location()).toBe("system");
  expect(await store.read()).toEqual({ login: LOGIN });
});

test("an unavailable key store switches the store to the fallback and keeps working", async () => {
  const primary = memoryKeychain("system", true);
  const fallback = memoryKeychain("encrypted-file");
  const store = createTokenStore({ env: {}, keychain: primary, fallback });
  await store.write({ accessKey: "klucz" });
  expect(store.location()).toBe("encrypted-file");
  expect(fallback.secrets.has(KEYCHAIN_ACCOUNT)).toBe(true);
  expect(await store.read()).toEqual({ accessKey: "klucz" });
  await store.clear();
  expect(await store.read()).toEqual({});
});

test("the fallback is an AES-256-GCM file in the user configuration directory that hides the tokens", async () => {
  const dir = join(root, "config");
  const failing = memoryKeychain("system", true);
  const store = createTokenStore({ env: { DANACO_CODE_CLI_CODE_CONFIG_DIR: dir }, keychain: failing });
  await store.write({ login: LOGIN });
  const file = join(dir, ENCRYPTED_FILE_NAME);
  expect(existsSync(file)).toBe(true);
  expect(readFileSync(file, "utf8")).not.toContain("acc-1");
  expect(readFileSync(file, "utf8")).toContain("aes-256-gcm");
  const again = createTokenStore({ env: { DANACO_CODE_CLI_CODE_CONFIG_DIR: dir }, keychain: memoryKeychain("system", true) });
  expect(await again.read()).toEqual({ login: LOGIN });
});

test("a successful write to the key store removes the stale entry of the fallback", async () => {
  const primary = memoryKeychain("system");
  const fallback = memoryKeychain("encrypted-file");
  fallback.secrets.set(KEYCHAIN_ACCOUNT, JSON.stringify({ accessKey: "stary" }));
  const store = createTokenStore({ env: {}, keychain: primary, fallback });
  await store.write({ accessKey: "nowy" });
  expect(fallback.secrets.size).toBe(0);
  expect(await store.read()).toEqual({ accessKey: "nowy" });
});

test("a damaged or foreign record is read as an empty store", () => {
  expect(parseCredentials(undefined)).toEqual({});
  expect(parseCredentials("to nie jest JSON")).toEqual({});
  expect(parseCredentials("[1]")).toEqual({});
  expect(parseCredentials(JSON.stringify({ login: { accessToken: 1 } }))).toEqual({});
  expect(parseCredentials(JSON.stringify({ accessKey: "k", login: LOGIN }))).toEqual({ login: LOGIN });
});

test("the key store configured as file keeps the credentials under the user data directory", async () => {
  const dir = join(root, "plain");
  const store = createTokenStore({ env: { DANACO_CODE_CLI_CODE_CONFIG_DIR: dir, DANACO_CODE_CLI_CRYPTO_KEYCHAIN_BACKEND: "file" } });
  await store.write({ accessKey: "klucz-pliku" });
  expect(readFileSync(join(dir, "data", "keychain.json"), "utf8")).toContain("klucz-pliku");
  await store.clear();
  expect(await store.read()).toEqual({});
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
