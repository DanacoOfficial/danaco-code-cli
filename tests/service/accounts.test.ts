// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy sprawdzają, że żądania kont trafiają do obsługi kont bramy w jej kształcie, a błędne pola
// kończą się odmową, zanim brama zostanie wywołana.

import { expect, test } from "bun:test";
import { handleAccountRequest } from "../../src/service/accounts.ts";
import type { AccountsPort } from "../../src/service/accounts.ts";
import type { AccountControlRequest } from "../../src/gateway/local/account-control.ts";

function port(): { port: AccountsPort; seen: AccountControlRequest[] } {
  const seen: AccountControlRequest[] = [];
  return {
    seen,
    port: async (request) => {
      seen.push(request);
      return { ok: true, accounts: [], active: "a" };
    },
  };
}

test("a valid request reaches the gateway and its response is returned unchanged", async () => {
  const { port: accounts, seen } = port();
  const body = { subtype: "account_login", method: "apiKey", api_key: "k", label: "Work" };
  const result = await handleAccountRequest(body, accounts);
  expect(result).toEqual({ ok: true, response: { ok: true, accounts: [], active: "a" } });
  expect(seen).toEqual([{ type: "account_login", method: "apiKey", api_key: "k", label: "Work" }]);
});

test("an OAuth login passes the code and state to the gateway", async () => {
  const { port: accounts, seen } = port();
  const body = { subtype: "account_login", method: "oauth", code: "c", state: "s" };
  await handleAccountRequest(body, accounts);
  expect(seen).toEqual([{ type: "account_login", method: "oauth", code: "c", state: "s" }]);
});

test("the list, switch and logout requests are mapped to gateway request types", async () => {
  const { port: accounts, seen } = port();
  await handleAccountRequest({ subtype: "accounts_list" }, accounts);
  await handleAccountRequest({ subtype: "account_switch", account_id: "b" }, accounts);
  await handleAccountRequest({ subtype: "account_logout", account_id: "b" }, accounts);
  expect(seen).toEqual([
    { type: "accounts_list" },
    { type: "account_switch", account_id: "b" },
    { type: "account_logout", account_id: "b" },
  ]);
});

test("wrong fields are refused before the gateway is called", async () => {
  const { port: accounts, seen } = port();
  const noId = await handleAccountRequest({ subtype: "account_switch" }, accounts);
  const noIdError = "account_switch: account_id must be a non-empty string";
  expect(noId).toEqual({ ok: false, error: noIdError });
  const method = await handleAccountRequest({ subtype: "account_login", method: "x" }, accounts);
  const methodError = 'account_login: method must be "apiKey", "token" or "oauth"';
  expect(method).toEqual({ ok: false, error: methodError });
  const badToken = { subtype: "account_login", method: "token", token: 5 };
  const token = await handleAccountRequest(badToken, accounts);
  expect(token).toEqual({ ok: false, error: "account_login: token must be a string" });
  expect(seen).toEqual([]);
});

test("without an accounts port the request is unsupported", async () => {
  const result = await handleAccountRequest({ subtype: "accounts_list" }, undefined);
  expect(result).toEqual({
    ok: false,
    error: "Unsupported control request subtype: accounts_list",
    code: "unsupported_request",
  });
});
