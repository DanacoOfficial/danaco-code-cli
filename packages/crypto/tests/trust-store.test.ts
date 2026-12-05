// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/trust-store.test.ts
// Responsibility:   Moduł trust-store.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { generateEd25519KeyPair } from "@danaco-code-cli/crypto/ed25519.ts";
import { resolveCryptoConfig } from "@danaco-code-cli/crypto/settings.ts";
import { classifyMaterial, loadTrustStore, parseInlineEntry, TrustStore } from "@danaco-code-cli/crypto/trust-store.ts";
import type { TrustStoreDeps } from "@danaco-code-cli/crypto/trust-store.ts";

test("parseInlineEntry: rozkłada wpis algorytm:keyId:materiał", () => {
  const parsed = parseInlineEntry("ed25519:klucz-1:AAAA");
  expect(parsed).toEqual({ keyId: "klucz-1", algorithm: "ed25519", material: "AAAA", source: "inline" });
});

test("parseInlineEntry: wpis bez dwóch separatorów jest odrzucany", () => {
  expect(parseInlineEntry("brak-separatorow")).toBeUndefined();
  expect(parseInlineEntry("ed25519:tylko-jeden")).toBeUndefined();
});

test("classifyMaterial: PEM Ed25519, linia SSH i blok PGP są rozpoznawane", () => {
  const pair = generateEd25519KeyPair();
  const ed = classifyMaterial(pair.publicKeyPem);
  expect(ed.algorithm).toBe("ed25519");
  expect(ed.keyId).toBe(pair.keyId);
  expect(classifyMaterial("ssh-ed25519 AAAAC3NzaC1lZDI1 komentarz").algorithm).toBe("ssh");
  expect(classifyMaterial("-----BEGIN PGP PUBLIC KEY BLOCK-----\nx\n-----END PGP PUBLIC KEY BLOCK-----").algorithm).toBe("openpgp");
});

test("TrustStore: pomija duplikaty keyId i filtruje po algorytmie", () => {
  const store = new TrustStore();
  store.add({ keyId: "a", algorithm: "ed25519", material: "m1", source: "inline" });
  store.add({ keyId: "a", algorithm: "ssh", material: "m2", source: "inline" });
  store.add({ keyId: "b", algorithm: "ssh", material: "m3", source: "inline" });
  expect(store.size).toBe(2);
  expect(store.isTrusted("a", "ed25519")).toBe(true);
  expect(store.isTrusted("a", "ssh")).toBe(false);
  expect(store.byAlgorithm("ssh").map((key) => key.keyId)).toEqual(["b"]);
});

test("loadTrustStore: łączy wpisy inline i pliki katalogu przez wstrzyknięte operacje", async () => {
  const pair = generateEd25519KeyPair();
  const files: Record<string, string> = { "team.pub": "ssh-ed25519 AAAAteamblob osoba", "ignore.txt": "pomijane", "release.pem": pair.publicKeyPem };
  const deps: TrustStoreDeps = {
    readDir: async () => Object.keys(files),
    readFile: async (path) => {
      const name = path.split("/").pop() ?? path;
      const value = files[name];
      if (value === undefined) throw new Error("ENOENT");
      return value;
    },
  };
  const config = resolveCryptoConfig({ DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS: "ed25519:inline-1:AAAA", DANACO_CODE_CLI_CRYPTO_TRUSTED_KEYS_DIR: "/trusted" });
  const store = await loadTrustStore(config, deps);
  expect(store.byKeyId("inline-1")?.algorithm).toBe("ed25519");
  expect(store.byAlgorithm("ssh")).toHaveLength(1);
  expect(store.byKeyId(pair.keyId)?.algorithm).toBe("ed25519");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
