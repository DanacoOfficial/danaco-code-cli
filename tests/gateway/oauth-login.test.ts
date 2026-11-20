// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy logowania OAuth w dwóch żądaniach. Wymiana tokenów jest podstawiona, więc testy nie
// łączą się z siecią; sprawdzają, że weryfikator PKCE zostaje w procesie Code CLI, a stan działa
// jednorazowo.

import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSectorKeys } from "../../src/sdk/keys.ts";
import { AccountRegistry, MemoryStateStore, OAuthLoginFlow, handleAccountControl } from "../../src/gateway/local/index.ts";
import { createOAuthLoginFlow } from "../../src/gateway/local/oauth-login.ts";

const ENV = {
  DANACO_OAUTH_CLIENT_ID: "client-test",
  DANACO_OAUTH_BASE_URL: "https://login.example.test",
  DANACO_OAUTH_SCOPES: "user:inference",
};

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "danaco-oauth-login-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function tokenEndpoint(bodies: Record<string, unknown>[]): (input: string, init: RequestInit) => Promise<Response> {
  return async (_input, init) => {
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const payload = { access_token: "access-new", refresh_token: "refresh-new", expires_in: 3600, scope: "user:inference" };
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
}

describe("two-step OAuth login for the desktop client", () => {
  test("the first request returns an authorization address and the second adds the account", async () => {
    await withDirectory(async (directory) => {
      const bodies: Record<string, unknown>[] = [];
      const oauth = new OAuthLoginFlow({ keys: readSectorKeys(ENV), directory, fetch: tokenEndpoint(bodies) });
      const registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined });
      const context = { registry, group: "g", oauth };
      const started = await handleAccountControl({ type: "account_login", method: "oauth", account_id: "work" }, context);
      expect(started.ok).toBe(true);
      const authorization = started.authorization;
      if (!authorization) throw new Error("authorization address missing");
      const url = new URL(authorization.url);
      expect(url.origin + url.pathname).toBe("https://login.example.test/oauth/authorize");
      expect(url.searchParams.get("state")).toBe(authorization.state);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(authorization.url.includes("code_verifier")).toBe(false);
      expect(registry.list()).toEqual([]);

      const done = await handleAccountControl(
        { type: "account_login", method: "oauth", code: "the-code", state: authorization.state },
        context,
      );
      expect(done.ok).toBe(true);
      expect(done.accounts.map((entry) => [entry.id, entry.source])).toEqual([["work", "oauth"]]);
      expect(bodies[0]).toMatchObject({ grant_type: "authorization_code", code: "the-code", state: authorization.state });
      expect(String(bodies[0]?.["code_verifier"]).length).toBe(43);
      expect(await registry.authSourceFor("g").path()).toEqual({ kind: "token", token: "access-new" });
      const file = join(directory, "work", "credentials.json");
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      expect(await Bun.file(file).text()).toContain("client-test");
    });
  });

  test("a code pasted as code#state is accepted and the state cannot be used twice", async () => {
    await withDirectory(async (directory) => {
      const oauth = new OAuthLoginFlow({ keys: readSectorKeys(ENV), directory, fetch: tokenEndpoint([]) });
      const started = await oauth.begin("home");
      const first = await oauth.complete(`abc#${started.state}`, undefined);
      expect(first.name).toBe("home");
      await expect(oauth.complete(`abc#${started.state}`, undefined)).rejects.toThrow("the login state is unknown or has expired");
    });
  });

  test("an expired state is rejected without contacting the token endpoint", async () => {
    await withDirectory(async (directory) => {
      let now = 1_000_000;
      const bodies: Record<string, unknown>[] = [];
      const oauth = new OAuthLoginFlow({ keys: readSectorKeys(ENV), directory, fetch: tokenEndpoint(bodies), now: () => now });
      const started = await oauth.begin("late");
      now += 10 * 60 * 1000;
      await expect(oauth.complete("x", started.state)).rejects.toThrow("expired");
      expect(bodies.length).toBe(0);
      expect(oauth.pendingCount()).toBe(0);
    });
  });

  test("without an OAuth configuration the request reports that login is unavailable", async () => {
    const registry = new AccountRegistry({ store: new MemoryStateStore(), createCredential: () => undefined });
    const response = await handleAccountControl({ type: "account_login", method: "oauth" }, { registry, group: "g" });
    expect(response.error?.code).toBe("ACCOUNT_LOGIN_UNAVAILABLE");
  });
});

test("createOAuthLoginFlow falls back to the sanctioned Claude Code client when no OAuth settings are given", async () => {
  const flow = createOAuthLoginFlow({}, readSectorKeys({}));
  expect(flow).toBeDefined();
  const started = await (flow as OAuthLoginFlow).begin("default");
  const url = new URL(started.url);
  expect(url.origin).toBe("https://platform.claude.com");
  expect(url.searchParams.get("client_id")).toBe("9d1c250a-e61b-44d9-88ed-5944d1962f5e");
  expect(url.searchParams.get("scope")).toBe("org:create_api_key user:profile user:inference");
});
