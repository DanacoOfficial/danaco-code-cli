// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy trybu zdalnego bramy: wybór trybu na podstawie DANACO_API_GATEWAY_URL i uwierzytelnienia
// użytkownika, uwierzytelnianie żądań wyłącznie poświadczeniem użytkownika oraz brak komponentów
// lokalnych (puli kont, rotacji, licznika zużycia) w trybie zdalnym.

import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StaticTokenProvider } from "../../src/auth/token-provider.ts";
import type { ResolvedAuth } from "../../src/auth/sources.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { asEngineGateway, createGateway, gatewayMode, isRemoteGateway } from "../../src/gateway/index.ts";

const URL_KEY = "DANACO_API_GATEWAY_URL";
const REMOTE = "https://gateway.example.test";

function tokenAuth(): ResolvedAuth {
  return { kind: "token", provider: new StaticTokenProvider("user-token", "env"), url: REMOTE };
}

describe("remote gateway mode", () => {
  test("the mode is remote only with both the gateway address and the user authentication", () => {
    expect(gatewayMode({ [URL_KEY]: REMOTE }, tokenAuth())).toBe("remote");
    expect(gatewayMode({}, tokenAuth())).toBe("local");
    expect(gatewayMode({ [URL_KEY]: REMOTE }, null)).toBe("local");
    expect(gatewayMode({ [URL_KEY]: "  " }, tokenAuth())).toBe("local");
  });

  test("requests use only the user authentication, reach the remote address and create no local state", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-remote-gateway-"));
    try {
      const env = { [URL_KEY]: REMOTE, DANACO_AUTH_ACCOUNTS_DIR: directory };
      const seen: { url: string; authorization: string }[] = [];
      const gateway = await createGateway({
        env,
        keys: readSectorKeys(env),
        auth: tokenAuth(),
        group: "default",
        fetch: async (url, init) => {
          seen.push({ url, authorization: new Headers(init.headers).get("authorization") ?? "" });
          return new Response("{}", { status: 200 });
        },
      });
      expect(isRemoteGateway(gateway)).toBe(true);
      if (!isRemoteGateway(gateway)) return;
      expect(gateway.url).toBe(REMOTE);
      expect(gateway.registry.activeFor("default")).toBe("environment");
      expect(gateway.registry.usableNames()).toEqual(["environment"]);
      expect(gateway.limits.usingOverage("environment")).toBe(false);

      const response = await gateway.fetch(REMOTE + "/v1/messages", { method: "POST", body: "{}", headers: { authorization: "Bearer user-token" } });
      await response.text();
      expect(seen).toEqual([{ url: REMOTE + "/v1/messages", authorization: "Bearer user-token" }]);
      gateway.close();
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("the session view keeps the registry and rejects every local component with a stable error code", async () => {
    const env = { [URL_KEY]: REMOTE };
    const handle = await createGateway({ env, keys: readSectorKeys(env), auth: tokenAuth(), group: "default" });
    const view = asEngineGateway(handle, env);
    expect(view.registry.activeFor("default")).toBe("environment");
    for (const read of [() => view.pool, () => view.limits, () => view.clientLimits, () => view.ledger, () => view.requestLog, () => view.limitsLog, () => view.usageWindow("environment")]) {
      expect(read).toThrow("DANACO_API_GATEWAY_URL");
    }
    view.close();
  });

  test("without the gateway address the built-in local gateway with the account pool stays in force", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-local-gateway-"));
    try {
      const env = { DANACO_AUTH_ACCOUNTS_DIR: directory };
      const gateway = await createGateway({ env, keys: readSectorKeys(env), auth: tokenAuth(), group: "default" });
      expect(isRemoteGateway(gateway)).toBe(false);
      expect(asEngineGateway(gateway, env)).toBe(gateway as ReturnType<typeof asEngineGateway>);
      if (!isRemoteGateway(gateway)) {
        expect(gateway.pool.snapshot().inflight).toEqual({});
        gateway.close();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
