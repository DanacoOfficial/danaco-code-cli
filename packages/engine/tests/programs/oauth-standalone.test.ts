// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/oauth-standalone.test.ts
// Responsibility:   Testy klienta OAuth serwerów programowych bez zewnętrznej konfiguracji: niekompletna konfiguracja serwera kończy się jawnym błędem z instrukcją, niedostępny katalog domowy daje błąd zamiast ścieżki głównej, a błąd zapisu magazynów wskazuje zmienną do ustawienia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { err } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import type { NetworkPort } from "@danaco-code-cli/engine/programs/transport-types.ts";
import {
  authorize,
  exchangeCode,
  fileTokenStore,
  memoryTokenStore,
  readOAuthConfig,
  refreshStoredToken,
  validateOAuthServer,
} from "@danaco-code-cli/engine/programs/oauth.ts";
import type { AuthorizeDeps, OAuthServer } from "@danaco-code-cli/engine/programs/oauth.ts";
import { approvalStorePath, fileApprovalStore } from "@danaco-code-cli/engine/programs/scopes.ts";

const root = mkdtempSync(join(tmpdir(), "danaco-oauth-standalone-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const clock: Clock = { now: () => 1000, monotonicNow: () => 0, setTimeout: () => () => undefined };

/** Funkcja zwraca zależności, z których żadna nie powinna zostać użyta przy niekompletnej konfiguracji serwera. */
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
  test("a write failure of a store names the path and the variable to set", () => {
    const blocker = join(root, "blocker");
    writeFileSync(blocker, "file");
    const target = join(blocker, "nested", "tokens.json");
    const tokens = fileTokenStore(target).set("s", { accessToken: "AT" });
    expect(tokens.ok).toBe(false);
    if (!tokens.ok) {
      expect(tokens.error).toContain(target);
      expect(tokens.error).toContain("DANACO_CODE_CLI_PROGRAMS_OAUTH_TOKEN_STORE");
    }
    const approvals = fileApprovalStore(join(blocker, "nested", "approvals.json")).approve("/project", "server");
    expect(approvals.ok).toBe(false);
    if (!approvals.ok) expect(approvals.error).toContain("DANACO_CODE_CLI_PROGRAMS_APPROVALS_STORE");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
