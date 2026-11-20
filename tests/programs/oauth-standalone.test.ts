// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy klienta OAuth serwerów programowych bez zewnętrznej konfiguracji: niekompletna konfiguracja
// serwera kończy się jawnym błędem z instrukcją, niedostępny katalog domowy daje błąd zamiast ścieżki
// głównej, a błąd zapisu magazynów wskazuje zmienną do ustawienia.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { err } from "../../src/shared/index.ts";
import type { Clock } from "../../src/shared/index.ts";
import type { NetworkPort } from "../../src/programs/transport-types.ts";
import {
  authorize,
  exchangeCode,
  fileTokenStore,
  memoryTokenStore,
  readOAuthConfig,
  refreshStoredToken,
  validateOAuthServer,
} from "../../src/programs/oauth.ts";
import type { AuthorizeDeps, OAuthServer } from "../../src/programs/oauth.ts";
import { approvalStorePath, fileApprovalStore } from "../../src/programs/scopes.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-oauth-standalone-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const clock: Clock = { now: () => 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };

/** Zależności, z których żadna nie powinna zostać użyta przy niekompletnej konfiguracji serwera. */
function untouchedDeps(calls: string[]): AuthorizeDeps {
  const network: NetworkPort = {
    fetch: async () => {
      calls.push("fetch");
      throw new Error("the network must not be used");
    },
    connectWebSocket: async () => err({ code: "network", message: "not used" }),
  };
  return {
    network,
    clock,
    store: memoryTokenStore(),
    callback: {
      listen: async () => {
        calls.push("listen");
        return err({ code: "network", message: "not used" });
      },
    },
    random: (length) => new Uint8Array(length),
  };
}

const complete: OAuthServer = { authorizationEndpoint: "https://id.example/authorize", tokenEndpoint: "https://id.example/token", clientId: "client-1" };

describe("incomplete program server configuration", () => {
  test("validateOAuthServer names the missing field and points to the server definition", () => {
    expect(validateOAuthServer(complete, ["authorizationEndpoint", "tokenEndpoint", "clientId"]).ok).toBe(true);
    const missing = validateOAuthServer({ ...complete, tokenEndpoint: "" }, ["tokenEndpoint"]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe("config");
      expect(missing.error.message).toContain("tokenEndpoint");
      expect(missing.error.message).toContain("definition of the program server");
    }
    const relative = validateOAuthServer({ ...complete, authorizationEndpoint: "/authorize" }, ["authorizationEndpoint"]);
    expect(relative.ok).toBe(false);
    const noClient = validateOAuthServer({ ...complete, clientId: "  " }, ["clientId"]);
    expect(noClient.ok).toBe(false);
    if (!noClient.ok) expect(noClient.error.message).toContain("clientId is missing");
    const absent = validateOAuthServer({} as OAuthServer, ["authorizationEndpoint"]);
    expect(absent.ok).toBe(false);
  });

  test("authorize, exchangeCode and refresh refuse an incomplete server before any network or port use", async () => {
    const calls: string[] = [];
    const deps = untouchedDeps(calls);
    const authorized = await authorize(deps, { serverName: "s", server: { ...complete, authorizationEndpoint: "" }, callbackPort: 0 });
    expect(authorized.ok).toBe(false);
    if (!authorized.ok) expect(authorized.error.code).toBe("config");
    const exchanged = await exchangeCode(deps, { ...complete, tokenEndpoint: "not a url" }, { code: "c", redirectUri: "http://localhost/cb", verifier: "v" });
    expect(exchanged.ok).toBe(false);
    if (!exchanged.ok) expect(exchanged.error.message).toContain("tokenEndpoint");
    const refreshed = await refreshStoredToken(deps, "s", { ...complete, clientId: "" });
    expect(refreshed.ok).toBe(false);
    if (!refreshed.ok) expect(refreshed.error.message).toContain("clientId");
    expect(calls).toEqual([]);
  });
});

describe("stores without a usable home directory or location", () => {
  test("a store path with a tilde and no home directory is a clear error naming the variable", () => {
    expect(() => readOAuthConfig({}, "")).toThrow("DANACO_PROGRAMS_OAUTH_TOKEN_STORE");
    expect(() => approvalStorePath({}, "")).toThrow("DANACO_PROGRAMS_APPROVALS_STORE");
    expect(readOAuthConfig({ DANACO_PROGRAMS_OAUTH_TOKEN_STORE: "/data/tokens.json" }, "").tokenStorePath).toBe("/data/tokens.json");
    expect(approvalStorePath({ DANACO_PROGRAMS_APPROVALS_STORE: "/data/approvals.json" }, "")).toBe("/data/approvals.json");
    expect(readOAuthConfig({}, "/home/x").tokenStorePath).toBe("/home/x/.danaco/mcp-tokens.json");
  });

  test("a write failure of a store names the path and the variable to set", () => {
    const blocker = join(root, "blocker");
    writeFileSync(blocker, "file");
    const target = join(blocker, "nested", "tokens.json");
    const tokens = fileTokenStore(target).set("s", { accessToken: "AT" });
    expect(tokens.ok).toBe(false);
    if (!tokens.ok) {
      expect(tokens.error).toContain(target);
      expect(tokens.error).toContain("DANACO_PROGRAMS_OAUTH_TOKEN_STORE");
    }
    const approvals = fileApprovalStore(join(blocker, "nested", "approvals.json")).approve("/project", "server");
    expect(approvals.ok).toBe(false);
    if (!approvals.ok) expect(approvals.error).toContain("DANACO_PROGRAMS_APPROVALS_STORE");
  });
});

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
