// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plugins/loader.test.ts
// Responsibility:   Moduł loader.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createPluginHost, loadPlugins, registryMcp, toInitPlugin } from "@danaco-code-cli/engine/plugins/loader.ts";
import {
  collectPluginMcpServers,
  readPluginServers,
  substituteDeep,
  substituteTokens,
} from "@danaco-code-cli/engine/plugins/plugin-mcp.ts";
import { componentLayout } from "@danaco-code-cli/engine/plugins/manifest.ts";
import type { PluginFs } from "@danaco-code-cli/engine/plugins/manifest.ts";

function memFs(files: Record<string, string>): PluginFs {
  const dirs = new Set<string>();
  for (const path of Object.keys(files)) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  return {
    readFile(path) {
      const value = files[path];
      return value !== undefined ? { ok: true, value } : { ok: false, error: `ENOENT ${path}` };
    },
    isDirectory: (path) => dirs.has(path),
    isFile: (path) => Object.prototype.hasOwnProperty.call(files, path),
    listEntries(path) {
      const prefix = `${path}/`;
      const names = new Set<string>();
      for (const candidate of [...Object.keys(files), ...dirs]) {
        if (!candidate.startsWith(prefix)) continue;
        const name = candidate.slice(prefix.length).split("/")[0];
        if (name !== undefined && name !== "") names.add(name);
      }
      return [...names].sort();
    },
  };
}

function alphaTree(root: string): Record<string, string> {
  return {
    [`${root}/.danaco-plugin/plugin.json`]: JSON.stringify({
      name: "alpha",
      version: "1.0.0",
      mcpServers: { inline: { command: "${DANACO_PLUGIN_ROOT}/bin" } },
    }),
    [`${root}/skills/s1/SKILL.md`]: "---\nname: s1\n---\nbody",
    [`${root}/skills/empty/notes.txt`]: "x",
    [`${root}/hooks/hooks.json`]: JSON.stringify({ "tool.call": [{ name: "guard", command: "echo", matcher: "Bash" }], weird: [] }),
    [`${root}/hooks/bad.json`]: "{broken",
    [`${root}/commands/do.md`]: "run",
    [`${root}/agents/agent.md`]: "agent",
    [`${root}/.mcp.json`]: JSON.stringify({ mcpServers: { filesrv: { type: "http", url: "https://x" } } }),
  };
}

test("loadPlugins inventories the components of a valid plugin", () => {
  const fs = memFs(alphaTree("/ws/alpha"));
  const registry = loadPlugins({ sources: { pluginDirs: ["/ws/alpha"], containerDirs: [] }, fs });
  expect(registry.plugins).toHaveLength(1);
  const plugin = registry.byName("alpha");
  expect(plugin).toBeDefined();
  if (plugin === undefined) return;
  expect(plugin.components.skillDirs).toEqual(["/ws/alpha/skills/s1"]);
  expect(plugin.components.commandFiles).toEqual(["/ws/alpha/commands/do.md"]);
  expect(plugin.components.agentFiles).toEqual(["/ws/alpha/agents/agent.md"]);
  expect(plugin.components.hookSpecs.map((spec) => spec.name)).toEqual(["guard"]);
  expect(Object.keys(plugin.components.componentErrors)).toEqual(["hooks/bad.json"]);
  expect(Object.keys(plugin.components.mcpServers).sort()).toEqual(["filesrv", "inline"]);
});

test("loadPlugins records failures and disabled plugins separately", () => {
  const fs = memFs({
    ...alphaTree("/ws/alpha"),
    "/ws/cache/beta/.danaco-plugin/plugin.json": JSON.stringify({ name: "beta" }),
    "/ws/cache/broken/.danaco-plugin/plugin.json": "{bad",
  });
  const registry = loadPlugins({ sources: { pluginDirs: ["/ws/alpha"], containerDirs: ["/ws/cache"] }, enabled: [], fs });
  expect(registry.byName("alpha")).toBeDefined();
  expect(registry.disabled["beta"]).toContain("not listed");
  expect(registry.failures["/ws/cache/broken"]).toContain("parse");
});

test("a container plugin loads once it is enabled", () => {
  const fs = memFs({ "/ws/cache/beta/.danaco-plugin/plugin.json": JSON.stringify({ name: "beta" }) });
  const registry = loadPlugins({ sources: { pluginDirs: [], containerDirs: ["/ws/cache"] }, enabled: ["beta"], fs });
  expect(registry.list().map((plugin) => plugin.name)).toEqual(["beta"]);
});

test("a duplicate plugin name becomes a failure", () => {
  const fs = memFs({
    "/ws/one/.danaco-plugin/plugin.json": JSON.stringify({ name: "dup" }),
    "/ws/two/.danaco-plugin/plugin.json": JSON.stringify({ name: "dup" }),
  });
  const registry = loadPlugins({ sources: { pluginDirs: ["/ws/one", "/ws/two"], containerDirs: [] }, fs });
  expect(registry.plugins).toHaveLength(1);
  expect(registry.failures["/ws/two"]).toContain("duplicate");
});

test("createPluginHost reload returns a fresh registry", () => {
  const fs = memFs(alphaTree("/ws/alpha"));
  const host = createPluginHost({ sources: { pluginDirs: ["/ws/alpha"], containerDirs: [] }, fs });
  const first = host.registry();
  const reloaded = host.reload();
  expect(reloaded).not.toBe(first);
  expect(reloaded.list().map((plugin) => plugin.name)).toEqual(["alpha"]);
});

test("registryMcp and toInitPlugin expose plugin servers and init rows", () => {
  const fs = memFs(alphaTree("/ws/alpha"));
  const registry = loadPlugins({ sources: { pluginDirs: ["/ws/alpha"], containerDirs: [] }, fs });
  const collected = registryMcp(registry, "/project");
  expect(collected.servers["inline"]).toEqual({ command: "/ws/alpha/bin" });
  expect(collected.provenance["inline"]).toBe("alpha");
  const init = toInitPlugin(registry.plugins[0]!);
  expect(init).toEqual({ name: "alpha", path: "/ws/alpha", source: "dir", version: "1.0.0" });
});

test("substituteTokens replaces known tokens and keeps unknown ones", () => {
  const vars = { pluginRoot: "/root", projectDir: "/proj" };
  expect(substituteTokens("${DANACO_PLUGIN_ROOT}/a", vars)).toBe("/root/a");
  expect(substituteTokens("${OTHER_PROJECT_DIR}/b", vars)).toBe("${OTHER_PROJECT_DIR}/b");
  expect(substituteTokens("${UNKNOWN}", vars)).toBe("${UNKNOWN}");
  expect(substituteTokens("${constructor}/${toString}", vars)).toBe("${constructor}/${toString}");
});

test("substituteDeep walks arrays and objects", () => {
  const vars = { pluginRoot: "/r", projectDir: "/p" };
  const result = substituteDeep({ args: ["${DANACO_PLUGIN_ROOT}", 7], env: { D: "${DANACO_PROJECT_DIR}" } }, vars);
  expect(result).toEqual({ args: ["/r", 7], env: { D: "/p" } });
});

test("readPluginServers merges manifest over the file and tolerates a broken file", () => {
  const fs = memFs({
    "/p/.mcp.json": JSON.stringify({ mcpServers: { srv: { from: "file" }, other: { x: 1 } } }),
  });
  const layout = componentLayout({ name: "p" }, "/p");
  const merged = readPluginServers({ name: "p", mcpServers: { srv: { from: "manifest" } } }, layout, fs);
  expect(merged).toEqual({ srv: { from: "manifest" }, other: { x: 1 } });
  const broken = memFs({ "/p/.mcp.json": "{bad" });
  const fallback = readPluginServers({ name: "p", mcpServers: { only: { a: 1 } } }, layout, broken);
  expect(fallback).toEqual({ only: { a: 1 } });
});

test("a listed hook file that cannot be read is recorded as a component error", () => {
  const base = memFs({ "/ws/alpha/.danaco-plugin/plugin.json": JSON.stringify({ name: "alpha" }) });
  const fs: PluginFs = {
    ...base,
    isDirectory: (path) => path === "/ws/alpha/hooks" || base.isDirectory(path),
    listEntries: (path) => (path === "/ws/alpha/hooks" ? ["ghost.json"] : base.listEntries(path)),
    readFile: (path) => (path === "/ws/alpha/hooks/ghost.json" ? { ok: false, error: "EACCES" } : base.readFile(path)),
  };
  const registry = loadPlugins({ sources: { pluginDirs: ["/ws/alpha"], containerDirs: [] }, fs });
  expect(registry.byName("alpha")?.components.componentErrors["hooks/ghost.json"]).toBe("EACCES");
});

test("collectPluginMcpServers reports conflicts across plugins", () => {
  const collected = collectPluginMcpServers(
    [
      { name: "a", dir: "/a", servers: { shared: { command: "a" } } },
      { name: "b", dir: "/b", servers: { shared: { command: "b" }, own: { command: "c" } } },
    ],
    "/proj",
  );
  expect(collected.conflicts).toEqual(["shared"]);
  expect(collected.provenance).toEqual({ shared: "a", own: "b" });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
