// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/auth/user-credential.test.ts
// Responsibility:   Testy wyboru poświadczenia użytkownika Danaco: kolejność źródeł, odnawianie tokenu logowania przed wygaśnięciem, jedno żądanie odnowienia przy równoległych odczytach, odnowienie po odrzuceniu tokenu, przejęcie tokenów odnowionych przez inny proces i usunięcie wygasłego logowania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { LoginCredential, credentialFromKey, resolveUserCredential, storeAccessKey, validateAccessKey } from "@danaco-code-cli/engine/auth/user-credential.ts";
import type { StoredLogin } from "@danaco-code-cli/engine/auth/token-store.ts";
import { startDanacoCodeApi } from "../../../../tests/support/danaco-code-api.ts";
import type { DanacoCodeApi } from "../../../../tests/support/danaco-code-api.ts";
import { memoryTokenStore } from "../../../../tests/support/memory-store.ts";

let api: DanacoCodeApi | undefined;
afterEach(() => api?.stop());

function login(overrides: Partial<StoredLogin> = {}): StoredLogin {
  return { accessToken: "acc-0", refreshToken: "ref-0", expiresAt: 10_000_000, user: null, ...overrides };
}

test("the sources are taken in the order variable, file, stored key, stored login", async () => {
  const store = memoryTokenStore({ accessKey: "klucz-z-magazynu" });
  expect((await resolveUserCredential({ DANACO_CODE_CLI_ACCESS_KEY: "klucz-ze-zmiennej", DANACO_CODE_CLI_ACCESS_KEY_FILE: "/plik" }, { store, readFile: () => "klucz-z-pliku" }))?.source).toBe("access-key-env");
  expect((await resolveUserCredential({ DANACO_CODE_CLI_ACCESS_KEY_FILE: "/plik" }, { store, readFile: () => "klucz-z-pliku\n" }))?.source).toBe("access-key-file");
  const stored = await resolveUserCredential({}, { store });
  expect(stored?.source).toBe("access-key-store");
  expect(await stored?.getToken()).toBe("klucz-z-magazynu");
  expect((await resolveUserCredential({}, { store: memoryTokenStore({ login: login() }) }))?.source).toBe("login");
  expect(await resolveUserCredential({}, { store: memoryTokenStore() })).toBeNull();
});

test("an access key never expires and is not refreshed", async () => {
  const credential = credentialFromKey("klucz", "access-key-env");
  expect(credential.usesTokenCache).toBe(false);
  credential.invalidate();
  expect(await credential.getToken()).toBe("klucz");
});

test("an invalid key and an unreadable key file are reported without the key", async () => {
  expect(() => validateAccessKey("ma spacje")).toThrow("The access key is invalid");
  await expect(resolveUserCredential({ DANACO_CODE_CLI_ACCESS_KEY: "ma spacje" }, { store: memoryTokenStore() })).rejects.toThrow("invalid");
  await expect(resolveUserCredential({ DANACO_CODE_CLI_ACCESS_KEY_FILE: "/brak" }, { store: memoryTokenStore(), readFile: () => { throw new Error("brak pliku"); } })).rejects.toThrow("cannot be read");
  await expect(resolveUserCredential({ DANACO_CODE_CLI_ACCESS_KEY_FILE: "/pusty" }, { store: memoryTokenStore(), readFile: () => "  " })).rejects.toThrow("holds no access key");
});

test("storing an access key replaces the stored login", async () => {
  const store = memoryTokenStore({ login: login() });
  expect(await storeAccessKey("nowy-klucz", {}, { store })).toBe("pamięć testowa");
  expect(store.current()).toEqual({ accessKey: "nowy-klucz" });
});

test("a valid login token is returned without a request", async () => {
  api = startDanacoCodeApi();
  const credential = await resolveUserCredential({ DANACO_CODE_CLI_CODE_API_URL: api.url }, { store: memoryTokenStore({ login: login() }), now: () => 1_000_000 });
  expect(credential?.usesTokenCache).toBe(true);
  expect(await credential?.getToken()).toBe("acc-0");
  expect(api.requests).toHaveLength(0);
});

test("a token close to its expiry is refreshed before it expires and the new tokens are stored", async () => {
  api = startDanacoCodeApi();
  api.issued.refresh.push("ref-0");
  const store = memoryTokenStore({ login: login({ expiresAt: 1_000_000 + 100_000 }) });
  const credential = await resolveUserCredential({ DANACO_CODE_CLI_CODE_API_URL: api.url }, { store, now: () => 1_000_000 });
  expect(await credential?.getToken()).toBe("acc-1");
  expect(store.current().login?.refreshToken).toBe("ref-1");
  expect(api.requests.map((request) => request.path)).toEqual(["/v1/auth/refresh"]);
});

test("the refresh margin comes from DANACO_CODE_CLI_AUTH_REFRESH_MARGIN_SECONDS", async () => {
  api = startDanacoCodeApi();
  api.issued.refresh.push("ref-0");
  const env = { DANACO_CODE_CLI_CODE_API_URL: api.url, DANACO_CODE_CLI_AUTH_REFRESH_MARGIN_SECONDS: "10" };
  const credential = await resolveUserCredential(env, { store: memoryTokenStore({ login: login({ expiresAt: 1_000_000 + 100_000 }) }), now: () => 1_000_000 });
  expect(await credential?.getToken()).toBe("acc-0");
  expect(api.requests).toHaveLength(0);
});

test("parallel reads of an expiring token cause one refresh request", async () => {
  api = startDanacoCodeApi();
  api.issued.refresh.push("ref-0");
  const credential = await resolveUserCredential({ DANACO_CODE_CLI_CODE_API_URL: api.url }, { store: memoryTokenStore({ login: login({ expiresAt: 0 }) }), now: () => 1_000_000 });
  const tokens = await Promise.all([credential?.getToken(), credential?.getToken(), credential?.getToken()]);
  expect(tokens).toEqual(["acc-1", "acc-1", "acc-1"]);
  expect(api.requests.filter((request) => request.path === "/v1/auth/refresh")).toHaveLength(1);
});

test("a token rejected by the interface is refreshed on the next read", async () => {
  api = startDanacoCodeApi();
  api.issued.refresh.push("ref-0");
  const credential = await resolveUserCredential({ DANACO_CODE_CLI_CODE_API_URL: api.url }, { store: memoryTokenStore({ login: login() }), now: () => 1_000_000 });
  expect(await credential?.getToken()).toBe("acc-0");
  credential?.invalidate();
  expect(await credential?.getToken()).toBe("acc-1");
});

test("tokens refreshed by another process are adopted without a request", async () => {
  api = startDanacoCodeApi();
  const store = memoryTokenStore({ login: login({ expiresAt: 0 }) });
  const credential = new LoginCredential({ DANACO_CODE_CLI_CODE_API_URL: api.url }, store, login({ expiresAt: 0 }), { now: () => 1_000_000 });
  await store.write({ login: login({ accessToken: "acc-obcy", expiresAt: 9_000_000 }) });
  expect(await credential.getToken()).toBe("acc-obcy");
  expect(api.requests).toHaveLength(0);
});

test("a rejected refresh token removes the stored login and asks for a new login", async () => {
  api = startDanacoCodeApi({ rejectRefresh: true });
  const store = memoryTokenStore({ login: login({ expiresAt: 0 }) });
  const credential = await resolveUserCredential({ DANACO_CODE_CLI_CODE_API_URL: api.url }, { store, now: () => 1_000_000 });
  await expect(credential?.getToken()).rejects.toThrow("danaco-code login");
  expect(store.current()).toEqual({});
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
