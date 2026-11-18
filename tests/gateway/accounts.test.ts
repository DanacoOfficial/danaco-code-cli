// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rejestru wielu kont: logowanie kilku kont, trwałe aktywne konto per grupa sesji,
// przełączanie bez przerywania pętli, rotacja przy blokadzie i widok kont dla operatora.

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TokenProvider } from "../../src/auth/token-provider.ts";
import { AccountPool, AccountRegistry, FileStateStore, MemoryStateStore } from "../../src/gateway/index.ts";
import type { AccountCredential, AccountDescriptor } from "../../src/gateway/index.ts";

/** Dostawca tokenu testowego zliczający pobrania i unieważnienia. */
class CountingProvider implements TokenProvider {
  readonly source = "credentials-store";
  calls = 0;
  invalidations = 0;
  readonly #token: string;

  /** Tworzy dostawcę zwracającego stały token. */
  constructor(token: string) {
    this.#token = token;
  }

  /** Zwraca token i zlicza pobranie. */
  async getToken(): Promise<string> {
    this.calls += 1;
    return this.#token;
  }

  /** Zlicza unieważnienie. */
  invalidate(): void {
    this.invalidations += 1;
  }

  /** Zwraca stałą chwilę wygaśnięcia. */
  expiresAt(): number | null {
    return 1_900_000_000_000;
  }
}

/** Buduje fabrykę poświadczeń z mapą dostawców po nazwie konta. */
function factory(providers: Map<string, CountingProvider>): (descriptor: AccountDescriptor) => AccountCredential | undefined {
  return (descriptor) => {
    const provider = providers.get(descriptor.name);
    return provider ? { kind: "token", provider } : undefined;
  };
}

describe("multiple user accounts", () => {
  test("several accounts stay logged in and the first one becomes active in the default group", async () => {
    const providers = new Map([
      ["work", new CountingProvider("token-work")],
      ["home", new CountingProvider("token-home")],
    ]);
    const registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: factory(providers) });
    await registry.add({ name: "work", kind: "oauth" });
    await registry.add({ name: "home", kind: "oauth" });
    expect(registry.list().map((entry) => entry.name)).toEqual(["work", "home"]);
    expect(registry.activeFor("default")).toBe("work");
    expect(registry.activeFor("any-group")).toBe("work");
  });

  test("switching changes only the token of the next request and keeps the in-flight one", async () => {
    const providers = new Map([
      ["work", new CountingProvider("token-work")],
      ["home", new CountingProvider("token-home")],
    ]);
    const registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: factory(providers) });
    await registry.add({ name: "work", kind: "oauth" });
    await registry.add({ name: "home", kind: "oauth" });
    const source = registry.authSourceFor("session-group-1");
    const first = await source.path();
    await registry.switchTo("session-group-1", "home");
    const second = await source.path();
    expect(first).toEqual({ kind: "token", token: "token-work" });
    expect(second).toEqual({ kind: "token", token: "token-home" });
    expect(registry.activeFor("default")).toBe("work");
    source.invalidate();
    expect(providers.get("home")?.invalidations).toBe(1);
    expect(providers.get("work")?.invalidations).toBe(0);
  });

  test("the active account per group survives a restart and secrets are not written to the state file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-accounts-"));
    try {
      const path = join(directory, "state", "accounts.json");
      const providers = new Map([
        ["work", new CountingProvider("token-work")],
        ["home", new CountingProvider("token-home")],
      ]);
      const registry = new AccountRegistry({ store: new FileStateStore(path), createCredential: factory(providers) });
      await registry.add({ name: "work", kind: "oauth", credentialsPath: "/x/work.json" });
      await registry.add({ name: "home", kind: "oauth" });
      await registry.switchTo("group-a", "home");
      const reloaded = new AccountRegistry({ store: new FileStateStore(path), createCredential: factory(providers) });
      await reloaded.load();
      expect(reloaded.activeFor("group-a")).toBe("home");
      expect(reloaded.activeFor("group-b")).toBe("work");
      const text = await Bun.file(path).text();
      expect(text.includes("token-")).toBe(false);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("an excluded active account is replaced by the pool only when rotation is enabled", async () => {
    const providers = new Map([
      ["account-1", new CountingProvider("t1")],
      ["account-2", new CountingProvider("t2")],
    ]);
    let registry: AccountRegistry | undefined;
    const pool = new AccountPool({ accounts: () => registry?.usableNames() ?? [], clock: () => 1000 });
    registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: factory(providers), pool });
    await registry.add({ name: "account-1", kind: "oauth" });
    await registry.add({ name: "account-2", kind: "oauth" });
    expect(registry.select("g")).toBe("account-1");
    pool.reject("account-1", 429, { "retry-after": "60" }, "claude-haiku-4-5");
    expect(registry.select("g", { model: "claude-haiku-4-5" })).toBeUndefined();
    expect(registry.select("g", { model: "claude-haiku-4-5", rotate: true })).toBe("account-2");
    expect(registry.view().find((entry) => entry.name === "account-1")?.exclusions[0]?.kind).toBe("limit");
  });

  test("removing an account and switching to an unknown account behave predictably", async () => {
    const providers = new Map([
      ["a", new CountingProvider("ta")],
      ["b", new CountingProvider("tb")],
    ]);
    const registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: factory(providers) });
    await registry.add({ name: "a", kind: "oauth" });
    await registry.add({ name: "b", kind: "oauth" });
    await registry.switchTo("g", "a");
    await registry.remove("a");
    expect(registry.activeFor("g")).toBe("b");
    expect(registry.switchTo("g", "missing")).rejects.toThrow("unknown account: missing");
    const view = registry.view();
    expect(view).toEqual([
      { name: "b", kind: "oauth", label: null, loaded: true, transient: false, activeIn: ["default"], tokenExpiresAt: 1_900_000_000_000, inflight: 0, exclusions: [] },
    ]);
  });

  test("an account with an API key is sent with the x-api-key path", async () => {
    const registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined });
    await registry.add({ name: "key", kind: "apiKey" }, { kind: "apiKey", apiKey: "sk-test" });
    expect(await registry.authSourceFor("g").path()).toEqual({ kind: "apiKey", apiKey: "sk-test" });
  });
});
