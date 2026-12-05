// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/oauth-connector.test.ts
// Responsibility:   Testy uwierzytelniania OAuth connectorów MCP: parsowanie wyzwania, wykrywanie serwera autoryzacji, nagłówek autoryzacji, odświeżanie wygasłego tokenu, odzyskiwanie po 401, logowanie interaktywne oraz wpięcie w connectPrograms.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";
import { connectPrograms } from "@danaco-code-cli/engine/programs/connectors.ts";
import { memoryTokenStore } from "@danaco-code-cli/engine/programs/oauth.ts";
import type { CallbackPort, OAuthClientConfig } from "@danaco-code-cli/engine/programs/oauth.ts";
import { createConnectorAuth, discoverOAuthServer, parseChallenge, withConnectorAuth } from "@danaco-code-cli/engine/programs/oauth-connector.ts";
import type { ConnectorOAuthOptions } from "@danaco-code-cli/engine/programs/oauth-connector.ts";
import type { HttpResponsePort, NetworkPort } from "@danaco-code-cli/engine/programs/transport-types.ts";

const RESOURCE = "https://mcp.example/api/mcp";
const ISSUER = "https://id.example";

let nowMs = 1_000_000;
const clock: Clock = { now: () => nowMs, monotonicNow: () => nowMs, setTimeout: () => () => undefined };

function reply(status: number, body: string, headers: Record<string, string> = {}): HttpResponsePort {
  return { status, header: (name) => headers[name.toLowerCase()], text: async () => body, stream: () => undefined };
}

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function network(handler: (seen: Seen) => HttpResponsePort, seen: Seen[] = []): NetworkPort {
  return {
    fetch: async (url, init) => {
      const entry: Seen = { url, method: init.method, headers: init.headers, ...(init.body !== undefined ? { body: init.body } : {}) };
      seen.push(entry);
      return handler(entry);
    },
    connectWebSocket: async (url, _protocols, headers) => {
      seen.push({ url, method: "WS", headers });
      return err({ code: "network", message: "socket not available in test" });
    },
  };
}

const metadata = (url: string): HttpResponsePort | undefined => {
  if (url === "https://mcp.example/.well-known/oauth-protected-resource/api/mcp")
    return reply(200, JSON.stringify({ resource: RESOURCE, authorization_servers: [ISSUER], scopes_supported: ["mcp"] }));
  if (url === `${ISSUER}/.well-known/oauth-authorization-server`)
    return reply(200, JSON.stringify({ authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token` }));
  return undefined;
};

const config: OAuthClientConfig = { callbackPort: 0, clientMetadataUrl: "https://client.example/meta.json", clientSecret: "s3cret", tokenStorePath: "/unused" };

describe("parseChallenge", () => {
  test("reads resource_metadata and scope parameters", () => {
    expect(parseChallenge('Bearer realm="x", resource_metadata="https://r.example/prm", scope="a b"')).toEqual({ resourceMetadata: "https://r.example/prm", scope: "a b" });
  });
  test("returns an empty description without a header or parameters", () => {
    expect(parseChallenge(undefined)).toEqual({});
    expect(parseChallenge("Bearer")).toEqual({});
  });
});

describe("discoverOAuthServer", () => {
  test("follows protected resource metadata to the authorization server", async () => {
    const found = await discoverOAuthServer(network((s) => metadata(s.url) ?? reply(404, "")), RESOURCE);
    expect(found).toEqual(ok({ authorizationEndpoint: `${ISSUER}/authorize`, tokenEndpoint: `${ISSUER}/token`, scopes: ["mcp"], resource: RESOURCE }));
  });

  test("uses the challenge metadata address and scope", async () => {
    const seen: Seen[] = [];
    const net = network((s) => (s.url === "https://prm.example/doc" ? reply(200, JSON.stringify({ authorization_servers: [ISSUER] })) : (metadata(s.url) ?? reply(404, ""))), seen);
    const found = await discoverOAuthServer(net, RESOURCE, { resourceMetadata: "https://prm.example/doc", scope: "x y" });
    expect(found.ok && found.value.scopes).toEqual(["x", "y"]);
    expect(seen[0]?.url).toBe("https://prm.example/doc");
  });

  test("falls back to the resource origin and the OpenID configuration", async () => {
    const net = network((s) => (s.url === "https://mcp.example/.well-known/openid-configuration" ? reply(200, JSON.stringify({ authorization_endpoint: "https://mcp.example/a", token_endpoint: "https://mcp.example/t" })) : reply(404, "")));
    const found = await discoverOAuthServer(net, RESOURCE);
    expect(found.ok && found.value.tokenEndpoint).toBe("https://mcp.example/t");
  });

  test("reports a protocol error when no metadata exists and a config error for a bad URL", async () => {
    const none = await discoverOAuthServer(network(() => reply(404, "")), RESOURCE);
    expect(!none.ok && none.error.code).toBe("protocol");
    const bad = await discoverOAuthServer(network(() => reply(404, "")), "not a url");
    expect(!bad.ok && bad.error.code).toBe("config");
  });

  test("survives network failures and malformed bodies", async () => {
    const failing: NetworkPort = { fetch: async () => Promise.reject(new Error("down")), connectWebSocket: async () => err({ code: "network", message: "x" }) };
    expect((await discoverOAuthServer(failing, RESOURCE)).ok).toBe(false);
    const garbled = await discoverOAuthServer(network(() => reply(200, "{not json")), RESOURCE);
    expect(garbled.ok).toBe(false);
  });
});

function options(store = memoryTokenStore(), extra: Partial<ConnectorOAuthOptions> = {}): ConnectorOAuthOptions {
  return { store, config, ...extra };
}

describe("connector authorization header", () => {
  test("is undefined without a stored token and Bearer with a valid one", async () => {
    const store = memoryTokenStore();
    const auth = createConnectorAuth("srv", RESOURCE, { network: network(() => reply(404, "")), clock, options: options(store) });
    expect(await auth.authorizationHeader()).toBeUndefined();
    store.set("srv", { accessToken: "tok", expiresAt: nowMs + 3_600_000 });
    expect(await auth.authorizationHeader()).toBe("Bearer tok");
  });

  test("refreshes an expired token once for concurrent callers and persists the result", async () => {
    const store = memoryTokenStore({ srv: { accessToken: "old", refreshToken: "r1", expiresAt: nowMs - 1 } });
    const seen: Seen[] = [];
    const net = network((s) => metadata(s.url) ?? (s.url === `${ISSUER}/token` ? reply(200, JSON.stringify({ access_token: "new", expires_in: 3600 })) : reply(404, "")), seen);
    const auth = createConnectorAuth("srv", RESOURCE, { network: net, clock, options: options(store) });
    const [a, b] = await Promise.all([auth.authorizationHeader(), auth.authorizationHeader()]);
    expect([a, b]).toEqual(["Bearer new", "Bearer new"]);
    expect(seen.filter((s) => s.url === `${ISSUER}/token`)).toHaveLength(1);
    const form = new URLSearchParams(seen.find((s) => s.url === `${ISSUER}/token`)?.body);
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("client_id")).toBe("https://client.example/meta.json");
    expect(form.get("client_secret")).toBe("s3cret");
    expect(store.get("srv")?.refreshToken).toBe("r1");
  });

  test("returns no header when the refresh fails or no client identifier is configured", async () => {
    const expired = { srv: { accessToken: "old", refreshToken: "r1", expiresAt: nowMs - 1 } };
    const rejecting = network((s) => metadata(s.url) ?? reply(401, ""));
    const failed = createConnectorAuth("srv", RESOURCE, { network: rejecting, clock, options: options(memoryTokenStore(expired)) });
    expect(await failed.authorizationHeader()).toBeUndefined();
    const noClient = createConnectorAuth("srv", RESOURCE, { network: rejecting, clock, options: { store: memoryTokenStore(expired) } });
    expect(await noClient.authorizationHeader()).toBeUndefined();
  });

  test("an explicit server entry skips discovery", async () => {
    const seen: Seen[] = [];
    const store = memoryTokenStore({ srv: { accessToken: "old", refreshToken: "r1", expiresAt: nowMs - 1 } });
    const net = network((s) => (s.url === "https://auth.example/t" ? reply(200, JSON.stringify({ access_token: "n2" })) : reply(404, "")), seen);
    const auth = createConnectorAuth("srv", RESOURCE, {
      network: net,
      clock,
      options: options(store, { servers: { srv: { authorizationEndpoint: "https://auth.example/a", tokenEndpoint: "https://auth.example/t", clientId: "cid", scopes: ["s"] } } }),
    });
    expect(await auth.authorizationHeader()).toBe("Bearer n2");
    expect(seen.map((s) => s.url)).toEqual(["https://auth.example/t"]);
  });
});

describe("withConnectorAuth", () => {
  test("adds the header, retries once after 401 with a refreshed token and passes through an explicit header", async () => {
    const store = memoryTokenStore({ srv: { accessToken: "stale", refreshToken: "r1", expiresAt: nowMs + 3_600_000 } });
    const seen: Seen[] = [];
    const net = network((s) => {
      const meta = metadata(s.url);
      if (meta !== undefined) return meta;
      if (s.url === `${ISSUER}/token`) return reply(200, JSON.stringify({ access_token: "fresh", expires_in: 3600 }));
      return s.headers["Authorization"] === "Bearer fresh" ? reply(200, "ok") : reply(401, "", { "www-authenticate": 'Bearer scope="mcp"' });
    }, seen);
    const auth = createConnectorAuth("srv", RESOURCE, { network: net, clock, options: options(store) });
    const wrapped = withConnectorAuth(net, auth);
    const response = await wrapped.fetch(RESOURCE, { method: "POST", headers: {}, body: "{}" });
    expect(response.status).toBe(200);
    const calls = seen.filter((s) => s.url === RESOURCE);
    expect(calls.map((s) => s.headers["Authorization"])).toEqual(["Bearer stale", "Bearer fresh"]);
    seen.length = 0;
    await wrapped.fetch(RESOURCE, { method: "GET", headers: { authorization: "Static x" } });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers["Authorization"]).toBeUndefined();
  });

  test("returns the 401 when recovery is impossible and forwards the header to sockets", async () => {
    const seen: Seen[] = [];
    const net = network(() => reply(401, ""), seen);
    const store = memoryTokenStore({ srv: { accessToken: "t", expiresAt: nowMs + 3_600_000 } });
    const wrapped = withConnectorAuth(net, createConnectorAuth("srv", RESOURCE, { network: net, clock, options: options(store) }));
    expect((await wrapped.fetch(RESOURCE, { method: "GET", headers: {} })).status).toBe(401);
    await wrapped.connectWebSocket("wss://mcp.example/ws", [], {});
    expect(seen.at(-1)?.headers["Authorization"]).toBe("Bearer t");
    await wrapped.connectWebSocket("wss://mcp.example/ws", [], { Authorization: "Static" });
    expect(seen.at(-1)?.headers["Authorization"]).toBe("Static");
  });
});

describe("interactive login", () => {
  const callback: CallbackPort = {
    listen: async () =>
      ok({
        redirectUri: "http://127.0.0.1:1/callback",
        waitForCode: async () => ok("code-1"),
        close: () => undefined,
      }),
  };

  test("logs in through the callback port and stores the token; recover logs in when refresh is impossible", async () => {
    const store = memoryTokenStore();
    const opened: string[] = [];
    const net = network((s) => metadata(s.url) ?? (s.url === `${ISSUER}/token` ? reply(200, JSON.stringify({ access_token: "login-token", refresh_token: "rr" })) : reply(404, "")));
    const auth = createConnectorAuth("srv", RESOURCE, {
      network: net,
      clock,
      options: options(store, { interactive: { callback, random: (n) => new Uint8Array(n).fill(7), openUrl: (u) => opened.push(u) } }),
    });
    expect(await auth.recover(undefined)).toBe(true);
    expect(store.get("srv")?.accessToken).toBe("login-token");
    const url = new URL(opened[0] ?? "");
    expect(url.searchParams.get("resource")).toBe(RESOURCE);
    expect(url.searchParams.get("client_id")).toBe("https://client.example/meta.json");
    expect(auth.status()).toMatchObject({ authenticated: true, token: { accessToken: "[redacted]" } });
    expect(auth.logout().ok).toBe(true);
    expect(auth.status()).toEqual({ server: "srv", authenticated: false });
  });

  test("login without an interactive port reports a config error", async () => {
    const auth = createConnectorAuth("srv", RESOURCE, { network: network(() => reply(404, "")), clock, options: options() });
    const result = await auth.login();
    expect(!result.ok && result.error.code).toBe("config");
    expect(await auth.recover(undefined)).toBe(false);
  });
});

describe("connectPrograms with OAuth", () => {
  test("attaches the stored token, refreshes after 401 and exposes login, logout and status", async () => {
    const store = memoryTokenStore({ web: { accessToken: "stale", refreshToken: "r1", expiresAt: nowMs + 3_600_000 } });
    const rpc = (method: string): unknown =>
      method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "s", version: "1" } }
        : { tools: [{ name: "ping", description: "d", inputSchema: { type: "object", properties: {} } }] };
    const net = network((s) => {
      const meta = metadata(s.url);
      if (meta !== undefined) return meta;
      if (s.url === `${ISSUER}/token`) return reply(200, JSON.stringify({ access_token: "fresh", expires_in: 3600 }));
      if (s.headers["Authorization"] !== "Bearer fresh") return reply(401, "");
      const message = JSON.parse(s.body ?? "{}") as { id?: number; method: string };
      if (message.id === undefined) return reply(202, "");
      return reply(200, JSON.stringify({ jsonrpc: "2.0", id: message.id, result: rpc(message.method) }), { "content-type": "application/json" });
    });
    const registry = new ToolRegistry();
    const connected = await connectPrograms(registry, {}, { network: net, clock, pluginServers: { web: { type: "http", url: RESOURCE } }, oauth: options(store) });
    expect(connected.failures).toEqual({});
    expect(connected.tools).toEqual(["mcp__web__ping"]);
    expect(connected.oauthStatus?.()).toMatchObject([{ server: "web", authenticated: true }]);
    expect((await connected.login?.("missing"))?.ok).toBe(false);
    expect(connected.logout?.("missing")?.ok).toBe(false);
    expect(connected.logout?.("web")?.ok).toBe(true);
    expect(store.get("web")).toBeUndefined();
    connected.close();
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
