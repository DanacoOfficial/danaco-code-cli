// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/oauth.test.ts
// Responsibility:   Testy logowania OAuth do serwerów MCP: PKCE, adres autoryzacji, wymiana i odświeżanie tokenu, przepływ przez port zwrotny, magazyn tokenów 0600, redakcja sekretów i odczyt konfiguracji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import type { HttpResponsePort, NetworkPort } from "@danaco-code-cli/engine/programs/transport-types.ts";
import {
  authorize,
  buildAuthorizationUrl,
  createPkce,
  createState,
  exchangeCode,
  fileTokenStore,
  loadValidToken,
  memoryTokenStore,
  openTokenStore,
  parseTokenResponse,
  readOAuthConfig,
  redactSecret,
  redactServer,
  redactToken,
  refreshStoredToken,
  tokenExpired,
} from "@danaco-code-cli/engine/programs/oauth.ts";
import type { AuthorizeDeps, CallbackPort, OAuthServer, TokenStore } from "@danaco-code-cli/engine/programs/oauth.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-oauth-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function seq(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index++) bytes[index] = index % 256;
  return bytes;
}

function base64url(input: Buffer): string {
  return input.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function response(status: number, body: string): HttpResponsePort {
  return { status, header: () => undefined, text: async () => body, stream: () => undefined };
}

function network(handler: (url: string, init: { body?: string }) => HttpResponsePort): NetworkPort {
  return {
    fetch: async (url, init) => handler(url, init),
    connectWebSocket: async () => err({ code: "network", message: "not used" }),
  };
}

const clock: Clock = { now: () => 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };

const server: OAuthServer = {
  authorizationEndpoint: "https://id.example/authorize",
  tokenEndpoint: "https://id.example/token",
  clientId: "client-1",
  scopes: ["read", "write"],
};

function deps(partial: Partial<AuthorizeDeps>): AuthorizeDeps {
  return {
    network: network(() => response(200, JSON.stringify({ access_token: "AT", refresh_token: "RT", expires_in: 60 }))),
    clock,
    store: memoryTokenStore(),
    callback: callbackPort("CODE"),
    random: seq,
    ...partial,
  };
}

function callbackPort(code: string, options: { capture?: (state: string) => void; closed?: () => void } = {}): CallbackPort {
  return {
    listen: async () =>
      ok({
        redirectUri: "http://127.0.0.1:7777/callback",
        waitForCode: async (state: string) => {
          options.capture?.(state);
          return ok(code);
        },
        close: () => options.closed?.(),
      }),
  };
}

describe("PKCE and authorization URL", () => {
  test("createPkce derives an S256 challenge from the verifier and is deterministic", () => {
    const first = createPkce(seq);
    const second = createPkce(seq);
    expect(first).toEqual(second);
    expect(first.method).toBe("S256");
    expect(first.challenge).toBe(base64url(createHash("sha256").update(first.verifier).digest()));
    expect(first.challenge).not.toBe(first.verifier);
  });

  test("createState yields a non-empty opaque value", () => {
    expect(createState(seq).length).toBeGreaterThan(0);
  });

  test("the authorization URL carries PKCE, scope and resource parameters", () => {
    const withResource: OAuthServer = { ...server, resource: "https://api.example" };
    const url = new URL(buildAuthorizationUrl(withResource, "http://127.0.0.1/cb", createPkce(seq), "ST8"));
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1/cb");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toBe("read write");
    expect(url.searchParams.get("state")).toBe("ST8");
    expect(url.searchParams.get("resource")).toBe("https://api.example");
  });
});

describe("parseTokenResponse", () => {
  test("a full response is mapped and expires_in becomes an absolute time", () => {
    const parsed = parseTokenResponse(JSON.stringify({ access_token: "AT", token_type: "Bearer", refresh_token: "RT", scope: "read", expires_in: 30 }), 1000);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toEqual({ accessToken: "AT", tokenType: "Bearer", refreshToken: "RT", scope: "read", expiresAt: 1000 + 30000 });
  });

  test("invalid JSON, a non-object and a missing access_token are protocol errors", () => {
    expect(parseTokenResponse("{", 0).ok).toBe(false);
    expect(parseTokenResponse("[]", 0).ok).toBe(false);
    expect(parseTokenResponse(JSON.stringify({ token_type: "Bearer" }), 0).ok).toBe(false);
  });
});

describe("token requests", () => {
  test("exchangeCode posts an authorization_code grant with the verifier", async () => {
    let body = "";
    const net = network((_url, init) => {
      body = init.body ?? "";
      return response(200, JSON.stringify({ access_token: "AT" }));
    });
    const result = await exchangeCode(deps({ network: net }), server, { code: "C", redirectUri: "http://cb", verifier: "V" });
    expect(result.ok).toBe(true);
    const form = new URLSearchParams(body);
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("C");
    expect(form.get("code_verifier")).toBe("V");
  });

  test("a client secret is included in the token request when configured", async () => {
    let body = "";
    const net = network((_url, init) => {
      body = init.body ?? "";
      return response(200, JSON.stringify({ access_token: "AT" }));
    });
    await exchangeCode(deps({ network: net }), { ...server, clientSecret: "s3cr3t" }, { code: "C", redirectUri: "http://cb", verifier: "V" });
    expect(new URLSearchParams(body).get("client_secret")).toBe("s3cr3t");
  });

  test("status 401 maps to unauthorized, 500 to network and a throw to network", async () => {
    const unauth = await exchangeCode(deps({ network: network(() => response(401, "")) }), server, { code: "C", redirectUri: "r", verifier: "V" });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.error.code).toBe("unauthorized");
    const bad = await exchangeCode(deps({ network: network(() => response(500, "")) }), server, { code: "C", redirectUri: "r", verifier: "V" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("network");
    const thrown = await exchangeCode(
      deps({ network: { fetch: async () => { throw new Error("down"); }, connectWebSocket: async () => err({ code: "network", message: "x" }) } }),
      server,
      { code: "C", redirectUri: "r", verifier: "V" },
    );
    expect(thrown.ok).toBe(false);
    if (!thrown.ok) expect(thrown.error.code).toBe("network");
  });

  test("a failure while reading the token response body is returned as a network error", async () => {
    const unreadable: HttpResponsePort = { status: 200, header: () => undefined, text: () => Promise.reject(new Error("connection reset")), stream: () => undefined };
    const result = await exchangeCode(deps({ network: network(() => unreadable) }), server, { code: "C", redirectUri: "r", verifier: "V" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("network");
      expect(result.error.message).toContain("connection reset");
    }
  });
});

describe("refreshStoredToken", () => {
  test("a missing refresh token is a configuration error", async () => {
    const result = await refreshStoredToken(deps({ store: memoryTokenStore({ srv: { accessToken: "AT" } }) }), "srv", server);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("config");
  });

  test("a refresh keeps the old refresh token when the response omits one and stores the result", async () => {
    const store = memoryTokenStore({ srv: { accessToken: "OLD", refreshToken: "RT" } });
    const net = network(() => response(200, JSON.stringify({ access_token: "NEW" })));
    const result = await refreshStoredToken(deps({ store, network: net }), "srv", server);
    expect(result.ok).toBe(true);
    expect(store.get("srv")).toEqual({ accessToken: "NEW", refreshToken: "RT" });
  });
});

describe("authorize", () => {
  test("the full flow stores the token, passes the state and closes the session", async () => {
    let seenState = "";
    let closed = false;
    const store = memoryTokenStore();
    const result = await authorize(
      deps({ store, callback: callbackPort("CODE", { capture: (state) => { seenState = state; }, closed: () => { closed = true; } }) }),
      { serverName: "srv", server, callbackPort: 0 },
    );
    expect(result.ok).toBe(true);
    expect(store.get("srv")?.accessToken).toBe("AT");
    expect(seenState).toBe(createState(seq));
    expect(closed).toBe(true);
  });

  test("a callback listen failure is returned", async () => {
    const callback: CallbackPort = { listen: async () => err({ code: "network", message: "port busy" }) };
    const result = await authorize(deps({ callback }), { serverName: "srv", server, callbackPort: 0 });
    expect(result.ok).toBe(false);
  });

  test("a store failure after exchange surfaces as a store error and still closes the session", async () => {
    let closed = false;
    const failing: TokenStore = { get: () => undefined, set: () => err("disk full"), remove: () => ok(undefined) };
    const result = await authorize(
      deps({ store: failing, callback: callbackPort("CODE", { closed: () => { closed = true; } }) }),
      { serverName: "srv", server, callbackPort: 0 },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("store");
    expect(closed).toBe(true);
  });

  test("a failed waitForCode stops the flow before any token request", async () => {
    const callback: CallbackPort = {
      listen: async () => ok({ redirectUri: "http://cb", waitForCode: async () => err({ code: "state_mismatch", message: "bad state" }), close: () => undefined }),
    };
    const result = await authorize(deps({ callback }), { serverName: "srv", server, callbackPort: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("state_mismatch");
  });
});

describe("token validity and redaction", () => {
  test("tokenExpired and loadValidToken honour the expiry and skew", () => {
    const store = memoryTokenStore({ a: { accessToken: "AT", expiresAt: 2000 }, b: { accessToken: "AT" } });
    expect(tokenExpired({ accessToken: "AT", expiresAt: 2000 }, 2500)).toBe(true);
    expect(tokenExpired({ accessToken: "AT", expiresAt: 2000 }, 1500)).toBe(false);
    expect(tokenExpired({ accessToken: "AT", expiresAt: 2000 }, 1500, 600)).toBe(true);
    expect(loadValidToken(store, "a", 1500)?.accessToken).toBe("AT");
    expect(loadValidToken(store, "a", 2500)).toBeUndefined();
    expect(loadValidToken(store, "b", 9999)?.accessToken).toBe("AT");
    expect(loadValidToken(store, "missing", 0)).toBeUndefined();
  });

  test("secrets are masked while non-secret fields pass through", () => {
    expect(redactSecret("value")).toBe("[redacted]");
    expect(redactSecret("")).toBe("");
    expect(redactSecret(undefined)).toBe("");
    const token = redactToken({ accessToken: "AT", refreshToken: "RT", tokenType: "Bearer", scope: "read", expiresAt: 10 });
    expect(token).toEqual({ accessToken: "[redacted]", refreshToken: "[redacted]", tokenType: "Bearer", scope: "read", expiresAt: 10 });
    const shown = redactServer({ ...server, clientSecret: "s3cr3t", clientMetadataUrl: "https://m" });
    expect(shown["clientSecret"]).toBe("[redacted]");
    expect(shown["clientId"]).toBe("client-1");
  });
});

describe("configuration and token store", () => {
  test("readOAuthConfig clamps the port and expands the token store path", () => {
    expect(readOAuthConfig({}, "/home/u").tokenStorePath).toBe("/users/u/.local/share/danaco-code/mcp-tokens.json");
    expect(readOAuthConfig({ DANACO_CODE_CLI_PROGRAMS_OAUTH_CALLBACK_PORT: "8080" }, "/home/u").callbackPort).toBe(8080);
    expect(readOAuthConfig({ DANACO_CODE_CLI_PROGRAMS_OAUTH_CALLBACK_PORT: "99999" }, "/home/u").callbackPort).toBe(0);
    const withSecret = readOAuthConfig({ DANACO_CODE_CLI_PROGRAMS_OAUTH_CLIENT_SECRET: "s3cr3t", DANACO_CODE_CLI_PROGRAMS_OAUTH_TOKEN_STORE: "/x/t.json" }, "/home/u");
    expect(withSecret.clientSecret).toBe("s3cr3t");
    expect(withSecret.tokenStorePath).toBe("/x/t.json");
  });

  test("the file token store persists owner-only and reloads, and openTokenStore wires the path", () => {
    const path = join(root, "tokens.json");
    const store = fileTokenStore(path);
    expect(store.set("srv", { accessToken: "AT", refreshToken: "RT" }).ok).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(fileTokenStore(path).get("srv")?.accessToken).toBe("AT");
    expect(store.remove("srv").ok).toBe(true);
    expect(fileTokenStore(path).get("srv")).toBeUndefined();
    const opened = openTokenStore({ DANACO_CODE_CLI_PROGRAMS_OAUTH_TOKEN_STORE: join(root, "o.json") }, "/home/u");
    expect(opened.set("s", { accessToken: "AT" }).ok).toBe(true);
  });

  test("a token file with invalid JSON or a missing file loads as empty", () => {
    const corrupt = join(root, "corrupt.json");
    writeFileSync(corrupt, "{ not json");
    expect(fileTokenStore(corrupt).get("s")).toBeUndefined();
    const absent = join(root, "gone.json");
    expect(fileTokenStore(absent).get("s")).toBeUndefined();
  });

  test("a token file holding a JSON array is discarded and tokens are written as an object", () => {
    const path = join(root, "array-tokens.json");
    writeFileSync(path, JSON.stringify([{ accessToken: "stray" }]));
    const store = fileTokenStore(path);
    expect(store.get("0")).toBeUndefined();
    expect(store.set("srv", { accessToken: "AT" }).ok).toBe(true);
    const persisted: unknown = JSON.parse(readFileSync(path, "utf8"));
    expect(Array.isArray(persisted)).toBe(false);
    expect(persisted).toEqual({ srv: { accessToken: "AT" } });
  });

  test("a key inherited from the object prototype never yields a token", () => {
    const path = join(root, "proto-tokens.json");
    expect(memoryTokenStore().get("constructor")).toBeUndefined();
    expect(memoryTokenStore({ srv: { accessToken: "AT" } }).get("toString")).toBeUndefined();
    expect(fileTokenStore(path).get("constructor")).toBeUndefined();
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
