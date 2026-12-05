// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/programs/config-discovery.test.ts
// Responsibility:   Testy wyszukiwania i parsowania konfiguracji serwerów MCP: typy transportu, scalanie zakresów oraz oznaczanie serwerów projektu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import {
  discoverServers,
  parseServerSpec,
  parseServers,
  projectConfigName,
  projectConfigPath,
} from "@danaco-code-cli/engine/programs/config-discovery.ts";
import type { ConfigFs, ScopeInput } from "@danaco-code-cli/engine/programs/config-discovery.ts";

function memoryFs(files: Record<string, string>): ConfigFs {
  return { readText: (path) => files[path] };
}

describe("parseServerSpec", () => {
  test("an entry without a type is parsed as stdio with args, env and cwd", () => {
    const parsed = parseServerSpec({ command: "node", args: ["x", 1], env: { A: "1", B: 2 }, cwd: "/w" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toEqual({ kind: "stdio", command: "node", args: ["x"], env: { A: "1" }, cwd: "/w" });
  });

  test("a network entry keeps its kind, url and string headers", () => {
    const parsed = parseServerSpec({ type: "http", url: "https://h/mcp", headers: { Authorization: "Bearer x", N: 3 } });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toEqual({ kind: "http", url: "https://h/mcp", headers: { Authorization: "Bearer x" } });
  });

  test("sdk and proxy entries require their identifier fields", () => {
    expect(parseServerSpec({ type: "sdk", serverId: "inproc" }).ok).toBe(true);
    expect(parseServerSpec({ type: "proxy", url: "https://p" }).ok).toBe(true);
    expect(parseServerSpec({ type: "sdk" }).ok).toBe(false);
    expect(parseServerSpec({ type: "proxy" }).ok).toBe(false);
  });

  test("a missing command, unknown type or non-object entry is rejected", () => {
    expect(parseServerSpec({ args: [] }).ok).toBe(false);
    expect(parseServerSpec({ type: "unsupported-type", url: "x" }).ok).toBe(false);
    expect(parseServerSpec({ type: 7 }).ok).toBe(false);
    expect(parseServerSpec("nope").ok).toBe(false);
  });

  test("a stdio entry with an empty command string is rejected", () => {
    expect(parseServerSpec({ command: "" }).ok).toBe(false);
  });
});

describe("parseServers", () => {
  test("valid servers are collected and invalid ones become errors", () => {
    const raw = { mcpServers: { good: { command: "a" }, bad: { type: "http" } } };
    const result = parseServers(raw, "project");
    expect(result.servers.map((server) => server.name)).toEqual(["good"]);
    expect(result.errors.map((issue) => issue.name)).toEqual(["bad"]);
    expect(result.errors[0]?.scope).toBe("project");
  });

  test("a raw object without mcpServers is treated as the section itself", () => {
    const result = parseServers({ direct: { command: "a" } }, "user");
    expect(result.servers.map((server) => server.name)).toEqual(["direct"]);
  });
});

describe("discoverServers", () => {
  const env = {} as Record<string, string | undefined>;

  test("lower scopes override higher ones and project origin is recorded", () => {
    const scopes: ScopeInput[] = [
      { scope: "user", servers: { a: { command: "user-a" }, shared: { command: "user-shared" } } },
      { scope: "project", servers: { b: { command: "proj-b" }, shared: { command: "proj-shared" } } },
      { scope: "local", servers: { shared: { command: "local-shared" } } },
    ];
    const result = discoverServers({ cwd: "/w", env, scopes });
    expect(result.servers.get("a")?.scope).toBe("user");
    expect(result.servers.get("b")?.scope).toBe("project");
    const shared = result.servers.get("shared");
    expect(shared?.scope).toBe("local");
    expect(shared?.spec).toMatchObject({ command: "local-shared" });
    expect([...result.projectServers]).toEqual(["b"]);
  });

  test("a project server overridden by a local entry is no longer a project server", () => {
    const scopes: ScopeInput[] = [
      { scope: "project", servers: { only: { command: "p" } } },
      { scope: "local", servers: { only: { command: "l" } } },
    ];
    const result = discoverServers({ cwd: "/w", env, scopes });
    expect(result.servers.get("only")?.scope).toBe("local");
    expect([...result.projectServers]).toEqual([]);
  });

  test("a project entry overrides a user entry of the same name and still needs approval", () => {
    const scopes: ScopeInput[] = [
      { scope: "user", servers: { only: { command: "u" } } },
      { scope: "project", servers: { only: { command: "p" } } },
    ];
    const result = discoverServers({ cwd: "/w", env, scopes });
    expect(result.servers.get("only")?.scope).toBe("project");
    expect([...result.projectServers]).toEqual(["only"]);
  });

  test("the default scopes read the user config file and the project .mcp.json", () => {
    const fs = memoryFs({
      "/cfg/user.json": JSON.stringify({ mcpServers: { u: { command: "a" } } }),
      "/w/.mcp.json": JSON.stringify({ mcpServers: { p: { type: "sse", url: "https://s" } } }),
    });
    const result = discoverServers({ cwd: "/w", env: { DANACO_CODE_CLI_PROGRAMS_CONFIG: "/cfg/user.json" }, fs });
    expect(result.servers.get("u")?.scope).toBe("user");
    expect(result.servers.get("p")?.scope).toBe("project");
    expect(result.servers.get("p")?.spec.kind).toBe("sse");
  });

  test("a scope whose content is not an object yields no servers", () => {
    const result = discoverServers({ cwd: "/w", env, scopes: [{ scope: "user", servers: [] }] });
    expect(result.servers.size).toBe(0);
  });

  test("a missing project file is simply skipped", () => {
    const result = discoverServers({ cwd: "/nowhere-xyz", env, fs: memoryFs({}) });
    expect(result.servers.size).toBe(0);
    expect(result.errors).toEqual([]);
  });

  test("a config file that is not valid JSON produces a scope error", () => {
    const fs = memoryFs({ "/w/.mcp.json": "{ not json" });
    const result = discoverServers({ cwd: "/w", env, fs });
    expect(result.errors.some((issue) => issue.scope === "project")).toBe(true);
    expect(result.servers.size).toBe(0);
  });

  test("the project config name and path follow the configured key", () => {
    expect(projectConfigName({})).toBe(".mcp.json");
    expect(projectConfigName({ DANACO_CODE_CLI_PROGRAMS_PROJECT_CONFIG_NAME: "servers.json" })).toBe("servers.json");
    expect(projectConfigPath("/root", {})).toBe("/admin/.mcp.json");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
