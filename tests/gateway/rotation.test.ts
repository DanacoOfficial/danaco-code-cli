// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy wyboru konta w Code CLI z podstawionym dostawcą: przejście do następnego konta po
// odrzuceniu, odświeżenie tokenu przed wykluczeniem, odpowiedzi przy braku kont i zliczanie
// zużycia.

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TokenProvider } from "../../src/auth/token-provider.ts";
import { StaticTokenProvider } from "../../src/auth/token-provider.ts";
import {
  AccountLimitsState,
  AccountPool,
  AccountRegistry,
  MemoryStateStore,
  UsageLedger,
  createRotatingFetch,
} from "../../src/gateway/local/index.ts";

const BODY = JSON.stringify({ model: "danaco-haiku-4-5", max_tokens: 5, messages: [{ role: "user", content: "hi" }] });
const SSE = [
  'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":1}}}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":4}}\n\n',
].join("");

class RefreshingProvider implements TokenProvider {
  readonly source = "credentials-store";
  #token = "old";
  invalidations = 0;
  async getToken(): Promise<string> {
    return this.#token;
  }
  invalidate(): void {
    this.invalidations += 1;
    this.#token = "new";
  }
  expiresAt(): number | null {
    return null;
  }
}

async function setup(names: string[], now: () => number = () => 1_800_000_000) {
  let registry: AccountRegistry | undefined;
  const pool = new AccountPool({ accounts: () => registry?.usableNames() ?? [], clock: now });
  registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined, pool });
  for (const name of names)
    await registry.add({ name, kind: "token" }, { kind: "token", provider: new StaticTokenProvider(`token-${name}`, "token") });
  return { registry, pool };
}

describe("account rotation in Code CLI", () => {
  test("a rate-limited account is excluded and the request continues on the next account", async () => {
    const { registry, pool } = await setup(["account-1", "account-2"]);
    const seen: string[] = [];
    const limits = new AccountLimitsState(undefined, () => 1_800_000_000);
    const directory = await mkdtemp(join(tmpdir(), "danaco-rotation-"));
    try {
      const ledger = new UsageLedger(directory, () => 1_800_000_000);
      const rotating = createRotatingFetch({
        registry,
        pool,
        group: "g",
        limits,
        ledger,
        clock: () => 1_800_000_000,
        events: () => undefined,
        fetch: async (_url, init) => {
          const auth = new Headers(init.headers).get("authorization") ?? "";
          seen.push(auth);
          if (auth === "Bearer token-account-1")
            return new Response('{"type":"error","error":{"type":"rate_limit_error","message":"limit"}}', {
              status: 429,
              headers: { "retry-after": "60" },
            });
          return new Response(SSE, {
            status: 200,
            headers: { "content-type": "text/event-stream", "anthropic-ratelimit-unified-5h-utilization": "0.25" },
          });
        },
      });
      const response = await rotating("https://api.example.test/v1/messages", { method: "POST", body: BODY, headers: { "x-api-key": "client" } });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(SSE);
      expect(seen).toEqual(["Bearer token-account-1", "Bearer token-account-2"]);
      expect(pool.excluded("account-1", "danaco-haiku-4-5")).toBe(true);
      expect(pool.snapshot().inflight).toEqual({});
      expect(ledger.day()[1]["account-2"]).toMatchObject({ requests: 1, input_tokens: 12, output_tokens: 4 });
      expect(limits.usageWindow("account-2")).toEqual({ "5h": 0.25, "7d": null });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("a 401 on an account with a refreshable token refreshes it once before excluding the account", async () => {
    const { registry, pool } = await setup([]);
    const provider = new RefreshingProvider();
    await registry.add({ name: "own", kind: "oauth" }, { kind: "token", provider });
    const seen: string[] = [];
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      fetch: async (_url, init) => {
        const auth = new Headers(init.headers).get("authorization") ?? "";
        seen.push(auth);
        return auth === "Bearer old" ? new Response("{}", { status: 401 }) : new Response("{}", { status: 200 });
      },
    });
    const response = await rotating("https://api.example.test/v1/messages", { method: "POST", body: BODY });
    expect(response.status).toBe(200);
    expect(seen).toEqual(["Bearer old", "Bearer new"]);
    expect(pool.excluded("own")).toBe(false);
  });

  test("when every account is limited the response is a 429 with the time of the nearest renewal", async () => {
    const now = 1_800_000_000;
    const { registry, pool } = await setup(["account-1"], () => now);
    pool.reject("account-1", 429, { "retry-after": "3600" }, "danaco-haiku-4-5");
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      clock: () => now,
      rotationMaxSeconds: 10,
      events: () => undefined,
      fetch: async () => new Response("{}", { status: 200 }),
    });
    const response = await rotating("https://api.example.test/v1/messages", { method: "POST", body: BODY });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("3600");
    expect(((await response.json()) as { error: { type: string } }).error.type).toBe("rate_limit_error");
  });

  test("without any account the response is a 503 and accounts waiting for a new login give a 503 too", async () => {
    const empty = await setup([]);
    const none = createRotatingFetch({ registry: empty.registry, pool: empty.pool, group: "g", events: () => undefined });
    expect((await none("https://api.example.test/v1/messages", { method: "POST", body: BODY })).status).toBe(503);
    const { registry, pool } = await setup(["account-1"]);
    pool.reject("account-1", 401, {}, "danaco-haiku-4-5");
    const replaced = createRotatingFetch({ registry, pool, group: "g", events: () => undefined, fetch: async () => new Response("{}") });
    const response = await replaced("https://api.example.test/v1/messages", { method: "POST", body: BODY });
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("3600");
  });

  test("cancelling a streamed response releases the account", async () => {
    const { registry, pool } = await setup(["account-1"]);
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      events: () => undefined,
      fetch: async () =>
        new Response(new ReadableStream({ pull: (controller) => controller.enqueue(new TextEncoder().encode("data: {}\n")) }), {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
    });
    const response = await rotating("https://api.example.test/v1/messages", { method: "POST", body: BODY });
    expect(pool.snapshot().inflight).toEqual({ "account-1": 1 });
    await response.body?.cancel();
    expect(pool.snapshot().inflight).toEqual({});
  });

  test("the rejection event reports the request size in bytes and not in characters", async () => {
    const { registry, pool } = await setup(["account-1"]);
    const events: string[] = [];
    const body = JSON.stringify({ model: "danaco-haiku-4-5", max_tokens: 5, messages: [{ role: "user", content: "Zażółć gęślą jaźń" }] });
    const bytes = new TextEncoder().encode(body).byteLength;
    const rotating = createRotatingFetch({
      registry,
      pool,
      group: "g",
      rotationMaxSeconds: 1,
      events: (line) => events.push(line),
      fetch: async () => new Response("{}", { status: 403 }),
    });
    await rotating("https://api.example.test/v1/messages", { method: "POST", body });
    expect(bytes).toBeGreaterThan(body.length);
    expect(events.find((line) => line.startsWith("request rejected:"))).toContain(`bytes=${bytes},`);
  });
});
