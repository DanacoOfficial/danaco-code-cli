// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/cli-async.test.ts
// Responsibility:   Testy poleceń asynchronicznych `mcp serve`, `mcp login` i `mcp logout`.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Clock } from "@danaco-code-cli/shared/index.ts";
import { ToolRegistry } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";
import { markdown, viewModel } from "@danaco-code-cli/engine/view/index.ts";
import { runMcpCommandAsync } from "@danaco-code-cli/engine/programs/cli.ts";
import type { McpAsyncRuntime, McpCliDeps } from "@danaco-code-cli/engine/programs/cli.ts";
import { memoryApprovalStore } from "@danaco-code-cli/engine/programs/scopes.ts";
import { memoryTokenStore } from "@danaco-code-cli/engine/programs/oauth.ts";
import type { CallbackPort } from "@danaco-code-cli/engine/programs/oauth.ts";
import type { HttpResponsePort, NetworkPort } from "@danaco-code-cli/engine/programs/transport-types.ts";

const clock: Clock = { now: () => 5000, monotonicNow: () => 5000, setTimeout: () => () => undefined };

function deps(files: Record<string, string>): McpCliDeps {
  return {
    env: {},
    cwd: "/w",
    fs: { readText: (path) => files[path] },
    writeText: () => ok(undefined),
    approvals: memoryApprovalStore(),
    configPathForScope: () => "/w/.mcp.json",
  };
}

const files = {
  "/w/.mcp.json": JSON.stringify({ mcpServers: { web: { type: "http", url: "https://mcp.example/mcp" }, local: { command: "node", args: [] } } }),
};

function reply(status: number, body: string): HttpResponsePort {
  return { status, header: () => undefined, text: async () => body, stream: () => undefined };
}

const net: NetworkPort = {
  fetch: async (url) => {
    if (url === "https://mcp.example/.well-known/oauth-protected-resource/mcp") return reply(404, "");
    if (url === "https://mcp.example/.well-known/oauth-protected-resource") return reply(404, "");
    if (url === "https://mcp.example/.well-known/oauth-authorization-server")
      return reply(200, JSON.stringify({ authorization_endpoint: "https://mcp.example/authorize", token_endpoint: "https://mcp.example/token" }));
    if (url === "https://mcp.example/token") return reply(200, JSON.stringify({ access_token: "tok", refresh_token: "rt" }));
    return reply(404, "");
  },
  connectWebSocket: async () => err({ code: "network", message: "unused" }),
};

const callback: CallbackPort = {
  listen: async () => ok({ redirectUri: "http://127.0.0.1:1/callback", waitForCode: async () => ok("code"), close: () => undefined }),
};

function oauthRuntime(): McpAsyncRuntime {
  return {
    oauth: {
      network: net,
      clock,
      options: { store: memoryTokenStore(), config: { callbackPort: 0, clientMetadataUrl: "https://client.example/m.json", tokenStorePath: "/unused" }, interactive: { callback, random: (n) => new Uint8Array(n).fill(3) } },
    },
  };
}

describe("mcp login and logout", () => {
  test("login stores a token and returns a redacted image; logout removes it", async () => {
    const runtime = oauthRuntime();
    const login = await runMcpCommandAsync(["login", "web"], deps(files), runtime);
    expect(login.code).toBe(0);
    expect(JSON.stringify(login.data)).not.toContain("tok\"");
    expect(runtime.oauth?.options.store.get("web")?.accessToken).toBe("tok");
    const logout = await runMcpCommandAsync(["logout", "web"], deps(files), runtime);
    expect(logout.code).toBe(0);
    expect(runtime.oauth?.options.store.get("web")).toBeUndefined();
  });

  test("fails for missing arguments, unknown or non-OAuth servers and a missing runtime", async () => {
    const runtime = oauthRuntime();
    for (const sub of ["login", "logout"]) {
      expect((await runMcpCommandAsync([sub], deps(files), runtime)).code).toBe(1);
      expect((await runMcpCommandAsync([sub, "ghost"], deps(files), runtime)).code).toBe(1);
      expect((await runMcpCommandAsync([sub, "local"], deps(files), runtime)).code).toBe(1);
      expect((await runMcpCommandAsync([sub, "web"], deps(files), {})).code).toBe(1);
    }
  });

  test("login reports an OAuth failure", async () => {
    const runtime = oauthRuntime();
    if (runtime.oauth !== undefined) runtime.oauth.network = { ...net, fetch: async () => reply(404, "") };
    const result = await runMcpCommandAsync(["login", "web"], deps(files), runtime);
    expect(result.code).toBe(1);
    expect(result.lines[0]).toContain("protocol");
  });
});

describe("mcp serve", () => {
  function serveRuntime(lines: string[], out: string[]): McpAsyncRuntime {
    const registry = new ToolRegistry();
    registry.register({
      name: "writer",
      description: "writes",
      inputSchema: { type: "object", properties: {} },
      sideEffects: "write",
      run: async (_input, context) => {
        const decision = await context.permission({ tool: "writer", sideEffects: "write", input: {} });
        return { view: viewModel(markdown("v")), text: decision.behavior, isError: decision.behavior !== "allow" };
      },
    });
    async function* input(): AsyncIterable<string> {
      yield lines.join("\n") + "\n";
    }
    return {
      serve: {
        options: { registry, createContext: () => ({ permission: async () => ({ behavior: "allow" as const }) }) as unknown as ToolContext, serverInfo: { name: "n", version: "1" }, protocolVersion: "2025-06-18" },
        io: { input: input(), write: (line) => out.push(line) },
      },
    };
  }

  const call = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "writer", arguments: {} } });
  const init = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" });

  test("allows only reading by default and allows the effects named by --allow", async () => {
    const denied: string[] = [];
    const first = await runMcpCommandAsync(["serve"], deps(files), serveRuntime([init, call], denied));
    expect(first).toMatchObject({ code: 0, data: { handled: 2, allowed: ["read"] } });
    expect(denied.some((line) => line.includes('"isError":true'))).toBe(true);
    const allowed: string[] = [];
    const second = await runMcpCommandAsync(["serve", "--allow", "write,read"], deps(files), serveRuntime([init, call], allowed));
    expect(second.data).toMatchObject({ allowed: ["write", "read"] });
    expect(allowed.some((line) => line.includes('"text":"allow"'))).toBe(true);
  });

  test("takes the allowed side effects from DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW and lets --allow override them", async () => {
    const withEnv = (value: string): McpCliDeps => ({ ...deps(files), env: { DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW: value } });
    const configured: string[] = [];
    const first = await runMcpCommandAsync(["serve"], withEnv("read, write"), serveRuntime([init, call], configured));
    expect(first.data).toMatchObject({ allowed: ["read", "write"] });
    expect(configured.some((line) => line.includes('"text":"allow"'))).toBe(true);
    const none = await runMcpCommandAsync(["serve"], withEnv("none"), serveRuntime([init, call], []));
    expect(none.data).toMatchObject({ allowed: [] });
    const overridden = await runMcpCommandAsync(["serve", "--allow", "read"], withEnv("read,write"), serveRuntime([init, call], []));
    expect(overridden.data).toMatchObject({ allowed: ["read"] });
    const invalid = await runMcpCommandAsync(["serve"], withEnv("read,root"), serveRuntime([], []));
    expect(invalid).toMatchObject({ code: 1 });
    expect(invalid.lines[0]).toContain("DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW");
  });

  test("rejects an unknown --allow value and a missing runtime", async () => {
    expect((await runMcpCommandAsync(["serve", "--allow", "root"], deps(files), serveRuntime([], []))).code).toBe(1);
    expect((await runMcpCommandAsync(["serve"], deps(files), {})).code).toBe(1);
  });

  test("other subcommands fall through to the synchronous commands", async () => {
    expect((await runMcpCommandAsync(["list"], deps(files), {})).code).toBe(0);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
