// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/policy.test.ts
// Responsibility:   Testy polityki ładowania serwerów MCP: kolejność rozstrzygania (zabroniony, poza listą dozwolonych, niezatwierdzony projekt, wyłączony, ładowanie) oraz wybór serwerów do załadowania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { buildPolicyContext, readPolicySettings, resolveServer, selectServers } from "@danaco-code-cli/engine/programs/policy.ts";
import type { PolicyContext } from "@danaco-code-cli/engine/programs/policy.ts";
import { memoryApprovalStore } from "@danaco-code-cli/engine/programs/scopes.ts";
import type { DiscoveredServer, DiscoveryResult, ServerScope } from "@danaco-code-cli/engine/programs/config-discovery.ts";

function server(name: string, scope: ServerScope): DiscoveredServer {
  return { name, scope, spec: { kind: "stdio", command: "run", args: [], env: {} } };
}

function context(partial: Partial<PolicyContext>): PolicyContext {
  return {
    allowed: new Set(),
    denied: new Set(),
    managed: new Set(),
    scopeSettings: { enabledJsonServers: [], disabledJsonServers: [], enableAllProject: false },
    approvals: { approved: new Set(), rejected: new Set() },
    ...partial,
  };
}

describe("resolveServer", () => {
  test("a denied server loses even when it is also allowed", () => {
    const ctx = context({ denied: new Set(["x"]), allowed: new Set(["x"]) });
    expect(resolveServer(server("x", "user"), ctx).outcome).toBe("denied");
  });

  test("an active allowlist blocks servers that are not on it", () => {
    const ctx = context({ allowed: new Set(["y"]) });
    expect(resolveServer(server("x", "user"), ctx).outcome).toBe("denied");
    expect(resolveServer(server("y", "user"), ctx).outcome).toBe("load");
  });

  test("a managed server bypasses the allowlist and the project approval", () => {
    const ctx = context({ allowed: new Set(["y"]), managed: new Set(["x"]) });
    expect(resolveServer(server("x", "project"), ctx).outcome).toBe("load");
  });

  test("an empty allowlist means every server is allowed", () => {
    expect(resolveServer(server("x", "user"), context({})).outcome).toBe("load");
  });

  test("a project server reflects its approval state", () => {
    expect(resolveServer(server("x", "project"), context({})).outcome).toBe("pending_approval");
    expect(resolveServer(server("x", "project"), context({ approvals: { approved: new Set(["x"]), rejected: new Set() } })).outcome).toBe("load");
    expect(resolveServer(server("x", "project"), context({ approvals: { approved: new Set(), rejected: new Set(["x"]) } })).outcome).toBe("rejected");
    expect(resolveServer(server("x", "project"), context({ scopeSettings: { enabledJsonServers: [], disabledJsonServers: ["x"], enableAllProject: false } })).outcome).toBe("skipped");
  });

  test("a user-scope server never needs project approval", () => {
    expect(resolveServer(server("x", "user"), context({})).outcome).toBe("load");
  });
});

describe("selectServers", () => {
  test("only loadable servers appear in the load list", () => {
    const discovery: DiscoveryResult = {
      servers: new Map([
        ["ok", server("ok", "user")],
        ["pending", server("pending", "project")],
        ["blocked", server("blocked", "user")],
      ]),
      errors: [],
      projectServers: new Set(["pending"]),
    };
    const ctx = context({ denied: new Set(["blocked"]) });
    const report = selectServers(discovery, ctx);
    expect(report.load.map((item) => item.name)).toEqual(["ok"]);
    expect(report.results.map((result) => result.outcome).sort()).toEqual(["denied", "load", "pending_approval"]);
  });
});

describe("configuration helpers", () => {
  test("readPolicySettings reads the allow and deny lists", () => {
    const parsed = readPolicySettings({ DANACO_CODE_CLI_PROGRAMS_ALLOWED_SERVERS: "a,b", DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "c" });
    expect(parsed).toEqual({ allowed: ["a", "b"], denied: ["c"] });
  });

  test("buildPolicyContext combines policy lists with the approval snapshot", () => {
    const store = memoryApprovalStore({ "/p": { approved: ["srv"], rejected: [] } });
    const ctx = buildPolicyContext({ DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "bad" }, store, "/p", ["mgr"]);
    expect([...ctx.denied]).toEqual(["bad"]);
    expect([...ctx.managed]).toEqual(["mgr"]);
    expect([...ctx.approvals.approved]).toEqual(["srv"]);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
