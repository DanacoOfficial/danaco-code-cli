// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy złożenia funkcji bramy dla Code CLI i polecenia `/gateway` z podstawionym dostawcą: token
// ze środowiska jako jedyne konto, zapis dziennika i licznika zużycia, zdjęcie blokady konta.

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StaticTokenProvider } from "../../src/auth/token-provider.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { createEngineGateway, runGatewayCommand } from "../../src/gateway/local/index.ts";

const BODY = JSON.stringify({ model: "danaco-haiku-4-5", max_tokens: 5, messages: [] });

describe("gateway assembly for Code CLI", () => {
  test("the environment token is used directly and usage reaches the log, the ledger and the status command", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-engine-gateway-"));
    try {
      const env = { DANACO_AUTH_ACCOUNTS_DIR: directory };
      const auth = { kind: "token" as const, provider: new StaticTokenProvider("env-token", "env"), url: "https://api.example.test" };
      const seen: string[] = [];
      const gateway = await createEngineGateway({
        env,
        keys: readSectorKeys(env),
        auth,
        group: "default",
        fetch: async (_url, init) => {
          seen.push(new Headers(init.headers).get("authorization") ?? "");
          return new Response(JSON.stringify({ usage: { input_tokens: 3, output_tokens: 2 } }), {
            status: 200,
            headers: { "content-type": "application/json", "anthropic-ratelimit-unified-7d-utilization": "0.4" },
          });
        },
      });
      const response = await gateway.fetch("https://api.example.test/v1/messages", { method: "POST", body: BODY });
      await response.text();
      gateway.close();
      expect(seen).toEqual(["Bearer env-token"]);
      expect(gateway.ledger.day()[1]["environment"]).toMatchObject({ requests: 1, input_tokens: 3, output_tokens: 2 });
      expect(await Bun.file(join(directory, "logs", "requests.log")).text()).toContain('"account":"environment"');
      expect(await Bun.file(join(directory, "usage-ledger.json")).exists()).toBe(true);
      const status = runGatewayCommand("", gateway);
      expect(status.ok).toBe(true);
      expect(status.text.split("\n")[1]).toBe("environment  available  -  40%  0  1  3  2");
      expect(status.view.meta?.source).toBe("gateway");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("clear removes a permanent exclusion so the account returns to selection", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-engine-gateway-"));
    try {
      const env = { DANACO_AUTH_ACCOUNTS_DIR: directory };
      const auth = { kind: "apiKey" as const, apiKey: "sk-test", url: "https://api.example.test" };
      const gateway = await createEngineGateway({ env, keys: readSectorKeys(env), auth, group: "default", fetch: async () => new Response("{}") });
      gateway.pool.reject("environment", 401, {}, "danaco-haiku-4-5");
      expect(runGatewayCommand("status", gateway).text).toContain("needs new login");
      expect(runGatewayCommand("clear environment", gateway).text).toBe("Removed 1 exclusion(s) of account environment.");
      expect(gateway.pool.excluded("environment")).toBe(false);
      expect(runGatewayCommand("clear", gateway).ok).toBe(false);
      gateway.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("request limits held for the whole response", () => {
  test("the concurrency slot is released only after the response body is read", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-engine-gateway-"));
    try {
      const env = { DANACO_AUTH_ACCOUNTS_DIR: directory };
      const auth = { kind: "apiKey" as const, apiKey: "sk-test", url: "https://api.example.test" };
      const gateway = await createEngineGateway({
        env,
        keys: readSectorKeys(env),
        auth,
        group: "default",
        fetch: async () => new Response("data: {}\n\n", { headers: { "content-type": "text/event-stream" } }),
      });
      const response = await gateway.fetch("https://api.example.test/v1/messages", { method: "POST", body: BODY });
      expect(gateway.clientLimits.state().inflight).toBe(1);
      await response.text();
      expect(gateway.clientLimits.state().inflight).toBe(0);
      gateway.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
