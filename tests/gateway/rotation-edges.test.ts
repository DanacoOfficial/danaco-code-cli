// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przypadków granicznych wyboru konta: odpowiedzi, które nie wykluczają konta, wykluczenie
// bez terminu po 401 dla tokenu bez odświeżania i działanie z wyłączonym przechodzeniem na inne konto.

import { describe, expect, test } from "bun:test";
import { StaticTokenProvider } from "../../src/auth/token-provider.ts";
import { AccountPool, AccountRegistry, MemoryStateStore, createRotatingFetch } from "../../src/gateway/local/index.ts";

const BODY = JSON.stringify({ model: "danaco-haiku-4-5", max_tokens: 5, messages: [] });
const URL_MESSAGES = "https://api.example.test/v1/messages";

async function twoAccounts() {
  let registry: AccountRegistry | undefined;
  const pool = new AccountPool({ accounts: () => registry?.usableNames() ?? [] });
  registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined, pool });
  for (const name of ["account-1", "account-2"])
    await registry.add({ name, kind: "token" }, { kind: "token", provider: new StaticTokenProvider(`token-${name}`, "token") });
  return { registry, pool };
}

function recorder(statusFor: (auth: string) => number) {
  const seen: string[] = [];
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    const auth = new Headers(init.headers).get("authorization") ?? "";
    seen.push(auth);
    return new Response("{}", { status: statusFor(auth) });
  };
  return { seen, fetch };
}

describe("account rotation edge cases", () => {
  test("a 400 or 500 response is returned as is and does not exclude the account", async () => {
    for (const status of [400, 500, 529]) {
      const { registry, pool } = await twoAccounts();
      const { seen, fetch } = recorder(() => status);
      const rotating = createRotatingFetch({ registry, pool, group: "g", fetch, events: () => undefined });
      expect((await rotating(URL_MESSAGES, { method: "POST", body: BODY })).status).toBe(status);
      expect(seen).toEqual(["Bearer token-account-1"]);
      expect(pool.excluded("account-1")).toBe(false);
    }
  });

  test("a 401 for a token that cannot be refreshed excludes the whole account without an end date", async () => {
    const { registry, pool } = await twoAccounts();
    const { seen, fetch } = recorder((auth) => (auth === "Bearer token-account-1" ? 401 : 200));
    const rotating = createRotatingFetch({ registry, pool, group: "g", fetch, events: () => undefined });
    expect((await rotating(URL_MESSAGES, { method: "POST", body: BODY })).status).toBe(200);
    expect(seen).toEqual(["Bearer token-account-1", "Bearer token-account-2"]);
    expect(pool.snapshot().exclusions).toEqual([{ account: "account-1", model: null, kind: "replace", window: null, until: null }]);
  });

  test("with an empty list of excluding codes a 429 is returned to the client without changing accounts", async () => {
    const { registry, pool } = await twoAccounts();
    const { seen, fetch } = recorder(() => 429);
    const rotating = createRotatingFetch({ registry, pool, group: "g", fetch, excludingStatusCodes: [], events: () => undefined });
    expect((await rotating(URL_MESSAGES, { method: "POST", body: BODY })).status).toBe(429);
    expect(seen).toEqual(["Bearer token-account-1"]);
    expect(pool.snapshot().exclusions).toEqual([]);
  });

  test("the client credential is replaced by the account credential and an API key account uses x-api-key", async () => {
    let registry: AccountRegistry | undefined;
    const pool = new AccountPool({ accounts: () => registry?.usableNames() ?? [] });
    registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined, pool });
    await registry.add({ name: "key", kind: "apiKey" }, { kind: "apiKey", apiKey: "sk-account" });
    let headers = new Headers();
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      fetch: async (_url, init) => {
        headers = new Headers(init.headers);
        return new Response("{}");
      },
    });
    await rotating(URL_MESSAGES, { method: "POST", body: BODY, headers: { authorization: "Bearer client", "x-api-key": "client" } });
    expect(headers.get("x-api-key")).toBe("sk-account");
    expect(headers.get("authorization")).toBeNull();
  });
});
