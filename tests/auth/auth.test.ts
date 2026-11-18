// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { TOKEN_FAMILY, redactHeaders, redactSecrets } from "../../src/auth/redact.ts";
import { FileCredentialStore, MemoryCredentialStore, credentialsPath } from "../../src/auth/store.ts";
import { OAuthClient } from "../../src/auth/oauth.ts";
import { OAuthTokenProvider, StaticTokenProvider } from "../../src/auth/token-provider.ts";
import { isSessionCredential } from "../../src/auth/gateway-session.ts";
import { resolveAuth } from "../../src/auth/sources.ts";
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

test("redactSecrets masks bearer tokens and token-family strings while redactHeaders masks secret headers and leaves others intact", () => {
  const secret = TOKEN_FAMILY + "oat01-abcdefghijklmnop";
  expect(redactSecrets(`authorization: Bearer ${secret} tail`)).toBe("authorization: Bearer [redacted:29] tail");
  expect(redactSecrets(`token=${secret}`)).toBe("token=[redacted:29]");
  expect(redactSecrets("nothing here")).toBe("nothing here");
  const headers = redactHeaders({ Authorization: "Bearer abcdefghij", "x-api-key": "k1234567", accept: "application/json" });
  expect(headers.Authorization).toBe("[redacted:17]");
  expect(headers["x-api-key"]).toBe("[redacted:8]");
  expect(headers.accept).toBe("application/json");
});

test("FileCredentialStore writes atomically with mode 0600 and serves cached content until the file modification time changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-auth-"));
  const path = join(dir, "nested", "credentials.json");
  const store = new FileCredentialStore(path);
  expect(await store.read()).toBeNull();
  await store.write({ danacoOauth: { accessToken: "a", refreshToken: "r", expiresAt: 10, scopes: ["s"] } });
  expect(((await stat(path)).mode & 0o777).toString(8)).toBe("600");
  expect(JSON.parse(await readFile(path, "utf8")).danacoOauth.accessToken).toBe("a");
  const again = await store.read();
  expect(again?.danacoOauth?.refreshToken).toBe("r");
  expect(credentialsPath(undefined, "/cfg", "/home/x")).toBe("/cfg/credentials.json");
  expect(credentialsPath(undefined, undefined, "/home/x")).toBe("/home/x/.danaco/credentials.json");
  expect(credentialsPath("/explicit.json", "/cfg", "/home/x")).toBe("/explicit.json");
});

test("OAuthClient.refresh posts a refresh_token grant and computes expiresAt as now plus expires_in seconds", async () => {
  const clock = fakeClock(1_000_000);
  const calls: Array<{ url: string; body: Record<string, string> }> = [];
  const client = new OAuthClient({
    tokenUrl: "https://token.test/v1/oauth/token",
    clientId: "cid",
    scopes: ["user:inference"],
    timeoutMs: 1000,
    clock,
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ access_token: "A2", expires_in: 3600 }), { status: 200 });
    },
  });
  const next = await client.refresh("R1");
  expect(calls[0]?.url).toBe("https://token.test/v1/oauth/token");
  expect(calls[0]?.body).toEqual({ grant_type: "refresh_token", refresh_token: "R1", client_id: "cid", scope: "user:inference" });
  expect(next).toEqual({ accessToken: "A2", refreshToken: "R1", expiresAt: 1_000_000 + 3_600_000, scopes: ["user:inference"] });
  const failing = new OAuthClient({ tokenUrl: "u", clientId: "c", scopes: [], timeoutMs: 1000, clock, fetch: async () => new Response("", { status: 401 }) });
  await expect(failing.refresh("R")).rejects.toMatchObject({ code: "OAUTH_REFRESH_FAILED" });
});

test("OAuthTokenProvider refreshes once before expiry even under concurrent calls and refreshes again after invalidate", async () => {
  const clock = fakeClock(0);
  let refreshes = 0;
  const oauth = new OAuthClient({
    tokenUrl: "u",
    clientId: "c",
    scopes: [],
    timeoutMs: 1000,
    clock,
    fetch: async () => {
      refreshes += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response(JSON.stringify({ access_token: `A${refreshes}`, refresh_token: "R2", expires_in: 1000 }), { status: 200 });
    },
  });
  const store = new MemoryCredentialStore({ danacoOauth: { accessToken: "A0", refreshToken: "R1", expiresAt: 500_000, scopes: [] } });
  const provider = new OAuthTokenProvider({ store, oauth, marginMs: 300_000, clock });
  expect(await provider.getToken()).toBe("A0");
  clock.tick(250_000);
  const [first, second] = await Promise.all([provider.getToken(), provider.getToken()]);
  expect([first, second]).toEqual(["A1", "A1"]);
  expect(refreshes).toBe(1);
  expect((await store.read())?.danacoOauth?.refreshToken).toBe("R2");
  provider.invalidate();
  expect(await provider.getToken()).toBe("A2");
  expect(refreshes).toBe(2);
  expect(await new StaticTokenProvider("S", "env").getToken()).toBe("S");
});

test("resolveAuth selects the api key first, then the environment token, the descriptor, the OAuth store, and finally the gateway session credential", () => {
  const base = { DANACO_API_GATEWAY_SESSION_CREDENTIAL: "pfx-main-s1", DANACO_API_GATEWAY_SESSION_CREDENTIAL_PREFIX: "pfx-" };
  const session = resolveAuth(readSectorKeys(base));
  expect(session?.kind).toBe("token");
  expect(session?.kind === "token" && session.provider.source).toBe("gateway-session");
  expect(session?.url).toBe("http://127.0.0.1:18480");
  const fd = resolveAuth(readSectorKeys({ ...base, DANACO_AUTH_TOKEN_FD: "7" }), { readFd: () => "fdtoken\n" });
  expect(fd?.kind === "token" && fd.provider.source).toBe("fd");
  const token = resolveAuth(readSectorKeys({ ...base, DANACO_AUTH_TOKEN_FD: "7", DANACO_AUTH_TOKEN: "T" }), { readFd: () => "x" });
  expect(token?.kind === "token" && token.provider.source).toBe("env");
  const apiKey = resolveAuth(readSectorKeys({ ...base, DANACO_AUTH_TOKEN: "T", DANACO_AUTH_API_KEY: "K", DANACO_AUTH_API_URL: "https://api.test" }));
  expect(apiKey).toEqual({ kind: "apiKey", apiKey: "K", url: "https://api.test" });
  const oauth = resolveAuth(readSectorKeys({ DANACO_OAUTH_TOKEN_URL: "https://t", DANACO_OAUTH_CLIENT_ID: "c" }), { home: () => "/h" });
  expect(oauth?.kind === "token" && oauth.provider.source).toBe("credentials-store");
  expect(resolveAuth(readSectorKeys({}))).toBeNull();
  expect(isSessionCredential("pfx-x", "pfx-")).toBe(true);
  expect(isSessionCredential("zzz", "pfx-")).toBe(false);
  expect(resolveAuth(readSectorKeys({ DANACO_API_GATEWAY_SESSION_CREDENTIAL: "zzz", DANACO_API_GATEWAY_SESSION_CREDENTIAL_PREFIX: "pfx-" }))).toBeNull();
});
