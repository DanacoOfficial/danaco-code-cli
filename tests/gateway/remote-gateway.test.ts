// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy trybu zdalnego bramy: wybór trybu na podstawie DANACO_API_GATEWAY_URL i poświadczenia
// użytkownika Danaco, wysyłka wyłącznie nagłówka Authorization typu Bearer bez poświadczeń dostawcy,
// brak poświadczenia użytkownika w rejestrze kont, brak komponentów lokalnych w trybie zdalnym oraz
// niezmienne zachowanie trybu lokalnego.

import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StaticTokenProvider } from "../../src/auth/token-provider.ts";
import type { ResolvedAuth } from "../../src/auth/sources.ts";
import { resolveAuth } from "../../src/auth/sources.ts";
import { resolveUserCredential, userCredentialFrom } from "../../src/auth/user-credential.ts";
import { createClient } from "../../src/sdk/client.ts";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { asEngineGateway, createGateway, gatewayMode, isRemoteGateway } from "../../src/gateway/index.ts";
import { USER_SESSION_NAME } from "../../src/gateway/user-session.ts";

const URL_KEY = "DANACO_API_GATEWAY_URL";
const REMOTE = "https://gateway.example.test";
const USER_TOKEN = "danaco-user-token";

const MESSAGE = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "danaco-haiku-4-5",
  content: [{ type: "text", text: "ok" }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
};

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** Funkcja sieciowa zapisująca adres, nagłówki i treść każdego żądania oraz zwracająca poprawną wiadomość. */
function recordingFetch(seen: Seen[]): (url: string, init: RequestInit) => Promise<Response> {
  return async (url, init) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => {
      headers[name] = value;
    });
    seen.push({ url, headers, body: typeof init.body === "string" ? init.body : "" });
    return new Response(JSON.stringify(MESSAGE), { status: 200, headers: { "content-type": "application/json" } });
  };
}

function providerTokenAuth(): ResolvedAuth {
  return { kind: "token", provider: new StaticTokenProvider("provider-token", "env"), url: REMOTE };
}

describe("remote gateway mode", () => {
  test("the mode is remote only with both the gateway address and the Danaco user credential", () => {
    const credential = userCredentialFrom(new StaticTokenProvider(USER_TOKEN, "user-token"), "user-token");
    expect(gatewayMode({ [URL_KEY]: REMOTE }, credential)).toBe("remote");
    expect(gatewayMode({}, credential)).toBe("local");
    expect(gatewayMode({ [URL_KEY]: REMOTE }, null)).toBe("local");
    expect(gatewayMode({ [URL_KEY]: "  " }, credential)).toBe("local");
  });

  test("the user credential is a separate type resolved from DANACO_USER_TOKEN and never from provider credentials", () => {
    const keys = readSectorKeys({ DANACO_USER_TOKEN: ` ${USER_TOKEN} `, DANACO_AUTH_API_KEY: "provider-key", DANACO_AUTH_TOKEN: "provider-token" });
    const credential = resolveUserCredential(keys);
    expect(credential?.kind).toBe("danaco-user");
    expect(credential?.source).toBe("user-token");
    expect(credential?.usesTokenCache).toBe(false);
    expect(resolveUserCredential(readSectorKeys({ DANACO_AUTH_API_KEY: "provider-key", DANACO_AUTH_TOKEN: "provider-token" }))).toBeNull();
    expect(resolveUserCredential(readSectorKeys({ DANACO_USER_TOKEN: "   " }))).toBeNull();
  });

  test("the credentials store is a user credential source when the OAuth client id is known", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-user-store-"));
    try {
      const keys = readSectorKeys({ DANACO_OAUTH_CLIENT_ID: "client", DANACO_AUTH_CREDENTIALS_PATH: join(directory, "credentials.json"), [URL_KEY]: REMOTE });
      const credential = resolveUserCredential(keys, { home: () => directory });
      expect(credential?.source).toBe("credentials-store");
      expect(credential?.usesTokenCache).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("a request to the gateway carries only the Danaco user bearer token and no provider credential", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-remote-gateway-"));
    try {
      const env = {
        [URL_KEY]: REMOTE,
        DANACO_AUTH_ACCOUNTS_DIR: directory,
        DANACO_USER_TOKEN: USER_TOKEN,
        DANACO_AUTH_API_KEY: "provider-key",
        DANACO_AUTH_TOKEN: "provider-token",
        DANACO_SDK_API_BETAS: "extra-beta-2026",
      };
      const keys = readSectorKeys(env);
      const seen: Seen[] = [];
      const gateway = await createGateway({ env, keys, auth: resolveAuth(keys), group: "default", fetch: recordingFetch(seen) });
      expect(isRemoteGateway(gateway)).toBe(true);
      if (!isRemoteGateway(gateway)) return;
      expect(gateway.url).toBe(REMOTE);
      expect(gateway.credential.source).toBe("user-token");
      const client = await createClient({
        keys,
        auth: { kind: "accounts", source: gateway.registry.authSourceFor("default"), url: gateway.url },
        fetch: gateway.fetch,
      });
      await client.messages.create({ model: "danaco-haiku-4-5", max_tokens: 16, messages: [{ role: "user", content: "hi" }] });
      expect(seen).toHaveLength(1);
      const request = seen[0] as Seen;
      expect(request.url).toBe(REMOTE + "/v1/messages");
      expect(request.headers["authorization"]).toBe(`Bearer ${USER_TOKEN}`);
      expect(request.headers["x-api-key"]).toBeUndefined();
      expect(request.headers["anthropic-beta"] ?? "").not.toContain("oauth");
      expect(JSON.stringify(request.headers)).not.toContain("provider-key");
      expect(JSON.stringify(request.headers)).not.toContain("provider-token");
      expect(request.body).not.toContain("You are a Claude agent");
      expect(JSON.parse(request.body).model).toBe("danaco-haiku-4-5");
      gateway.close();
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("the user credential does not enter the account registry and the registry holds no account", async () => {
    const env = { [URL_KEY]: REMOTE, DANACO_USER_TOKEN: USER_TOKEN };
    const keys = readSectorKeys(env);
    const handle = await createGateway({ env, keys, auth: null, group: "default" });
    expect(isRemoteGateway(handle)).toBe(true);
    if (!isRemoteGateway(handle)) return;
    expect(handle.registry.list()).toEqual([]);
    expect(handle.registry.usableNames()).toEqual([]);
    expect(handle.registry.credential(USER_SESSION_NAME)).toBeUndefined();
    expect(handle.registry.isTransient(USER_SESSION_NAME)).toBe(false);
    expect(handle.registry.activeFor("default")).toBe(USER_SESSION_NAME);
    expect(handle.limits.usingOverage(USER_SESSION_NAME)).toBe(false);
    const path = await handle.registry.authSourceFor("default").path();
    expect(path).toEqual({ kind: "danacoUser", token: USER_TOKEN });
    handle.close();
  });

  test("provider credentials alone do not select the remote mode even with the gateway address", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-remote-provider-"));
    try {
      const env = { [URL_KEY]: REMOTE, DANACO_AUTH_ACCOUNTS_DIR: directory, DANACO_AUTH_TOKEN: "provider-token" };
      const keys = readSectorKeys(env);
      const gateway = await createGateway({ env, keys, auth: resolveAuth(keys), group: "default" });
      expect(isRemoteGateway(gateway)).toBe(false);
      if (!isRemoteGateway(gateway)) gateway.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("the session view keeps the registry and rejects every local component with a stable error code", async () => {
    const env = { [URL_KEY]: REMOTE, DANACO_USER_TOKEN: USER_TOKEN };
    const handle = await createGateway({ env, keys: readSectorKeys(env), auth: null, group: "default" });
    const view = asEngineGateway(handle, env);
    expect(view.registry.activeFor("default")).toBe(USER_SESSION_NAME);
    for (const read of [() => view.pool, () => view.limits, () => view.clientLimits, () => view.ledger, () => view.requestLog, () => view.limitsLog, () => view.usageWindow("environment")]) {
      expect(read).toThrow("DANACO_API_GATEWAY_URL");
    }
    view.close();
  });
});

describe("local gateway mode keeps its behaviour", () => {
  test("without the gateway address the built-in local gateway with the account pool stays in force", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-local-gateway-"));
    try {
      const env = { DANACO_AUTH_ACCOUNTS_DIR: directory };
      const gateway = await createGateway({ env, keys: readSectorKeys(env), auth: providerTokenAuth(), group: "default" });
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

  test("the user token without the gateway address does not leave the local mode", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-local-user-token-"));
    try {
      const env = { DANACO_AUTH_ACCOUNTS_DIR: directory, DANACO_USER_TOKEN: USER_TOKEN };
      const gateway = await createGateway({ env, keys: readSectorKeys(env), auth: null, group: "default" });
      expect(isRemoteGateway(gateway)).toBe(false);
      if (!isRemoteGateway(gateway)) gateway.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("in the local mode the provider credential of the account registry is sent exactly as before", async () => {
    const directory = await mkdtemp(join(tmpdir(), "danaco-local-wire-"));
    try {
      const env = { DANACO_AUTH_ACCOUNTS_DIR: directory, DANACO_AUTH_API_KEY: "provider-key", DANACO_AUTH_API_URL: "https://api.example.test" };
      const keys = readSectorKeys(env);
      const auth = resolveAuth(keys);
      const seen: Seen[] = [];
      const gateway = await createGateway({ env, keys, auth, group: "default", fetch: recordingFetch(seen) });
      expect(isRemoteGateway(gateway)).toBe(false);
      if (isRemoteGateway(gateway)) return;
      const client = await createClient({
        keys,
        auth: { kind: "accounts", source: gateway.registry.authSourceFor("default"), url: "https://api.example.test" },
        fetch: gateway.fetch,
      });
      await client.messages.create({ model: "danaco-haiku-4-5", max_tokens: 16, messages: [{ role: "user", content: "hi" }] });
      const request = seen[0] as Seen;
      expect(request.url).toBe("https://api.example.test/v1/messages");
      expect(request.headers["x-api-key"]).toBe("provider-key");
      expect(request.headers["authorization"]).toBeUndefined();
      expect(JSON.parse(request.body).model).toBe("danaco-haiku-4-5");
      gateway.close();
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
