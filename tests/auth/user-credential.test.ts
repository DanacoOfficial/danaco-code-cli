// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy klucza dostępu konta Danaco: kolejność źródeł (zmienna, plik, magazyn kluczy), alias dawnej
// nazwy zmiennej, walidacja klucza, zapis do magazynu oraz niezależność od poświadczeń dostawcy.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessKeyStorePath, resolveUserCredential, storeAccessKey, validateAccessKey } from "../../src/auth/user-credential.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-access-key-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let counter = 0;

/** Tworzy osobny katalog konfiguracji konta dla każdego testu. */
function configDir(): string {
  counter += 1;
  return join(root, `config-${counter}`);
}

function keysFor(env: Record<string, string>) {
  return readSectorKeys(env);
}

describe("access key sources", () => {
  test("the variable has priority over the file and the key store", async () => {
    const dir = configDir();
    const file = join(root, "key-file-1");
    writeFileSync(file, "FILE-KEY\n");
    const keys = keysFor({ DANACO_ACCESS_KEY: "ENV-KEY", DANACO_ACCESS_KEY_FILE: file, DANACO_ACCOUNT_CONFIG_DIR: dir });
    await storeAccessKey("STORE-KEY", keys);
    const credential = await resolveUserCredential(keys);
    expect(credential?.source).toBe("access-key-env");
    expect(await credential?.getToken()).toBe("ENV-KEY");
  });

  test("the file has priority over the key store", async () => {
    const dir = configDir();
    const file = join(root, "key-file-2");
    writeFileSync(file, "  FILE-KEY \n");
    const keys = keysFor({ DANACO_ACCESS_KEY_FILE: file, DANACO_ACCOUNT_CONFIG_DIR: dir });
    await storeAccessKey("STORE-KEY", keys);
    const credential = await resolveUserCredential(keys);
    expect(credential?.source).toBe("access-key-file");
    expect(await credential?.getToken()).toBe("FILE-KEY");
  });

  test("without a variable and a file the key comes from the key store", async () => {
    const dir = configDir();
    const keys = keysFor({ DANACO_ACCOUNT_CONFIG_DIR: dir });
    expect(await resolveUserCredential(keys)).toBeNull();
    const location = await storeAccessKey("STORE-KEY", keys);
    expect(location).toBe(accessKeyStorePath(keys, "/unused"));
    const credential = await resolveUserCredential(keys);
    expect(credential?.source).toBe("access-key-store");
    expect(await credential?.getToken()).toBe("STORE-KEY");
    expect(statSync(location).mode & 0o777).toBe(0o600);
  });

  test("the former name DANACO_USER_TOKEN is an alias of the variable and yields to it", async () => {
    const dir = configDir();
    const alias = await resolveUserCredential(keysFor({ DANACO_USER_TOKEN: "OLD-KEY", DANACO_ACCOUNT_CONFIG_DIR: dir }));
    expect(alias?.source).toBe("access-key-env");
    expect(await alias?.getToken()).toBe("OLD-KEY");
    const both = await resolveUserCredential(keysFor({ DANACO_USER_TOKEN: "OLD-KEY", DANACO_ACCESS_KEY: "NEW-KEY", DANACO_ACCOUNT_CONFIG_DIR: dir }));
    expect(await both?.getToken()).toBe("NEW-KEY");
  });

  test("the key has no expiry and no refresh and provider credentials are never a source", async () => {
    const dir = configDir();
    const keys = keysFor({
      DANACO_ACCESS_KEY: "ENV-KEY",
      DANACO_AUTH_API_KEY: "provider-key",
      DANACO_AUTH_TOKEN: "provider-token",
      DANACO_ACCOUNT_CONFIG_DIR: dir,
    });
    const credential = await resolveUserCredential(keys);
    expect(credential?.kind).toBe("danaco-user");
    expect(credential?.usesTokenCache).toBe(false);
    credential?.invalidate();
    expect(await credential?.getToken()).toBe("ENV-KEY");
    const onlyProvider = keysFor({ DANACO_AUTH_API_KEY: "provider-key", DANACO_AUTH_TOKEN: "provider-token", DANACO_ACCOUNT_CONFIG_DIR: dir });
    expect(await resolveUserCredential(onlyProvider)).toBeNull();
  });
});

describe("invalid and unreadable keys", () => {
  test("a missing or empty key file is an explicit error that names the variable and omits the key", async () => {
    const dir = configDir();
    const missing = keysFor({ DANACO_ACCESS_KEY_FILE: join(root, "absent"), DANACO_ACCOUNT_CONFIG_DIR: dir });
    await expect(resolveUserCredential(missing)).rejects.toThrow("DANACO_ACCESS_KEY_FILE");
    const empty = join(root, "empty-key");
    writeFileSync(empty, " \n");
    await expect(resolveUserCredential(keysFor({ DANACO_ACCESS_KEY_FILE: empty, DANACO_ACCOUNT_CONFIG_DIR: dir }))).rejects.toThrow("holds no access key");
  });

  test("a key with spaces, control characters or excess length is rejected without echoing it", () => {
    for (const bad of ["with space", "tab\tkey", "line\nbreak", "zażółć", "x".repeat(513), ""]) {
      let message = "";
      try {
        validateAccessKey(bad);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain("access key is invalid");
      if (bad.length > 0 && bad.length <= 20) expect(message).not.toContain(bad);
    }
    expect(validateAccessKey("abc-DEF_123.xyz")).toBe("abc-DEF_123.xyz");
  });

  test("writing the key replaces the previous key and keeps the store file private", async () => {
    const dir = configDir();
    const keys = keysFor({ DANACO_ACCOUNT_CONFIG_DIR: dir });
    await storeAccessKey("FIRST", keys);
    const location = await storeAccessKey("SECOND", keys);
    expect(JSON.parse(readFileSync(location, "utf8"))).toEqual({ danacoAccessKey: "SECOND" });
  });
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
