// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/hash.test.ts
// Responsibility:   Moduł hash.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hash, hashFile, normalizeDigest } from "@danaco-code-cli/crypto/hash.ts";

test("hash: sha256 zgodny z wartością referencyjną", () => {
  expect(hash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("hash: wybór algorytmu zmienia długość skrótu", () => {
  expect(hash("abc", "sha512")).toHaveLength(128);
  expect(hash("abc", "sha384")).toHaveLength(96);
});

test("normalizeDigest: nieznana nazwa spada na sha256", () => {
  expect(normalizeDigest("md5")).toBe("sha256");
  expect(normalizeDigest(undefined)).toBe("sha256");
  expect(normalizeDigest("SHA512")).toBe("sha512");
});

test("hashFile: skrót pliku równy skrótowi treści", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-hash-"));
  try {
    const path = join(dir, "plik.txt");
    await writeFile(path, "abc");
    expect(await hashFile(path)).toBe(hash("abc"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
