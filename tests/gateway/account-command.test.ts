// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy złożenia rejestru kont dla silnika i komendy `/account`: konto tymczasowe ze środowiska,
// ścieżki katalogu kont, przełączanie, logowanie, wylogowanie oraz klient na rejestrze kont.

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StaticTokenProvider } from "../../src/auth/token-provider.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { createClient } from "../../src/sdk/client.ts";
import {
  AccountRegistry,
  MemoryStateStore,
  accountsDirectory,
  createAccountRegistry,
  handleAccountControl,
  parseAccountArgs,
  runAccountCommand,
} from "../../src/gateway/index.ts";

/** Tworzy rejestr w pamięci z dwoma kontami tokenowymi. */
async function twoAccounts(): Promise<AccountRegistry> {
  const registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined });
  await registry.add({ name: "work", kind: "oauth" }, { kind: "token", provider: new StaticTokenProvider("tw", "credentials-store") });
  await registry.add({ name: "home", kind: "oauth" }, { kind: "token", provider: new StaticTokenProvider("th", "credentials-store") });
  return registry;
}

describe("account registry setup for the engine", () => {
  test("the accounts directory defaults to the home directory and follows the variable", () => {
    expect(accountsDirectory({}, "/home/u")).toBe("/home/u/.danaco/accounts");
    expect(accountsDirectory({ DANACO_AUTH_ACCOUNTS_DIR: "/srv/acc" }, "/home/u")).toBe("/srv/acc");
  });

  test("a single token from the environment becomes the default transient account and is not saved", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-setup-"));
    try {
      const env = { DANACO_AUTH_ACCOUNTS_DIR: directory, DANACO_AUTH_TOKEN: "env-token" };
      const keys = readSectorKeys(env);
      const auth = { kind: "token" as const, provider: new StaticTokenProvider("env-token", "env"), url: "https://example.test" };
      const registry = await createAccountRegistry({ env, keys, auth });
      expect(registry.activeFor("any")).toBe("environment");
      const source = registry.authSourceFor("any");
      expect(await source.path()).toEqual({ kind: "token", token: "env-token" });
      expect(source.usesTokenCache).toBe(false);
      await registry.add({ name: "work", kind: "oauth" }, { kind: "token", provider: new StaticTokenProvider("tw", "credentials-store") });
      expect(registry.activeFor("default")).toBe("environment");
      await registry.switchTo("default", "work");
      expect(registry.activeFor("default")).toBe("work");
      expect(registry.activeFor("any")).toBe("environment");
      expect(registry.authSourceFor("default").usesTokenCache).toBe(true);
      const saved = await Bun.file(join(directory, "accounts.json")).text();
      expect(saved.includes("environment")).toBe(false);
      expect(saved.includes("token")).toBe(false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("the client built on the registry sends the token of the account active at each request", async () => {
    const registry = await twoAccounts();
    const seen: string[] = [];
    const fetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      seen.push(new Headers(init?.headers).get("authorization") ?? "");
      return new Response(JSON.stringify({ input_tokens: 1 }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const keys = readSectorKeys({ DANACO_SDK_MAX_RETRIES: "0" });
    const client = await createClient({
      keys,
      auth: { kind: "accounts", source: registry.authSourceFor("g"), url: "https://example.test" },
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    const params = { model: "claude-haiku-4-5", messages: [{ role: "user" as const, content: "hi" }] };
    await client.messages.countTokens(params);
    await registry.switchTo("g", "home");
    await client.messages.countTokens(params);
    expect(seen).toEqual(["Bearer tw", "Bearer th"]);
    expect(client.identity.kind).toBe("accounts");
  });
});

describe("account command", () => {
  test("arguments are parsed into actions and invalid input gives the usage text", () => {
    expect(parseAccountArgs("")).toEqual({ kind: "list" });
    expect(parseAccountArgs("switch home")).toEqual({ kind: "switch", name: "home" });
    expect(parseAccountArgs(["logout", "work"])).toEqual({ kind: "logout", name: "work" });
    expect(parseAccountArgs("switch").kind).toBe("invalid");
    expect(parseAccountArgs("switch ../x")).toEqual({ kind: "invalid", message: "invalid account name: ../x" });
    expect(parseAccountArgs("remove x").kind).toBe("invalid");
  });

  test("list marks the active account of the group and returns a view model", async () => {
    const registry = await twoAccounts();
    const result = await runAccountCommand("list", { registry, group: "g" });
    expect(result.ok).toBe(true);
    expect(result.text.split("\n")[0]?.startsWith("* work  oauth  available")).toBe(true);
    expect(result.text.split("\n")[1]?.startsWith("  home")).toBe(true);
    expect(result.view.meta?.source).toBe("account");
    expect(result.view.root.children?.length).toBe(3);
  });

  test("switch changes the active account and an unknown account is reported without throwing", async () => {
    const registry = await twoAccounts();
    expect((await runAccountCommand("switch home", { registry, group: "g" })).ok).toBe(true);
    expect(registry.activeFor("g")).toBe("home");
    const failed = await runAccountCommand("switch nobody", { registry, group: "g" });
    expect(failed).toMatchObject({ ok: false, text: "unknown account: nobody" });
  });

  test("login adds an account through the injected login and logout revokes and removes it", async () => {
    const registry = await twoAccounts();
    const revoked: string[] = [];
    const context = {
      registry,
      group: "g",
      login: async () => ({ credential: { kind: "token" as const, provider: new StaticTokenProvider("tn", "credentials-store") } }),
      revoke: async (name: string) => {
        revoked.push(name);
      },
    };
    expect((await runAccountCommand("login third", context)).ok).toBe(true);
    expect(registry.list().map((entry) => entry.name)).toEqual(["work", "home", "third"]);
    expect((await runAccountCommand("logout third", context)).ok).toBe(true);
    expect(revoked).toEqual(["third"]);
    expect((await runAccountCommand("login x", { registry, group: "g" })).text).toBe("Login is not available in this mode.");
  });

  test("the transient environment account cannot be logged out", async () => {
    const registry = await twoAccounts();
    registry.attachTransient({ name: "environment", kind: "token" }, { kind: "token", provider: new StaticTokenProvider("e", "env") });
    const result = await runAccountCommand("logout environment", { registry, group: "g" });
    expect(result.ok).toBe(false);
    expect(registry.activeFor("g")).toBe("environment");
  });
});

describe("account control requests for the desktop client", () => {
  test("the list uses the agreed field names and marks the active account", async () => {
    const registry = await twoAccounts();
    const response = await handleAccountControl({ type: "accounts_list" }, { registry, group: "g" });
    expect(response.ok).toBe(true);
    expect(response.active).toBe("work");
    expect(response.accounts[0]).toEqual({
      id: "work",
      label: "work",
      kind: "token",
      source: "oauth",
      active: true,
      token_valid_until: null,
      excluded_until: null,
      needs_login: false,
      status: "available",
      inflight: 0,
      usage_window: { "5h": null, "7d": null },
    });
  });

  test("switch, login with an API key and logout keep the other accounts logged in", async () => {
    const registry = await twoAccounts();
    const context = { registry, group: "g" };
    expect((await handleAccountControl({ type: "account_switch", account_id: "home" }, context)).active).toBe("home");
    const added = await handleAccountControl({ type: "account_login", method: "apiKey", api_key: "sk-x", label: "Key" }, context);
    expect(added.accounts.map((entry) => [entry.id, entry.kind, entry.label])).toEqual([
      ["work", "token", "work"],
      ["home", "token", "home"],
      ["account-1", "apiKey", "Key"],
    ]);
    const removed = await handleAccountControl({ type: "account_logout", account_id: "work" }, context);
    expect(removed.accounts.map((entry) => entry.id)).toEqual(["home", "account-1"]);
    expect(removed.active).toBe("home");
  });

  test("errors are returned with a code and the current list instead of throwing", async () => {
    const registry = await twoAccounts();
    const response = await handleAccountControl({ type: "account_login", method: "token" }, { registry, group: "g" });
    expect(response.ok).toBe(false);
    expect(response.error?.code).toBe("ACCOUNT_LOGIN_UNAVAILABLE");
    expect(response.accounts.length).toBe(2);
  });
});
