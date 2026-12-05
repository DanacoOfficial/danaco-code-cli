// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plugins/model-tools.test.ts
// Responsibility:   Moduł model-tools.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ok, err, systemClock } from "@danaco-code-cli/shared/index.ts";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import type { ToolContext, ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { pluginModelTools } from "@danaco-code-cli/engine/plugins/model-tools.ts";
import type { PluginToolsDeps } from "@danaco-code-cli/engine/plugins/model-tools.ts";
import { MarketplaceRegistry } from "@danaco-code-cli/engine/plugins/marketplace.ts";
import type { LoadedPlugin, PluginRegistry } from "@danaco-code-cli/engine/plugins/loader.ts";

function context(): ToolContext {
  return {
    config: resolveConfig({}),
    env: {},
    clock: systemClock,
    signal: new AbortController().signal,
    cwd: "/w",
    session: { dir: "/w", id: "t" },
    emit: () => undefined,
    permission: async () => ({ behavior: "allow" }),
  };
}

function plugin(name: string, version?: string): LoadedPlugin {
  return {
    name,
    dir: `/p/${name}`,
    manifestPath: `/p/${name}/.danaco-plugin/plugin.json`,
    manifest: version !== undefined ? { name, version } : { name },
    origin: "container",
    source: "store",
    ...(version !== undefined ? { version } : {}),
    enableReason: "enabled",
    components: { skillDirs: [], hookSpecs: [], commandFiles: [], agentFiles: [], mcpServers: {}, componentErrors: {} },
  };
}

function fakeRegistry(plugins: LoadedPlugin[]): PluginRegistry {
  const byName = new Map(plugins.map((item) => [item.name, item]));
  return { plugins, failures: {}, disabled: {}, byName: (name) => byName.get(name), list: () => [...plugins] };
}

function marketplaces(): MarketplaceRegistry {
  const registry = new MarketplaceRegistry();
  registry.register(
    {
      name: "store",
      plugins: [
        { name: "alpha", source: "./alpha", version: "1.0.0", description: "writes meeting notes" },
        { name: "beta", source: "github:beta", description: "lint helper" },
      ],
    },
    "store",
  );
  return registry;
}

function tool(deps: PluginToolsDeps, name: string): ToolDefinition {
  const found = pluginModelTools(deps).find((item) => item.name === name);
  if (found === undefined) throw new Error(`missing tool ${name}`);
  return found;
}

function baseDeps(overrides: Partial<PluginToolsDeps> = {}): PluginToolsDeps {
  return {
    registry: () => fakeRegistry([plugin("alpha", "1.0.0"), plugin("noversion")]),
    marketplaces: marketplaces(),
    ...overrides,
  };
}

test("the five plugin tools are exposed with the Danaco names", () => {
  const names = pluginModelTools(baseDeps()).map((item) => item.name).sort();
  expect(names).toEqual(["InstallPlugin", "ListPlugins", "PublishPlugin", "SearchPlugins", "SuggestPluginInstall"]);
});

test("ListPlugins reports loaded plugins", async () => {
  const result = await tool(baseDeps(), "ListPlugins").run({}, context());
  expect(result.text).toContain("alpha@1.0.0");
  expect((result.data as { plugins: unknown[] }).plugins).toHaveLength(2);
});

test("SearchPlugins matches over name and description", async () => {
  const hit = await tool(baseDeps(), "SearchPlugins").run({ query: "meeting" }, context());
  expect(hit.text).toContain("alpha");
  const all = await tool(baseDeps(), "SearchPlugins").run({ query: "" }, context());
  expect((all.data as { results: unknown[] }).results).toHaveLength(2);
});

test("SuggestPluginInstall returns task suggestions", async () => {
  const result = await tool(baseDeps(), "SuggestPluginInstall").run({ task: "lint" }, context());
  expect(result.text).toContain("beta");
  const none = await tool(baseDeps(), "SuggestPluginInstall").run({ task: "nomatchxyz" }, context());
  expect(none.text).toContain("No plugin suggestions");
});

test("InstallPlugin validates input and returns a plan without an installer", async () => {
  const missing = await tool(baseDeps(), "InstallPlugin").run({}, context());
  expect(missing.isError).toBe(true);
  const unknown = await tool(baseDeps(), "InstallPlugin").run({ name: "ghost" }, context());
  expect(unknown.isError).toBe(true);
  const planned = await tool(baseDeps(), "InstallPlugin").run({ name: "alpha" }, context());
  expect((planned.data as { planned: boolean }).planned).toBe(true);
});

test("InstallPlugin uses the installer port for success and failure", async () => {
  const good = baseDeps({ install: async () => ok({ name: "alpha", path: "/installed/alpha" }) });
  const okResult = await tool(good, "InstallPlugin").run({ name: "alpha", marketplace: "store" }, context());
  expect(okResult.text).toContain("/installed/alpha");
  const bad = baseDeps({ install: async () => err("network down") });
  const failResult = await tool(bad, "InstallPlugin").run({ name: "alpha" }, context());
  expect(failResult.isError).toBe(true);
  expect(failResult.text).toContain("network down");
});

test("PublishPlugin requires a loaded plugin with a valid version", async () => {
  const missing = await tool(baseDeps(), "PublishPlugin").run({}, context());
  expect(missing.isError).toBe(true);
  const notLoaded = await tool(baseDeps(), "PublishPlugin").run({ name: "ghost" }, context());
  expect(notLoaded.isError).toBe(true);
  const noVersion = await tool(baseDeps(), "PublishPlugin").run({ name: "noversion" }, context());
  expect(noVersion.isError).toBe(true);
  const planned = await tool(baseDeps(), "PublishPlugin").run({ name: "alpha" }, context());
  expect((planned.data as { planned: boolean }).planned).toBe(true);
});

test("PublishPlugin uses the publish port for success and failure", async () => {
  const good = baseDeps({ publish: async () => ok({ name: "alpha", version: "1.0.0", tag: "v1.0.0" }) });
  const okResult = await tool(good, "PublishPlugin").run({ name: "alpha" }, context());
  expect(okResult.text).toContain("v1.0.0");
  const bad = baseDeps({ publish: async () => err("registry refused") });
  const failResult = await tool(bad, "PublishPlugin").run({ name: "alpha" }, context());
  expect(failResult.isError).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
