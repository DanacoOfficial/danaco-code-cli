// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import { REGISTRY_ENTRIES, findEntry, resolveVariable } from "../../src/config/index.ts";
import { CRYPTO, resolveCryptoConfig } from "../../src/crypto/settings.ts";

const MEMBER_PREFIX = "DANACO_CRYPTO_";

test("rejestr zawiera wpis dla każdej zmiennej grupy kryptografii i żadnego ponadto", () => {
  const expected = Object.keys(CRYPTO.members).map((key) => MEMBER_PREFIX + key).sort();
  const registered = REGISTRY_ENTRIES.filter((entry) => entry.name.startsWith(MEMBER_PREFIX)).map((entry) => entry.name).sort();
  expect(registered).toEqual(expected);
  expect(expected.length).toBe(15);
});

test("rodzaj i wartość domyślna wpisu rejestru zgadzają się z deklaracją grupy", () => {
  for (const [key, member] of Object.entries(CRYPTO.members)) {
    const entry = findEntry(MEMBER_PREFIX + key);
    expect(entry, key).toBeDefined();
    if (entry === undefined) continue;
    const expectedKind = member.kind === "optional" ? "string" : member.kind;
    expect(entry.kind, key).toBe(expectedKind);
    expect(entry.fallback, key).toEqual(member.kind === "optional" ? null : member.fallback);
    expect(entry.tab, key).toBe("Code CLI / Kryptografia");
  }
});

test("polityki i schematy podpisu mają w rejestrze zamknięty zbiór wartości", () => {
  expect(findEntry("DANACO_CRYPTO_COMMIT_VERIFY_POLICY")?.allowed).toEqual(["off", "warn", "require"]);
  expect(findEntry("DANACO_CRYPTO_SIGN_ALGORITHM")?.allowed).toEqual(["ed25519", "openpgp", "ssh"]);
  expect(resolveVariable("DANACO_CRYPTO_RELEASE_VERIFY_POLICY", { DANACO_CRYPTO_RELEASE_VERIFY_POLICY: "bogus" })?.valid).toBe(false);
  expect(resolveVariable("DANACO_CRYPTO_PLUGIN_VERIFY_POLICY", { DANACO_CRYPTO_PLUGIN_VERIFY_POLICY: "require" })?.value).toBe("require");
});

test("wartości z rejestru odpowiadają skonfigurowanym wartościom domyślnym warstwy kryptografii", () => {
  const config = resolveCryptoConfig({});
  expect(resolveVariable("DANACO_CRYPTO_VERIFY_ENABLED", {})?.value).toBe(config.verifyEnabled);
  expect(resolveVariable("DANACO_CRYPTO_KEYCHAIN_BACKEND", {})?.value).toBe(config.keychainBackend);
  expect(resolveVariable("DANACO_CRYPTO_KEYCHAIN_SERVICE", {})?.value).toBe(config.keychainService);
  expect(resolveVariable("DANACO_CRYPTO_DIGEST", {})?.value).toBe(config.digest);
  expect(resolveVariable("DANACO_CRYPTO_SIGN_KEY_ID", {})?.value).toBeNull();
});

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Koniec pliku: testy rejestru zmiennych kryptografii.
// ----------------------------------------------------------------------------
