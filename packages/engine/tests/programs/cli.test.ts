// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/cli.test.ts
// Responsibility:   Testy poleceń `mcp`: add, add-json, remove, list, get, reset-project-choices, serve oraz parsowanie argumentów i rozwiązywanie ścieżek zakresów. System plików i zatwierdzenia to mocki.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ok } from "@danaco-code-cli/shared/index.ts";
import { defaultConfigPathForScope, defaultMcpCliDeps, parseArgs, runMcpCommand } from "@danaco-code-cli/engine/programs/cli.ts";
import type { McpCliDeps } from "@danaco-code-cli/engine/programs/cli.ts";
import { memoryApprovalStore } from "@danaco-code-cli/engine/programs/scopes.ts";
import type { ApprovalStore } from "@danaco-code-cli/engine/programs/scopes.ts";
import type { ServerScope } from "@danaco-code-cli/engine/programs/config-discovery.ts";

const PROJECT = "/w/.mcp.json";
const USER = "/cfg/user.json";

function makeDeps(files: Record<string, string>, env: Record<string, string | undefined> = {}): { deps: McpCliDeps; files: Record<string, string>; store: ApprovalStore } {
  const store = memoryApprovalStore();
  const deps: McpCliDeps = {
    env,
    cwd: "/w",
    fs: { readText: (path) => files[path] },
    writeText: (path, content) => {
      files[path] = content;
      return ok(undefined);
    },
    approvals: store,
    configPathForScope: (scope: ServerScope) => (scope === "user" ? USER : scope === "local" ? "/w/local.json" : PROJECT),
  };
  return { deps, files, store };
}

function servers(files: Record<string, string>, path: string): Record<string, unknown> {
  const parsed = JSON.parse(files[path] ?? "{}") as { mcpServers?: Record<string, unknown> };
  return parsed.mcpServers ?? {};
}

describe("mcp add", () => {
  test("writes an stdio entry to the project config", () => {
    const { deps, files } = makeDeps({});
    const result = runMcpCommand(["add", "srv", "node", "server.js"], deps);
    expect(result.code).toBe(0);
    expect(servers(files, PROJECT)["srv"]).toEqual({ command: "node", args: ["server.js"] });
  });

  test("writes a network entry with a header", () => {
    const { deps, files } = makeDeps({});
    const result = runMcpCommand(["add", "web", "https://h/mcp", "--type", "http", "--header", "Authorization: Bearer x"], deps);
    expect(result.code).toBe(0);
    expect(servers(files, PROJECT)["web"]).toEqual({ type: "http", url: "https://h/mcp", headers: { Authorization: "Bearer x" } });
  });

  test("rejects an entry that fails validation", () => {
    const { deps, files } = makeDeps({});
    expect(runMcpCommand(["add", "bad"], deps).code).toBe(1);
    expect(files[PROJECT]).toBeUndefined();
  });

  test("a missing name fails", () => {
    expect(runMcpCommand(["add"], makeDeps({}).deps).code).toBe(1);
  });

  test("an existing config that is not valid JSON blocks the write", () => {
    const { deps, files } = makeDeps({ [PROJECT]: "{ not json" });
    const result = runMcpCommand(["add", "srv", "node"], deps);
    expect(result.code).toBe(1);
    expect(files[PROJECT]).toBe("{ not json");
  });

  test("honours the requested scope", () => {
    const { deps, files } = makeDeps({});
    runMcpCommand(["add", "u", "node", "--scope", "user"], deps);
    expect(servers(files, USER)["u"]).toBeDefined();
    expect(files[PROJECT]).toBeUndefined();
  });
});

describe("mcp add-json", () => {
  test("parses a JSON entry and stores it", () => {
    const { deps, files } = makeDeps({});
    const result = runMcpCommand(["add-json", "srv", JSON.stringify({ type: "sse", url: "https://s" })], deps);
    expect(result.code).toBe(0);
    expect(servers(files, PROJECT)["srv"]).toEqual({ type: "sse", url: "https://s" });
  });

  test("empty, invalid and non-object JSON all fail", () => {
    const { deps } = makeDeps({});
    expect(runMcpCommand(["add-json", "srv", ""], deps).code).toBe(1);
    expect(runMcpCommand(["add-json", "srv", "{bad"], deps).code).toBe(1);
    expect(runMcpCommand(["add-json", "srv", "42"], deps).code).toBe(1);
    expect(runMcpCommand(["add-json"], deps).code).toBe(1);
  });
});

describe("mcp remove", () => {
  test("removes an existing entry and reports a missing one", () => {
    const files = { [PROJECT]: JSON.stringify({ mcpServers: { srv: { command: "a" } } }) };
    const { deps } = makeDeps(files);
    const removed = runMcpCommand(["remove", "srv"], deps);
    expect(removed.code).toBe(0);
    expect(servers(files, PROJECT)["srv"]).toBeUndefined();
    const again = runMcpCommand(["remove", "srv"], deps);
    expect(again.code).toBe(0);
    expect(again.lines[0]).toContain("No MCP server");
  });

  test("a name inherited from the object prototype is reported as missing and leaves the config untouched", () => {
    const original = JSON.stringify({ mcpServers: { srv: { command: "a" } } });
    const files = { [PROJECT]: original };
    const { deps } = makeDeps(files);
    const result = runMcpCommand(["remove", "toString"], deps);
    expect(result.code).toBe(0);
    expect(result.lines[0]).toContain("No MCP server");
    expect(files[PROJECT]).toBe(original);
  });

  test("a config file holding a JSON array is rejected as not a JSON object", () => {
    const { deps, files } = makeDeps({ [PROJECT]: "[]" });
    const removed = runMcpCommand(["remove", "srv"], deps);
    expect(removed.code).toBe(1);
    expect(removed.lines.join("\n")).toContain("is not a JSON object");
    const added = runMcpCommand(["add", "srv", "node"], deps);
    expect(added.code).toBe(1);
    expect(added.lines.join("\n")).toContain("is not a JSON object");
    expect(files[PROJECT]).toBe("[]");
  });
});

describe("mcp list and get", () => {
  function populated(): { deps: McpCliDeps } {
    const files = {
      [USER]: JSON.stringify({ mcpServers: { u: { command: "a" } } }),
      [PROJECT]: JSON.stringify({ mcpServers: { p: { command: "b" } } }),
    };
    return makeDeps(files, { DANACO_CODE_CLI_PROGRAMS_CONFIG: USER });
  }

  test("list shows each server with its scope and policy outcome", () => {
    const result = runMcpCommand(["list"], populated().deps);
    expect(result.code).toBe(0);
    const text = result.lines.join("\n");
    expect(text).toContain("u\tuser\tstdio\tload");
    expect(text).toContain("p\tproject\tstdio\tpending_approval");
  });

  test("get returns details for a known server and fails for an unknown one", () => {
    const { deps } = populated();
    const found = runMcpCommand(["get", "p"], deps);
    expect(found.code).toBe(0);
    expect(found.lines.join("\n")).toContain("status: pending_approval");
    expect(runMcpCommand(["get", "missing"], deps).code).toBe(1);
    expect(runMcpCommand(["get"], deps).code).toBe(1);
  });
});

describe("mcp reset-project-choices and serve", () => {
  test("reset clears the approval choices for the current project", () => {
    const { deps, store } = makeDeps({});
    store.approve("/w", "p");
    const result = runMcpCommand(["reset-project-choices"], deps);
    expect(result.code).toBe(0);
    expect([...store.snapshot("/w").approved]).toEqual([]);
  });

  test("serve returns a stdio serve descriptor", () => {
    const result = runMcpCommand(["serve"], makeDeps({}).deps);
    expect(result.code).toBe(0);
    expect(result.data).toMatchObject({ mode: "serve", transport: "stdio" });
  });

  test("an unknown subcommand fails", () => {
    expect(runMcpCommand(["frobnicate"], makeDeps({}).deps).code).toBe(1);
  });

  test("help and a missing subcommand print the usage with code 0", () => {
    for (const argv of [["--help"], ["-h"], ["help"], []]) {
      const result = runMcpCommand(argv, makeDeps({}).deps);
      expect(result.code).toBe(0);
      expect(result.lines[0]).toBe("Użycie: danaco-code mcp <podkomenda> [argumenty]");
    }
  });
});

describe("argument parsing and scope paths", () => {
  test("parseArgs separates positionals, scope, type and repeatable flags", () => {
    const parsed = parseArgs(["a", "--scope", "user", "--type", "http", "--env", "K=V", "--header", "H: 1", "b"]);
    expect(parsed.positionals).toEqual(["a", "b"]);
    expect(parsed.scope).toBe("user");
    expect(parsed.type).toBe("http");
    expect(parsed.env).toEqual(["K=V"]);
    expect(parsed.headers).toEqual(["H: 1"]);
  });

  test("defaultConfigPathForScope resolves each scope", () => {
    const resolve = defaultConfigPathForScope("/w", { DANACO_CODE_CLI_PROGRAMS_CONFIG: "/cfg/u.json" });
    expect(resolve("project")).toBe("/w/.mcp.json");
    expect(resolve("user")).toBe("/cfg/u.json");
    expect(resolve("local")).toBe("/w/.danaco/mcp.local.json");
  });
});

describe("default deps on a real filesystem", () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-cli-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("add writes the project .mcp.json through the default deps", () => {
    const deps = defaultMcpCliDeps({}, dir);
    const result = runMcpCommand(["add", "srv", "node", "server.js"], deps);
    expect(result.code).toBe(0);
    const written = JSON.parse(readFileSync(join(dir, ".mcp.json"), "utf8")) as { mcpServers: Record<string, unknown> };
    expect(written.mcpServers["srv"]).toEqual({ command: "node", args: ["server.js"] });
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
