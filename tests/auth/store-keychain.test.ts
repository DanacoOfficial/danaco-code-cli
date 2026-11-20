// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy magazynu poświadczeń w składzie systemowym: zapis, jawne przejście na plik zaszyfrowany,
// migracja z dotychczasowego pliku jawnego oraz wybór magazynu przez konfigurację.

import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileCredentialStore, KeychainCredentialStore, createCredentialStore } from "../../src/auth/store.ts";
import type { StoreNotice } from "../../src/auth/store.ts";
import { KeychainUnavailableError } from "../../src/crypto/errors.ts";
import { EncryptedFileKeychain } from "../../src/crypto/keychain/encrypted-file.ts";
import type { Keychain } from "../../src/crypto/keychain/index.ts";

const sample = { danacoOauth: { accessToken: "A1", refreshToken: "R1", expiresAt: 100, scopes: ["user:inference"] } };

function memoryKeychain(backend = "memory"): Keychain & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    backend,
    entries,
    get: async (account) => entries.get(account),
    set: async (account, secret) => void entries.set(account, secret),
    delete: async (account) => entries.delete(account),
    list: async () => [...entries.keys()],
  };
}

function brokenKeychain(): Keychain {
  const fail = async (): Promise<never> => {
    throw new KeychainUnavailableError("libsecret", "secret-tool niedostępne");
  };
  return { backend: "libsecret", get: fail, set: fail, delete: fail, list: fail };
}

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "danaco-auth-kc-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function build(dir: string, primary: Keychain, notices: StoreNotice[] = []): KeychainCredentialStore {
  return new KeychainCredentialStore({
    primary,
    fallback: new EncryptedFileKeychain(join(dir, "credentials.enc")),
    legacyPath: join(dir, "credentials.json"),
    account: "oauth-test",
    onNotice: (notice) => notices.push(notice),
  });
}

test("skład systemowy: poświadczenia trafiają do składu, a nie na dysk, i są odczytywane z powrotem", async () => {
  await withDir(async (dir) => {
    const primary = memoryKeychain();
    const store = build(dir, primary);
    expect(await store.read()).toBeNull();
    await store.write(sample);
    expect(JSON.parse(primary.entries.get("oauth-test") ?? "{}")).toEqual(sample);
    expect(await store.readStrict()).toEqual(sample);
    expect(store.activeBackend).toBe("memory");
    expect(store.notices).toEqual([]);
    await expect(stat(join(dir, "credentials.json"))).rejects.toThrow();
    await expect(stat(join(dir, "credentials.enc"))).rejects.toThrow();
  });
});

test("skład niedostępny: magazyn jawnie przechodzi na plik zaszyfrowany i zgłasza to powiadomieniem", async () => {
  await withDir(async (dir) => {
    const notices: StoreNotice[] = [];
    const store = build(dir, brokenKeychain(), notices);
    await store.write(sample);
    expect(store.activeBackend).toBe("encrypted-file");
    expect(notices.length).toBe(1);
    expect(notices[0]).toMatchObject({ kind: "fallback_encrypted_file", backend: "encrypted-file" });
    expect(notices[0]?.message).toContain("niedostępny");
    const onDisk = await readFile(join(dir, "credentials.enc"), "utf8");
    expect(onDisk).not.toContain("A1");
    expect(onDisk).not.toContain("R1");
    expect(await store.readStrict()).toEqual(sample);
    await store.write({ danacoOauth: { ...sample.danacoOauth, accessToken: "A2" } });
    expect(notices.length).toBe(1);
    expect((await build(dir, brokenKeychain()).read())?.danacoOauth?.accessToken).toBe("A2");
  });
});

test("skład wraca do działania: wpis ze składu zastępczego jest czytelny, a zapis usuwa przestarzały szyfrogram", async () => {
  await withDir(async (dir) => {
    await build(dir, brokenKeychain()).write(sample);
    const primary = memoryKeychain();
    const store = build(dir, primary);
    expect(await store.read()).toEqual(sample);
    await store.write({ danacoOauth: { ...sample.danacoOauth, accessToken: "A3" } });
    expect(JSON.parse(primary.entries.get("oauth-test") ?? "{}").danacoOauth.accessToken).toBe("A3");
    expect(await new EncryptedFileKeychain(join(dir, "credentials.enc")).get("oauth-test")).toBeUndefined();
  });
});

test("migracja: poświadczenia z pliku jawnego przechodzą do składu, a plik jawny znika po potwierdzeniu zapisu", async () => {
  await withDir(async (dir) => {
    await new FileCredentialStore(join(dir, "credentials.json")).write(sample);
    const primary = memoryKeychain();
    const notices: StoreNotice[] = [];
    const store = build(dir, primary, notices);
    expect(await store.readStrict()).toEqual(sample);
    expect(JSON.parse(primary.entries.get("oauth-test") ?? "{}")).toEqual(sample);
    await expect(stat(join(dir, "credentials.json"))).rejects.toThrow();
    expect(notices).toEqual([expect.objectContaining({ kind: "migrated_legacy_file", backend: "memory" })]);
    expect(await store.readStrict()).toEqual(sample);
    expect(notices.length).toBe(1);
  });
});

test("migracja przy niedostępnym składzie kończy się w pliku zaszyfrowanym z obydwoma powiadomieniami", async () => {
  await withDir(async (dir) => {
    await new FileCredentialStore(join(dir, "credentials.json")).write(sample);
    const notices: StoreNotice[] = [];
    const store = build(dir, brokenKeychain(), notices);
    expect(await store.readStrict()).toEqual(sample);
    expect(notices.map((notice) => notice.kind)).toEqual(["fallback_encrypted_file", "migrated_legacy_file"]);
    await expect(stat(join(dir, "credentials.json"))).rejects.toThrow();
    expect(await build(dir, brokenKeychain()).read()).toEqual(sample);
  });
});

test("migracja, której zapis zawodzi, pozostawia plik jawny nietknięty i zgłasza niepowodzenie", async () => {
  await withDir(async (dir) => {
    await new FileCredentialStore(join(dir, "credentials.json")).write(sample);
    const notices: StoreNotice[] = [];
    const fallback = memoryKeychain("encrypted-file");
    fallback.set = async () => {
      throw new Error("dysk pełny");
    };
    const store = new KeychainCredentialStore({ primary: brokenKeychain(), fallback, legacyPath: join(dir, "credentials.json"), account: "oauth-test", onNotice: (notice) => notices.push(notice) });
    expect(await store.readStrict()).toEqual(sample);
    expect(notices.map((notice) => notice.kind)).toEqual(["fallback_encrypted_file", "migration_failed"]);
    expect(JSON.parse(await readFile(join(dir, "credentials.json"), "utf8"))).toEqual(sample);
  });
});

test("zapis usuwa dotychczasowy plik jawny, a uszkodzony zapis w składzie jest zgłaszany jako niepoprawny", async () => {
  await withDir(async (dir) => {
    await new FileCredentialStore(join(dir, "credentials.json")).write(sample);
    const primary = memoryKeychain();
    const store = build(dir, primary);
    await store.write(sample);
    await expect(stat(join(dir, "credentials.json"))).rejects.toThrow();
    primary.entries.set("oauth-test", "{nie json");
    await expect(store.readStrict()).rejects.toMatchObject({ code: "CREDENTIALS_MALFORMED" });
    expect(await store.read()).toBeNull();
  });
});

test("compareAndWrite i changedOnDisk: rekord innego procesu jest przyjmowany, a zmiana w składzie wykrywana", async () => {
  await withDir(async (dir) => {
    const primary = memoryKeychain();
    const store = build(dir, primary);
    await store.write(sample);
    expect(await store.changedOnDisk()).toBe(false);
    primary.entries.set("oauth-test", JSON.stringify({ danacoOauth: { ...sample.danacoOauth, refreshToken: "R-inny" } }));
    expect(await store.changedOnDisk()).toBe(true);
    expect(await store.compareAndWrite("R1", { accessToken: "Z", refreshToken: "Z", expiresAt: 1, scopes: [] })).toBe("adopted");
    expect(await store.compareAndWrite("R-inny", { accessToken: "Z", refreshToken: "Z", expiresAt: 1, scopes: [] })).toBe("saved");
    expect((await store.read())?.danacoOauth?.accessToken).toBe("Z");
    expect(await store.changedOnDisk()).toBe(false);
  });
});

test("fabryka: bez jawnej zmiennej środowiska zwraca dotychczasowy magazyn plikowy", async () => {
  await withDir(async (dir) => {
    expect(createCredentialStore(join(dir, "credentials.json"), { env: {} })).toBeInstanceOf(FileCredentialStore);
    expect(createCredentialStore(join(dir, "credentials.json"), { env: { DANACO_CRYPTO_KEYCHAIN_BACKEND: "file" } })).toBeInstanceOf(FileCredentialStore);
  });
});

test("fabryka: jawny backend systemowy daje magazyn w składzie, a nazwa konta zależy od ścieżki pliku", async () => {
  await withDir(async (dir) => {
    const primary = memoryKeychain();
    const one = createCredentialStore(join(dir, "a", "credentials.json"), { env: {}, keychain: primary });
    const two = createCredentialStore(join(dir, "b", "credentials.json"), { env: { DANACO_CRYPTO_KEYCHAIN_BACKEND: "libsecret" }, keychain: primary });
    expect(one).toBeInstanceOf(KeychainCredentialStore);
    expect(two).toBeInstanceOf(KeychainCredentialStore);
    await one.write(sample);
    await two.write({ danacoOauth: { ...sample.danacoOauth, accessToken: "B" } });
    expect(primary.entries.size).toBe(2);
    expect((await one.read())?.danacoOauth?.accessToken).toBe("A1");
    expect((await two.read())?.danacoOauth?.accessToken).toBe("B");
  });
});

test("fabryka: backend libsecret bez narzędzia degraduje do pliku zaszyfrowanego z powiadomieniem", async () => {
  await withDir(async (dir) => {
    const notices: StoreNotice[] = [];
    const runner = async (): Promise<never> => {
      throw new Error("spawn secret-tool ENOENT");
    };
    const store = createCredentialStore(join(dir, "credentials.json"), {
      env: { DANACO_CRYPTO_KEYCHAIN_BACKEND: "libsecret" },
      deps: { platform: "linux", runner },
      onNotice: (notice) => notices.push(notice),
    });
    await store.write(sample);
    expect(notices[0]?.kind).toBe("fallback_encrypted_file");
    expect(await store.read()).toEqual(sample);
    expect((await stat(join(dir, "credentials.enc"))).mode & 0o777).toBe(0o600);
  });
});

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Koniec pliku: testy magazynu poświadczeń w składzie systemowym.
// ----------------------------------------------------------------------------
