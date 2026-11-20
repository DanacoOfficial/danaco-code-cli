// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy podłączenia apiKeyHelper: pierwszeństwo przed kluczem ze środowiska, wysyłka klucza w
// nagłówku x-api-key przez klienta i przez rejestr kont oraz błąd, gdy polecenie nie daje klucza.

import { describe, expect, test } from "bun:test";
import { authSourceName, resolveAuth } from "../../src/auth/sources.ts";
import { authSourceFor } from "../../src/sdk/client.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { AccountPool, AccountRegistry, MemoryStateStore, createRotatingFetch, credentialFromAuth } from "../../src/gateway/local/index.ts";

describe("apiKeyHelper wiring", () => {
  test("the helper command takes precedence over the API key from the environment", async () => {
    const auth = resolveAuth(readSectorKeys({ DANACO_AUTH_API_KEY: "sk-env" }), { apiKeyHelper: "printf sk-helper" });
    expect(authSourceName(auth)).toBe("api-key-helper");
    if (!auth) throw new Error("auth missing");
    expect(await authSourceFor(auth).path()).toEqual({ kind: "apiKey", apiKey: "sk-helper" });
    expect(authSourceName(resolveAuth(readSectorKeys({ DANACO_AUTH_API_KEY: "sk-env" })))).toBe("api-key");
  });

  test("a helper without a usable key makes the request fail with a clear error", async () => {
    const auth = resolveAuth(readSectorKeys({}), { apiKeyHelper: "exit 3" });
    if (!auth) throw new Error("auth missing");
    const original = console.error;
    console.error = () => undefined;
    try {
      await expect(authSourceFor(auth).path()).rejects.toThrow("apiKeyHelper did not return a usable API key");
    } finally {
      console.error = original;
    }
  });

  test("the account registry and the rotating fetch send the helper key as x-api-key", async () => {
    const auth = resolveAuth(readSectorKeys({}), { apiKeyHelper: "printf sk-helper" });
    if (!auth) throw new Error("auth missing");
    let registry: AccountRegistry | undefined;
    const pool = new AccountPool({ accounts: () => registry?.usableNames() ?? [] });
    registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined, pool });
    registry.attachTransient({ name: "environment", kind: "apiKey" }, credentialFromAuth(auth));
    expect(await registry.authSourceFor("g").path()).toEqual({ kind: "apiKey", apiKey: "sk-helper" });
    let sent = "";
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      fetch: async (_url, init) => {
        sent = new Headers(init.headers).get("x-api-key") ?? "";
        return new Response("{}");
      },
    });
    await rotating("https://api.example.test/v1/messages", { method: "POST", body: "{}" });
    expect(sent).toBe("sk-helper");
  });
});
