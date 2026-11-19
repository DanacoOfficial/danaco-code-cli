// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy sektora uwierzytelniania: maskowanie sekretów, magazyn poświadczeń, adresy OAuth, PKCE,
// klient OAuth, dostawcy tokenu i wybór źródła.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { TOKEN_FAMILY, redactHeaders, redactSecrets } from "../../src/auth/redact.ts";
import { FileCredentialStore, MemoryCredentialStore, credentialsPath } from "../../src/auth/store.ts";
import { OAuthClient, OAuthResponseError } from "../../src/auth/oauth.ts";
import { OAuthTokenProvider, StaticTokenProvider } from "../../src/auth/token-provider.ts";
import { GatewaySessionProvider, isSessionCredential, jwtExpiresAt, sessionCredentialProvider } from "../../src/auth/gateway-session.ts";
import { resolveAuth, authSourceName } from "../../src/auth/sources.ts";
import { NOT_APPROVED_MESSAGE, resolveOAuthEndpoints } from "../../src/auth/endpoints.ts";
import { buildAuthorizeUrl, challengeFor, generateVerifier } from "../../src/auth/pkce.ts";
import { classifyRefreshFailure, isRevokedResponse, isOAuthNotAllowed } from "../../src/auth/revocation.ts";
import { isExpiring, mergeCredentials } from "../../src/auth/credentials.ts";
import type { Clock } from "../../src/shared/index.ts";

function fakeClock(start: number): Clock & { tick(ms: number): void } {
  let now = start;
  return {
    now: () => now,
    monotonicNow: () => now,
    setTimeout: (callback, ms) => {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    tick(ms) {
      now += ms;
    },
  };
}

function jwtWithExp(exp: number): string {
  const payload = Buffer.from(JSON.stringify({ exp, sub: "s" })).toString("base64url");
  return `h.${payload}.sig`;
}

test("redactSecrets masks bearer tokens and token-family strings while redactHeaders masks secret headers and leaves others intact", () => {
  const secret = TOKEN_FAMILY + "oat01-abcdefghijklmnop";
  expect(redactSecrets(`authorization: Bearer ${secret} tail`)).toBe("authorization: Bearer [redacted:29] tail");
  expect(redactSecrets(`token=${secret}`)).toBe("token=[redacted:29]");
  const headers = redactHeaders({ Authorization: "Bearer abcdefghij", "x-api-key": "k1234567", accept: "application/json" });
  expect(headers.Authorization).toBe("[redacted:17]");
  expect(headers["x-api-key"]).toBe("[redacted:8]");
  expect(headers.accept).toBe("application/json");
});

test("FileCredentialStore writes atomically with mode 0600, tolerates a corrupted file in lenient reads, and detects external changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-auth-"));
  const path = join(dir, "nested", "credentials.json");
  const store = new FileCredentialStore(path);
  expect(await store.read()).toBeNull();
  await store.write({ danacoOauth: { accessToken: "a", refreshToken: "r", expiresAt: 10, scopes: ["s"] } });
  expect(((await stat(path)).mode & 0o777).toString(8)).toBe("600");
  expect(JSON.parse(await readFile(path, "utf8")).danacoOauth.accessToken).toBe("a");
  expect(await store.changedOnDisk()).toBe(false);
  const corrupt = new FileCredentialStore(join(dir, "corrupt.json"));
  await Bun.write(join(dir, "corrupt.json"), "{not json");
  expect(await corrupt.read()).toBeNull();
  await expect(corrupt.readStrict()).rejects.toMatchObject({ code: "CREDENTIALS_UNREADABLE" });
  expect(credentialsPath(undefined, "/cfg", "/home/x")).toBe("/cfg/credentials.json");
  expect(credentialsPath(undefined, undefined, "/home/x")).toBe("/home/x/.danaco/credentials.json");
  expect(await store.compareAndWrite("other", { accessToken: "z", refreshToken: "z", expiresAt: 1, scopes: [] })).toBe("adopted");
  expect(await store.compareAndWrite("r", { accessToken: "b", refreshToken: "r2", expiresAt: 2, scopes: [] })).toBe("saved");
});

test("FileCredentialStore removes its temporary file when the atomic replacement fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-auth-"));
  try {
    const path = join(dir, "credentials.json");
    await mkdir(path);
    const store = new FileCredentialStore(path);
    await expect(store.write({ danacoOauth: { accessToken: "a", refreshToken: "r", expiresAt: 10, scopes: [] } })).rejects.toThrow();
    expect((await readdir(dir)).filter((name) => name.includes(".tmp."))).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveOAuthEndpoints derives every address from the base, lets explicit addresses win, and rejects a base outside the allowed hosts", () => {
  const derived = resolveOAuthEndpoints(readSectorKeys({}));
  expect(derived.tokenUrl).toBe("http://127.0.0.1:18480/v1/oauth/token");
  expect(derived.revokeUrl).toBe("http://127.0.0.1:18480/v1/oauth/token/revoke");
  expect(derived.authorizeUrl).toBe("http://127.0.0.1:18480/oauth/authorize");
  expect(derived.redirectUrl).toBe("http://127.0.0.1:18480/oauth/code/callback");
  const custom = resolveOAuthEndpoints(readSectorKeys({ DANACO_OAUTH_BASE_URL: "https://auth.example.test/", DANACO_OAUTH_TOKEN_URL: "https://t.example.test/token", DANACO_OAUTH_CLIENT_ID: "c" }));
  expect(custom.baseUrl).toBe("https://auth.example.test");
  expect(custom.tokenUrl).toBe("https://t.example.test/token");
  expect(custom.revokeUrl).toBe("https://t.example.test/token/revoke");
  expect(custom.scopesClearedBy).toEqual(["DANACO_OAUTH_BASE_URL", "DANACO_OAUTH_CLIENT_ID"]);
  expect(() => resolveOAuthEndpoints(readSectorKeys({ DANACO_OAUTH_BASE_URL: "https://evil.test", DANACO_OAUTH_ALLOWED_HOSTS: "https://auth.example.test" }))).toThrow(NOT_APPROVED_MESSAGE);
});

test("PKCE helpers produce a base64url verifier with an S256 challenge and the authorize URL keeps the prototype parameter order", async () => {
  const verifier = generateVerifier(() => new Uint8Array(32).fill(7));
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const challenge = await challengeFor(verifier);
  expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const url = new URL(buildAuthorizeUrl({ authorizeUrl: "https://a.test/oauth/authorize", clientId: "cid", scopes: ["user:inference", "user:profile"], codeChallenge: "ch", state: "st", redirect: { kind: "local", port: 54545 }, orgUuid: "org" }));
  expect([...url.searchParams.keys()]).toEqual(["code", "client_id", "response_type", "redirect_uri", "scope", "code_challenge", "code_challenge_method", "state", "orgUUID"]);
  expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:54545/callback");
  expect(url.searchParams.get("scope")).toBe("user:inference user:profile");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
});

test("revocation helpers recognise the literal revoked and not-allowed messages and classify token endpoint failures", () => {
  expect(isRevokedResponse(403, "OAuth token has been revoked by admin")).toBe(true);
  expect(isRevokedResponse(401, "OAuth access token has been revoked")).toBe(true);
  expect(isRevokedResponse(401, "OAuth token has been revoked")).toBe(false);
  expect(isOAuthNotAllowed(403, "OAuth authentication is currently not allowed for this organization")).toBe(true);
  expect(classifyRefreshFailure(400, { error: "invalid_grant" })).toBe("invalid_grant");
  expect(classifyRefreshFailure(401, { error: { type: "invalid_grant" } })).toBe("invalid_grant");
  expect(classifyRefreshFailure(403, { error: "access_denied", error_description: "account_on_hold" })).toBe("account_on_hold");
  expect(classifyRefreshFailure(400, '{"error":"invalid_grant","error_description":"account_on_hold"}')).toBe("account_on_hold");
  expect(classifyRefreshFailure(400, { error: "invalid_scope" })).toBe("invalid_scope");
  expect(classifyRefreshFailure(500, { error: "invalid_grant" })).toBe("other");
});

test("OAuthClient exchanges codes and refreshes tokens with the prototype bodies, messages, expiry maths and revoke stamp rule", async () => {
  const clock = fakeClock(1_000_000);
  const calls: Array<{ url: string; body: Record<string, unknown>; init: RequestInit }> = [];
  let next: () => Response = () => new Response(JSON.stringify({ access_token: "A2", expires_in: 3600, refresh_token_expires_in: 86400, scope: "user:inference x" }), { status: 200 });
  const client = new OAuthClient({
    tokenUrl: "https://token.test/v1/oauth/token",
    revokeUrl: "https://token.test/v1/oauth/token/revoke",
    clientId: "cid",
    scopes: ["user:inference"],
    timeoutMs: 1000,
    revokeTimeoutMs: 500,
    clock,
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init.body)), init });
      return next();
    },
  });
  const refreshed = await client.refresh("R1");
  expect(calls[0]?.body).toEqual({ grant_type: "refresh_token", refresh_token: "R1", client_id: "cid", scope: "user:inference" });
  expect(refreshed).toEqual({ accessToken: "A2", refreshToken: "R1", expiresAt: 4_600_000, refreshTokenExpiresAt: 1_000_000 + 86_400_000, scopes: ["user:inference", "x"], clientId: "cid" });
  const exchanged = await client.exchangeCode({ code: "c", codeVerifier: "v", redirectUri: "http://localhost:1/callback", state: "s" });
  expect(calls[1]?.body).toEqual({ grant_type: "authorization_code", code: "c", redirect_uri: "http://localhost:1/callback", client_id: "cid", code_verifier: "v", state: "s" });
  expect(exchanged.accessToken).toBe("A2");
  next = () => new Response("", { status: 401, statusText: "Unauthorized" });
  await expect(client.exchangeCode({ code: "c", codeVerifier: "v", redirectUri: "r", state: "s" })).rejects.toThrow("Authentication failed: Invalid authorization code");
  next = () => new Response("", { status: 500, statusText: "Boom" });
  await expect(client.exchangeCode({ code: "c", codeVerifier: "v", redirectUri: "r", state: "s" })).rejects.toThrow("Token exchange failed (500): Boom");
  next = () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, statusText: "Bad" });
  const failure = await client.refresh("R1").catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(OAuthResponseError);
  expect((failure as OAuthResponseError).failure).toBe("invalid_grant");
  expect((failure as OAuthResponseError).message).toBe("Token refresh failed: Bad");
  next = () => new Response("", { status: 200, headers: { "request-id": "req_abc123" } });
  expect(await client.revoke("R1")).toBe(true);
  expect(calls.at(-1)?.body).toEqual({ token: "R1", token_type_hint: "refresh_token", client_id: "cid" });
  next = () => new Response("", { status: 200 });
  expect(await client.revoke("R1", "access_token")).toBe(false);
  next = () => new Response("", { status: 500 });
  expect(await client.revoke("R1")).toBe(false);
});

test("OAuthTokenProvider refreshes once before expiry under concurrent calls, adopts a sibling refresh, and clears a dead login after invalid_grant", async () => {
  const clock = fakeClock(0);
  let refreshes = 0;
  let mode: "ok" | "invalid_grant" | "network" = "ok";
  const oauth = new OAuthClient({
    tokenUrl: "u",
    revokeUrl: "u/revoke",
    clientId: "c",
    scopes: [],
    timeoutMs: 1000,
    revokeTimeoutMs: 500,
    clock,
    fetch: async () => {
      refreshes += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (mode === "network") {
        store.externalWrite({ danacoOauth: { accessToken: "SIBLING", refreshToken: "R9", expiresAt: 9_000_000, scopes: [] } });
        throw new Error("ECONNRESET");
      }
      if (mode === "invalid_grant") return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Refresh token expired" }), { status: 400 });
      return new Response(JSON.stringify({ access_token: `A${refreshes}`, refresh_token: "R2", expires_in: 1000 }), { status: 200 });
    },
  });
  const store = new MemoryCredentialStore({ danacoOauth: { accessToken: "A0", refreshToken: "R1", expiresAt: 500_000, scopes: ["user:inference"] } });
  const provider = new OAuthTokenProvider({ store, oauth, marginMs: 300_000, clock });
  expect(await provider.getToken()).toBe("A0");
  clock.tick(200_000);
  const [first, second] = await Promise.all([provider.getToken(), provider.getToken()]);
  expect([first, second]).toEqual(["A1", "A1"]);
  expect(refreshes).toBe(1);
  expect((await store.read())?.danacoOauth?.refreshToken).toBe("R2");
  provider.invalidate();
  expect(await provider.getToken()).toBe("A2");
  mode = "network";
  expect(await provider.refresh(true)).toBe("refreshed");
  expect((await store.read())?.danacoOauth?.accessToken).toBe("SIBLING");
  mode = "invalid_grant";
  store.externalWrite({ danacoOauth: { accessToken: "DEAD", refreshToken: "R9", expiresAt: 0, scopes: [] } });
  expect(await provider.refresh(true)).toBe("known_dead_refresh_token");
  const cleared = (await store.read())?.danacoOauth;
  expect(cleared).toMatchObject({ accessToken: "", refreshToken: "", expiresAt: 0, loginEnded: "time_limit" });
  await expect(provider.getToken()).rejects.toMatchObject({ code: "AUTH_NO_CREDENTIALS" });
  expect(await new StaticTokenProvider("S", "env").getToken()).toBe("S");
});

test("credentials helpers treat expiry as inclusive, keep env tokens without expiry alive, and merge refresh-token expiry as the minimum", () => {
  expect(isExpiring({ expiresAt: 1_300_000 }, 1_000_000, 300_000)).toBe(true);
  expect(isExpiring({ expiresAt: 1_300_001 }, 1_000_000, 300_000)).toBe(false);
  expect(isExpiring({ expiresAt: null }, 1_000_000, 300_000)).toBe(false);
  expect(isExpiring({ expiresAt: 0 }, 1, 0)).toBe(true);
  const now = Date.UTC(2026, 0, 1);
  const existing = { accessToken: "a", refreshToken: "r", expiresAt: 1, scopes: [], refreshTokenExpiresAt: now + 5_000, rateLimitTier: "t1" };
  const next = { accessToken: "b", refreshToken: "r2", expiresAt: 2, scopes: [], refreshTokenExpiresAt: now + 9_000 };
  expect(mergeCredentials(existing, next, "refresh", now).refreshTokenExpiresAt).toBe(now + 5_000);
  expect(mergeCredentials(existing, next, "refresh", now).rateLimitTier).toBe("t1");
  const { refreshTokenExpiresAt: _dropped, ...withoutExpiry } = existing;
  expect(mergeCredentials(withoutExpiry, next, "refresh", now).refreshTokenExpiresAt).toBeUndefined();
  expect(mergeCredentials(existing, next, "sign_in", now).refreshTokenExpiresAt).toBe(now + 9_000);
  expect(mergeCredentials(existing, next, "sign_in", now).rateLimitTier).toBeNull();
});

test("gateway session providers validate the prefix, read expiry from the JWT, and renew with a form-encoded refresh under a strict margin", async () => {
  expect(isSessionCredential("pfx-x", "pfx-")).toBe(true);
  expect(isSessionCredential("zzz", "pfx-")).toBe(false);
  expect(jwtExpiresAt(jwtWithExp(1_700_000))).toBe(1_700_000_000);
  expect(jwtExpiresAt("opaque")).toBe(Number.MAX_SAFE_INTEGER);
  const stat = sessionCredentialProvider("opaque-token", undefined, { url: "http://g", ttlHours: 2, now: 0 });
  expect(stat?.expiresAt()).toBe(7_200_000);
  const clock = fakeClock(1_000_000);
  const calls: Array<{ url: string; body: string; type: string | null }> = [];
  const provider = new GatewaySessionProvider(
    { url: "http://g", credential: "J1", expiresAt: 1_200_000, refreshToken: "IDP", tokenEndpoint: undefined },
    {
      timeoutMs: 1000,
      marginMs: 300_000,
      clock,
      fetch: async (url, init) => {
        calls.push({ url, body: String(init.body), type: new Headers(init.headers).get("content-type") });
        return new Response(JSON.stringify({ access_token: "J2", expires_in: 3600, refresh_token: null }), { status: 200 });
      },
    },
  );
  expect(await provider.getToken()).toBe("J2");
  expect(calls[0]).toEqual({ url: "http://g/oauth/token", body: "grant_type=refresh_token&refresh_token=IDP", type: "application/x-www-form-urlencoded" });
  expect(provider.session.expiresAt).toBe(1_000_000 + 3_600_000);
  expect(provider.session.refreshToken).toBe("IDP");
  expect(await provider.getToken()).toBe("J2");
  expect(calls.length).toBe(1);
});

test("resolveAuth selects the api key first, then the environment token, the descriptor, the OAuth store, and finally the gateway session credential", () => {
  const base = { DANACO_API_GATEWAY_SESSION_CREDENTIAL: "pfx-main-s1", DANACO_API_GATEWAY_SESSION_CREDENTIAL_PREFIX: "pfx-" };
  const session = resolveAuth(readSectorKeys(base));
  expect(authSourceName(session)).toBe("gateway-session");
  expect(session?.url).toBe("http://127.0.0.1:18480");
  const fd = resolveAuth(readSectorKeys({ ...base, DANACO_AUTH_TOKEN_FD: "7" }), { readFd: () => "fdtoken\n" });
  expect(authSourceName(fd)).toBe("fd");
  const token = resolveAuth(readSectorKeys({ ...base, DANACO_AUTH_TOKEN_FD: "7", DANACO_AUTH_TOKEN: "T" }), { readFd: () => "x" });
  expect(authSourceName(token)).toBe("env");
  const apiKey = resolveAuth(readSectorKeys({ ...base, DANACO_AUTH_TOKEN: "T", DANACO_AUTH_API_KEY: "K", DANACO_AUTH_API_URL: "https://api.test" }));
  expect(apiKey).toEqual({ kind: "apiKey", apiKey: "K", url: "https://api.test" });
  const oauth = resolveAuth(readSectorKeys({ DANACO_OAUTH_CLIENT_ID: "c" }), { home: () => "/h" });
  expect(authSourceName(oauth)).toBe("credentials-store");
  expect(authSourceName(resolveAuth(readSectorKeys({})))).toBe("none");
  expect(resolveAuth(readSectorKeys({ DANACO_API_GATEWAY_SESSION_CREDENTIAL: "zzz", DANACO_API_GATEWAY_SESSION_CREDENTIAL_PREFIX: "pfx-" }))).toBeNull();
});
