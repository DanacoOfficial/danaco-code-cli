// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy żądań kont trybu usługi: przełożenie widoku rejestru na wiersze listy, sprawdzenie pól
// żądań oraz adapter rejestru kont bramy z wylogowaniem i logowaniem.

import { expect, test } from "bun:test";
import {
  accountRow,
  accountsFromRegistry,
  handleAccountRequest,
} from "../../src/service/accounts.ts";
import type { AccountsPort } from "../../src/service/accounts.ts";
import { AccountRegistry, MemoryStateStore } from "../../src/gateway/accounts.ts";
import type { AccountView } from "../../src/gateway/accounts.ts";

const VIEW: AccountView = {
  name: "work",
  kind: "oauth",
  label: "Work",
  loaded: true,
  transient: false,
  activeIn: ["main"],
  tokenExpiresAt: Date.UTC(2026, 10, 20, 12, 0, 0),
  inflight: 0,
  exclusions: [
    {
      account: "work",
      model: null,
      kind: "rate_limit" as never,
      window: "5h",
      until: Date.UTC(2026, 10, 19),
    },
  ],
};

test("a registry view becomes an account row with ISO times and the token kind", () => {
  expect(accountRow(VIEW, "main")).toEqual({
    id: "work",
    label: "Work",
    kind: "token",
    active: true,
    token_valid_until: "2026-11-20T12:00:00.000Z",
    excluded_until: "2026-11-19T00:00:00.000Z",
    usage_window: "5h",
  });
  const plain = accountRow({ ...VIEW, label: null, exclusions: [], tokenExpiresAt: null }, "other");
  expect(plain.label).toBe("work");
  expect(plain.active).toBe(false);
  expect(plain.token_valid_until).toBe("");
  expect(plain.excluded_until).toBe("");
});

function port(): AccountsPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    list: () => [],
    switchTo: async (id) => void calls.push("switch:" + id),
    login: async (method, id) => void calls.push(`login:${method}:${id ?? ""}`),
    logout: async (id) => {
      if (id === "env") throw new Error("cannot log out");
      calls.push("logout:" + id);
    },
  };
}

test("account requests check their fields and call the port", async () => {
  const accounts = port();
  expect(await handleAccountRequest({ subtype: "accounts_list" }, accounts)).toEqual({
    ok: true,
    response: { accounts: [] },
  });
  const switchBody = { subtype: "account_switch", account_id: "a" };
  const switched = await handleAccountRequest(switchBody, accounts);
  expect(switched).toEqual({ ok: true });
  expect(await handleAccountRequest({ subtype: "account_switch" }, accounts)).toEqual({
    ok: false,
    error: "account_switch: account_id must be a non-empty string",
  });
  expect(await handleAccountRequest({ subtype: "account_login", method: "x" }, accounts)).toEqual({
    ok: false,
    error: 'account_login: method must be "apiKey" or "token"',
  });
  await handleAccountRequest({ subtype: "account_login", method: "token" }, accounts);
  const logoutBody = { subtype: "account_logout", account_id: "env" };
  const logout = await handleAccountRequest(logoutBody, accounts);
  expect(logout).toEqual({ ok: false, error: "account_logout: cannot log out" });
  expect(accounts.calls).toEqual(["switch:a", "login:token:"]);
});

test("account requests without an accounts port are unsupported", async () => {
  const result = await handleAccountRequest({ subtype: "accounts_list" }, undefined);
  expect(result).toEqual({
    ok: false,
    error: "Unsupported control request subtype: accounts_list",
    code: "unsupported_request",
  });
});

test("the registry adapter lists, switches and refuses to log out unknown accounts", async () => {
  const registry = new AccountRegistry({
    store: new MemoryStateStore(),
    createCredential: () => ({ kind: "apiKey", apiKey: "k" }),
  });
  await registry.load();
  await registry.add({ name: "alpha", kind: "apiKey" }, { kind: "apiKey", apiKey: "k" });
  const accounts = accountsFromRegistry(registry, "main");
  await accounts.switchTo("alpha");
  const rows = await accounts.list();
  expect(rows.map((row) => [row.id, row.kind, row.active])).toEqual([["alpha", "apiKey", true]]);
  await expect(accounts.logout("ghost")).rejects.toThrow("unknown account: ghost");
  const login = accounts.login("token", undefined);
  await expect(login).rejects.toThrow("Login is not available in this mode.");
  await accounts.logout("alpha");
  expect((await accounts.list()).length).toBe(0);
});
