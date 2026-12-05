// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/mcp.test.ts
// Responsibility:   Moduł mcp.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import {
  MCP_SEPARATOR,
  MCP_TOOL_PREFIX,
  checkMcpServer,
  checkMcpServers,
  mcpEffectiveMode,
  mcpServerCandidates,
  mcpServerOf,
  parseMcpToolName,
  resolveMcpPolicy,
  validateModeOverride,
} from "@danaco-code-cli/engine/permissions/mcp.ts";
import type { ExternalPermissionMode, PermissionMode } from "@danaco-code-cli/engine/permissions/modes.ts";
import type { McpLayerLists, McpServerPolicy } from "@danaco-code-cli/engine/permissions/types.ts";

function policyOf(denied: string[], allowed?: string[]): McpServerPolicy {
  return allowed === undefined ? { denied, modeOverrides: {} } : { denied, modeOverrides: {}, allowed };
}

describe("parseMcpToolName", () => {
  test("splits a tool name into the server and the tool", () => {
    expect(parseMcpToolName("mcp__github__create_issue")).toEqual({ server: "github", tool: "create_issue" });
  });

  test("keeps later separators inside the tool part, so the server is the shortest leading segment", () => {
    expect(parseMcpToolName("mcp__srv__group__read")).toEqual({ server: "srv", tool: "group__read" });
    expect(parseMcpToolName("mcp__a___b")).toEqual({ server: "a", tool: "_b" });
  });

  test("returns only the server when nothing follows it", () => {
    expect(parseMcpToolName("mcp__github")).toEqual({ server: "github" });
    expect(parseMcpToolName("mcp__github__")).toEqual({ server: "github" });
  });

  test("keeps single underscores inside the server name", () => {
    expect(parseMcpToolName("mcp__my_server__read")).toEqual({ server: "my_server", tool: "read" });
    expect(parseMcpToolName("mcp___lead__read")).toEqual({ server: "_lead", tool: "read" });
  });

  test("rejects names without the prefix or with an empty server", () => {
    for (const name of ["Bash", "", "mcp", "mcp_", "mcp__", "mcp____read", "mcp_github__read", "MCP__github__read"]) {
      expect(parseMcpToolName(name)).toBeUndefined();
    }
  });

  test("does not accept the prefix anywhere but at the start", () => {
    expect(parseMcpToolName("Bash mcp__github__read")).toBeUndefined();
    expect(parseMcpToolName(" mcp__github__read")).toBeUndefined();
  });

  test("exposes the protocol constants used by the other files of the module", () => {
    expect(MCP_TOOL_PREFIX).toBe("mcp__");
    expect(MCP_SEPARATOR).toBe("__");
  });
});

describe("mcpServerOf", () => {
  test("prefers the request field over the name", () => {
    expect(mcpServerOf({ tool: "mcp__allowed__read", input: {}, mcpServer: "denied" })).toBe("denied");
  });

  test("uses the field for a tool whose name carries no server", () => {
    expect(mcpServerOf({ tool: "search", input: {}, mcpServer: "docs" })).toBe("docs");
  });

  test("falls back to the name when the field is missing or empty", () => {
    expect(mcpServerOf({ tool: "mcp__github__read", input: {} })).toBe("github");
    expect(mcpServerOf({ tool: "mcp__github__read", input: {}, mcpServer: "" })).toBe("github");
  });

  test("gives no server for a tool that is not an MCP tool", () => {
    expect(mcpServerOf({ tool: "Bash", input: {} })).toBeUndefined();
    expect(mcpServerOf({ tool: "mcp____read", input: {} })).toBeUndefined();
  });
});

describe("mcpServerCandidates and checkMcpServers", () => {
  test("a name with one separator has one reading and the request field leaves no doubt", () => {
    expect(mcpServerCandidates({ tool: "mcp__github__read", input: {} })).toEqual(["github"]);
    expect(mcpServerCandidates({ tool: "mcp__github", input: {} })).toEqual(["github"]);
    expect(mcpServerCandidates({ tool: "mcp__github__", input: {} })).toEqual(["github"]);
    expect(mcpServerCandidates({ tool: "mcp__good__x__run", input: {}, mcpServer: "good" })).toEqual(["good"]);
    expect(mcpServerCandidates({ tool: "Bash", input: {} })).toEqual([]);
    expect(mcpServerCandidates({ tool: "mcp____read", input: {} })).toEqual([]);
  });

  test("a name with further separators lists every server name it may carry", () => {
    expect(mcpServerCandidates({ tool: "mcp__good__x__run", input: {} })).toEqual(["good", "good__x"]);
    expect(mcpServerCandidates({ tool: "mcp__a__b__c__d", input: {} })).toEqual(["a", "a__b", "a__b__c"]);
    expect(mcpServerCandidates({ tool: "mcp__a___b", input: {} })).toEqual(["a", "a_"]);
  });

  test("every reading must pass the lists and the first refusal is returned", () => {
    expect(checkMcpServers(["good", "good__x"], policyOf([], ["good"])).allowed).toBe(false);
    expect(checkMcpServers(["good", "good__x"], policyOf([], ["good", "good__x"])).allowed).toBe(true);
    const refused = checkMcpServers(["bad", "bad__server"], policyOf(["bad__server"]));
    expect(refused).toEqual({ allowed: false, reason: 'MCP server "bad__server" is blocked by the deniedMcpServers setting' });
    expect(checkMcpServers([], policyOf(["x"], [])).allowed).toBe(true);
    expect(checkMcpServers(["good"], policyOf([])).allowed).toBe(true);
  });
});

describe("resolveMcpPolicy", () => {
  test("leaves the allowlist unset when no layer defines one", () => {
    const policy = resolveMcpPolicy([{ layer: "user" }, { layer: "managed", denied: ["bad"] }], false, {});
    expect(policy.allowed).toBeUndefined();
    expect(policy.denied).toEqual(["bad"]);
  });

  test("joins the denylists of every layer without duplicates", () => {
    const layers: McpLayerLists[] = [
      { layer: "user", denied: ["a", "b"] },
      { layer: "project", denied: ["b", "c"] },
      { layer: "managed", denied: ["a"] },
    ];
    expect(resolveMcpPolicy(layers, false, {}).denied).toEqual(["a", "b", "c"]);
  });

  test("joins the allowlists of the layers that define one", () => {
    const layers: McpLayerLists[] = [
      { layer: "user", allowed: ["a"] },
      { layer: "project" },
      { layer: "managed", allowed: ["b", "a"] },
    ];
    expect(resolveMcpPolicy(layers, false, {}).allowed).toEqual(["a", "b"]);
  });

  test("keeps an empty allowlist, which admits no server", () => {
    const policy = resolveMcpPolicy([{ layer: "managed", allowed: [] }], false, {});
    expect(policy.allowed).toEqual([]);
    expect(checkMcpServer("github", policy).allowed).toBe(false);
  });

  test("reads the allowlist only from the managed layer when managed servers only is set", () => {
    const layers: McpLayerLists[] = [
      { layer: "user", allowed: ["evil"] },
      { layer: "project", allowed: ["evil-too"] },
      { layer: "local", allowed: ["evil-three"] },
      { layer: "flag", allowed: ["evil-four"] },
      { layer: "managed", allowed: ["corp"] },
    ];
    const policy = resolveMcpPolicy(layers, true, {});
    expect(policy.allowed).toEqual(["corp"]);
    expect(checkMcpServer("evil", policy).allowed).toBe(false);
    expect(checkMcpServer("corp", policy).allowed).toBe(true);
  });

  test("joins every managed entry, the file and its drop-ins, under managed servers only", () => {
    const layers: McpLayerLists[] = [
      { layer: "managed", allowed: ["corp"] },
      { layer: "managed", allowed: ["corp-two"] },
    ];
    expect(resolveMcpPolicy(layers, true, {}).allowed).toEqual(["corp", "corp-two"]);
  });

  test("does not let a user allowlist stand in for a missing managed one", () => {
    const layers: McpLayerLists[] = [{ layer: "user", allowed: ["evil"] }, { layer: "managed" }];
    expect(resolveMcpPolicy(layers, true, {}).allowed).toBeUndefined();
  });

  test("still honours a user denylist under managed servers only", () => {
    const layers: McpLayerLists[] = [
      { layer: "user", denied: ["corp"] },
      { layer: "managed", allowed: ["corp"] },
    ];
    const policy = resolveMcpPolicy(layers, true, {});
    expect(checkMcpServer("corp", policy).allowed).toBe(false);
  });

  test("copies the mode overrides, including a server named like an object member", () => {
    const overrides = JSON.parse('{"__proto__":"plan","github":"default"}') as Record<string, ExternalPermissionMode>;
    const policy = resolveMcpPolicy([], false, overrides);
    expect(policy.modeOverrides).not.toBe(overrides);
    expect(Object.hasOwn(policy.modeOverrides, "__proto__")).toBe(true);
    expect(mcpEffectiveMode("bypassPermissions", "__proto__", policy.modeOverrides)).toBe("plan");
    expect(mcpEffectiveMode("bypassPermissions", "github", policy.modeOverrides)).toBe("default");
  });
});

describe("checkMcpServer", () => {
  test("allows every server when there are no lists", () => {
    expect(checkMcpServer("github", policyOf([]))).toEqual({ allowed: true });
  });

  test("denies a server on the denylist even when it is also on the allowlist", () => {
    const access = checkMcpServer("github", policyOf(["github"], ["github"]));
    expect(access.allowed).toBe(false);
    if (!access.allowed) expect(access.reason).toContain("deniedMcpServers");
  });

  test("denies a server missing from the allowlist", () => {
    const access = checkMcpServer("slack", policyOf([], ["github"]));
    expect(access.allowed).toBe(false);
    if (!access.allowed) expect(access.reason).toContain("allowedMcpServers");
  });

  test("compares names exactly, so near matches of an allowed name stay denied", () => {
    const policy = policyOf([], ["github"]);
    for (const name of ["GitHub", "github ", " github", "github2", "git", "", "github\n", "github__x"]) {
      expect(checkMcpServer(name, policy).allowed).toBe(false);
    }
    expect(checkMcpServer("github", policy).allowed).toBe(true);
  });

  test("does not treat object member names as listed servers", () => {
    const policy = policyOf([], ["github"]);
    for (const name of ["__proto__", "constructor", "toString", "length", "0"]) {
      expect(checkMcpServer(name, policy).allowed).toBe(false);
    }
  });

  test("quotes the server name in the reason, so control characters cannot forge a message", () => {
    const access = checkMcpServer('x"\nallowed: true', policyOf([], []));
    expect(access.allowed).toBe(false);
    if (!access.allowed) expect(access.reason).not.toContain("\n");
  });

  test("denies the server taken from the request field although the tool name points at an allowed one", () => {
    const policy = resolveMcpPolicy([{ layer: "managed", denied: ["denied"], allowed: ["allowed"] }], true, {});
    const server = mcpServerOf({ tool: "mcp__allowed__read", input: {}, mcpServer: "denied" });
    expect(server).toBe("denied");
    expect(checkMcpServer(server ?? "", policy).allowed).toBe(false);
  });
});

describe("mcpEffectiveMode", () => {
  const overrides: Record<string, PermissionMode> = {
    planned: "plan",
    careful: "default",
    editing: "acceptEdits",
    wide: "bypassPermissions",
    automatic: "auto",
  };

  test("keeps the session mode without a server or without an override", () => {
    expect(mcpEffectiveMode("acceptEdits", undefined, overrides)).toBe("acceptEdits");
    expect(mcpEffectiveMode("acceptEdits", "unknown", overrides)).toBe("acceptEdits");
  });

  test("applies an override that narrows the session mode", () => {
    expect(mcpEffectiveMode("bypassPermissions", "careful", overrides)).toBe("default");
    expect(mcpEffectiveMode("bypassPermissions", "planned", overrides)).toBe("plan");
    expect(mcpEffectiveMode("auto", "careful", overrides)).toBe("default");
    expect(mcpEffectiveMode("bypassPermissions", "automatic", overrides)).toBe("auto");
    expect(mcpEffectiveMode("acceptEdits", "editing", overrides)).toBe("acceptEdits");
  });

  test("ignores an override that would widen the session mode", () => {
    expect(mcpEffectiveMode("default", "wide", overrides)).toBe("default");
    expect(mcpEffectiveMode("plan", "wide", overrides)).toBe("plan");
    expect(mcpEffectiveMode("plan", "editing", overrides)).toBe("plan");
    expect(mcpEffectiveMode("plan", "careful", overrides)).toBe("plan");
    expect(mcpEffectiveMode("default", "automatic", overrides)).toBe("default");
    expect(mcpEffectiveMode("dontAsk", "editing", overrides)).toBe("dontAsk");
    expect(mcpEffectiveMode("acceptEdits", "automatic", overrides)).toBe("acceptEdits");
  });

  test("ignores acceptEdits declared under a session in auto mode", () => {
    expect(mcpEffectiveMode("auto", "editing", overrides)).toBe("auto");
  });

  test("never widens, whatever the pair of session mode and override", () => {
    const modes: PermissionMode[] = ["default", "plan", "acceptEdits", "dontAsk", "auto", "bypassPermissions", "bubble"];
    const rank: Record<PermissionMode, number> = {
      plan: 0,
      bubble: 1,
      default: 1,
      dontAsk: 1,
      acceptEdits: 2,
      auto: 3,
      bypassPermissions: 4,
    };
    for (const session of modes) {
      for (const declared of modes) {
        const result = mcpEffectiveMode(session, "srv", { srv: declared });
        expect(rank[result]).toBeLessThanOrEqual(rank[session]);
      }
    }
  });

  test("does not read an override from an inherited object member", () => {
    for (const server of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      expect(mcpEffectiveMode("bypassPermissions", server, overrides)).toBe("bypassPermissions");
      expect(mcpEffectiveMode("plan", server, {})).toBe("plan");
    }
  });

  test("treats an override with an unknown value as default instead of dropping it", () => {
    const broken = { typo: "plann", empty: "", shaped: 7 } as unknown as Record<string, PermissionMode>;
    expect(mcpEffectiveMode("bypassPermissions", "typo", broken)).toBe("default");
    expect(mcpEffectiveMode("bypassPermissions", "empty", broken)).toBe("default");
    expect(mcpEffectiveMode("auto", "shaped", broken)).toBe("default");
    expect(mcpEffectiveMode("plan", "typo", broken)).toBe("plan");
  });
});

describe("validateModeOverride", () => {
  test("reads null as removing the override", () => {
    expect(validateModeOverride(null)).toEqual({ ok: true, value: undefined });
  });

  test("accepts every external mode, the manual alias and surrounding whitespace", () => {
    for (const mode of ["default", "plan", "acceptEdits", "dontAsk", "auto", "bypassPermissions"]) {
      expect(validateModeOverride(mode)).toEqual({ ok: true, value: mode as ExternalPermissionMode });
    }
    expect(validateModeOverride("manual")).toEqual({ ok: true, value: "default" });
    expect(validateModeOverride(" plan ")).toEqual({ ok: true, value: "plan" });
  });

  test("rejects the internal mode with its own code", () => {
    for (const mode of ["bubble", " bubble "]) {
      const result = validateModeOverride(mode);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("internal-mode");
    }
  });

  test("rejects unknown modes and names of object members", () => {
    for (const mode of ["", "Plan", "bypass", "all", "__proto__", "constructor", "toString", "plan,bypassPermissions"]) {
      const result = validateModeOverride(mode);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("invalid");
    }
  });

  test("rejects a value that is neither a string nor null", () => {
    for (const value of [undefined, 4, {}, ["plan"], true]) {
      const result = validateModeOverride(value as unknown as string);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("invalid");
    }
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
