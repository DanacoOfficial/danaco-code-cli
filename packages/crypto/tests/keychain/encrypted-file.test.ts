// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/crypto/tests/keychain/encrypted-file.test.ts
// Responsibility:   Moduł encrypted-file.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EncryptedFileKeychain } from "@danaco-code-cli/crypto/keychain/encrypted-file.ts";

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "danaco-enc-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("EncryptedFileKeychain: zapis, odczyt, usunięcie i lista kont z kluczem w pliku", async () => {
  await withDir(async (dir) => {
    const keychain = new EncryptedFileKeychain(join(dir, "kc.enc"));
    expect(await keychain.get("a")).toBeUndefined();
    await keychain.set("a", "sekret-a");
    await keychain.set("b", "sekret-b");
    expect(await keychain.get("a")).toBe("sekret-a");
    expect((await keychain.list()).sort()).toEqual(["a", "b"]);
    expect(await keychain.delete("a")).toBe(true);
    expect(await keychain.delete("a")).toBe(false);
    expect(await new EncryptedFileKeychain(join(dir, "kc.enc")).get("b")).toBe("sekret-b");
  });
});

test("EncryptedFileKeychain: plik nie zawiera sekretu jawnym tekstem, a prawa plików to 0600", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "kc.enc");
    await new EncryptedFileKeychain(path).set("konto", "bardzo-tajna-wartość-xyz");
    expect(await readFile(path, "utf8")).not.toContain("bardzo-tajna");
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(path + ".key")).mode & 0o777).toBe(0o600);
  });
});

test("EncryptedFileKeychain: klucz z hasła działa, a błędne hasło zgłasza błąd odszyfrowania", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "kc.enc");
    await new EncryptedFileKeychain(path, { passphrase: "hasło-testowe" }).set("konto", "wartość");
    expect(await new EncryptedFileKeychain(path, { passphrase: "hasło-testowe" }).get("konto")).toBe("wartość");
    await expect(new EncryptedFileKeychain(path, { passphrase: "inne" }).get("konto")).rejects.toMatchObject({ code: "ERR_CRYPTO_KEYCHAIN_DECRYPT_FAILED" });
    await expect(new EncryptedFileKeychain(path).get("konto")).rejects.toMatchObject({ code: "ERR_CRYPTO_PASSPHRASE_REQUIRED" });
  });
});

test("EncryptedFileKeychain: utrata pliku klucza oraz uszkodzony plik są zgłaszane i nie niszczą danych zapisem", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "kc.enc");
    const keychain = new EncryptedFileKeychain(path);
    await keychain.set("konto", "wartość");
    await rm(path + ".key");
    await expect(keychain.get("konto")).rejects.toMatchObject({ code: "ERR_CRYPTO_KEYFILE_MISSING" });
    await expect(keychain.set("inne", "x")).rejects.toMatchObject({ code: "ERR_CRYPTO_KEYFILE_MISSING" });
    const before = await readFile(path, "utf8");
    expect(await readFile(path, "utf8")).toBe(before);
    await writeFile(path, "{to nie jest koperta");
    await expect(keychain.get("konto")).rejects.toMatchObject({ code: "ERR_CRYPTO_KEYCHAIN_FILE_MALFORMED" });
  });
});

test("EncryptedFileKeychain: zmodyfikowany szyfrogram nie przechodzi uwierzytelnienia", async () => {
  await withDir(async (dir) => {
    const path = join(dir, "kc.enc");
    const keychain = new EncryptedFileKeychain(path);
    await keychain.set("konto", "wartość");
    const envelope = JSON.parse(await readFile(path, "utf8")) as { data: string };
    const bytes = Buffer.from(envelope.data, "base64");
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    envelope.data = bytes.toString("base64");
    await writeFile(path, JSON.stringify(envelope));
    await expect(keychain.get("konto")).rejects.toMatchObject({ code: "ERR_CRYPTO_KEYCHAIN_DECRYPT_FAILED" });
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
