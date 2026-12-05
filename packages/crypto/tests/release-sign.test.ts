// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/release-sign.test.ts
// Responsibility:   Moduł release-sign.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateEd25519KeyPair } from "@danaco-code-cli/crypto/ed25519.ts";
import { FileKeychain } from "@danaco-code-cli/crypto/keychain/file.ts";
import { buildSumsFile, parseSumsFile, signRelease, verifyReleaseDigests, verifyReleaseSignature } from "@danaco-code-cli/crypto/release-sign.ts";
import { resolveCryptoConfig } from "@danaco-code-cli/crypto/settings.ts";
import { TrustStore } from "@danaco-code-cli/crypto/trust-store.ts";

test("sumy: zapis i odczyt listy są odwracalne", () => {
  const entries = [{ hash: "aa", name: "danaco-code" }, { hash: "bb", name: "notki.txt" }];
  expect(parseSumsFile(buildSumsFile(entries))).toEqual(entries);
});

test("release: podpis sum weryfikuje się zaufanym kluczem, a podmiana go unieważnia", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-rel-"));
  try {
    const fileA = join(dir, "danaco-code");
    const fileB = join(dir, "notki.txt");
    await writeFile(fileA, "binarka");
    await writeFile(fileB, "notatki");
    const pair = generateEd25519KeyPair();
    const keychain = new FileKeychain(join(dir, "kc.json"));
    await keychain.set("release", pair.privateKeyPem);
    const signed = await signRelease({ filePaths: [fileA, fileB], keychain, signKeyId: "release" });
    const config = resolveCryptoConfig({});
    const store = new TrustStore();
    store.add({ keyId: pair.keyId, algorithm: "ed25519", material: pair.publicKeyPem, source: "inline" });
    expect((await verifyReleaseSignature({ sums: signed.sums, signature: signed.signature, config, trustStore: store })).valid).toBe(true);
    expect((await verifyReleaseSignature({ sums: signed.sums + "x", signature: signed.signature, config, trustStore: store })).valid).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("release: sprawdzenie sum wykrywa rozbieżność po zmianie pliku", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-rel-"));
  try {
    const file = join(dir, "danaco-code");
    await writeFile(file, "binarka");
    const pair = generateEd25519KeyPair();
    const keychain = new FileKeychain(join(dir, "kc.json"));
    await keychain.set("release", pair.privateKeyPem);
    const signed = await signRelease({ filePaths: [file], keychain, signKeyId: "release" });
    expect((await verifyReleaseDigests(signed.sums, dir)).ok).toBe(true);
    await writeFile(file, "podmiana");
    expect(await verifyReleaseDigests(signed.sums, dir)).toMatchObject({ ok: false, mismatches: ["danaco-code"] });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("release: brak klucza w składzie zgłasza błąd", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-rel-"));
  try {
    const file = join(dir, "danaco-code");
    await writeFile(file, "x");
    const keychain = new FileKeychain(join(dir, "kc.json"));
    await expect(signRelease({ filePaths: [file], keychain, signKeyId: "brak" })).rejects.toThrow("brak klucza podpisu");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
