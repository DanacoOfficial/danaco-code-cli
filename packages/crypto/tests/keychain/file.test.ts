// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/keychain/file.test.ts
// Responsibility:   Moduł file.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileKeychain } from "@danaco-code-cli/crypto/keychain/file.ts";

test("FileKeychain: zapis, odczyt, usunięcie i lista kont", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-kc-"));
  try {
    const keychain = new FileKeychain(join(dir, "kc.json"));
    expect(await keychain.get("a")).toBeUndefined();
    await keychain.set("a", "sekret-a");
    await keychain.set("b", "sekret-b");
    expect(await keychain.get("a")).toBe("sekret-a");
    expect((await keychain.list()).sort()).toEqual(["a", "b"]);
    expect(await keychain.delete("a")).toBe(true);
    expect(await keychain.delete("a")).toBe(false);
    expect(await keychain.get("a")).toBeUndefined();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FileKeychain: dane przeżywają utworzenie nowej instancji", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-kc-"));
  try {
    const path = join(dir, "kc.json");
    await new FileKeychain(path).set("konto", "wartość");
    expect(await new FileKeychain(path).get("konto")).toBe("wartość");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FileKeychain: plik zapisany w trybie 0600", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-kc-"));
  try {
    const path = join(dir, "kc.json");
    await new FileKeychain(path).set("konto", "wartość");
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
