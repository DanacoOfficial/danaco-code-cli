// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { err, ok } from "../../src/shared/index.ts";
import { resolveConfig } from "../../src/config/index.ts";
import { systemClock } from "../../src/shared/index.ts";
import type { ToolContext } from "../../src/tools/tool.ts";
import {
  createPluginInstaller,
  isMarketplaceConfigured,
  loadConfiguredMarketplaces,
  notConfiguredMessage,
  resolveMarketplaceSources,
} from "../../src/plugins/marketplace-source.ts";
import type { MarketplaceFetch, MarketplaceSourceConfig } from "../../src/plugins/marketplace-source.ts";
import { pluginModelTools } from "../../src/plugins/model-tools.ts";
import { MarketplaceRegistry } from "../../src/plugins/marketplace.ts";
import type { PluginRegistry } from "../../src/plugins/loader.ts";

const roots: string[] = [];

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "danaco-mkt-"));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(path: string, content: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

function makeMarketplace(root: string, entries: object[]): void {
  write(join(root, ".danaco-plugin", "marketplace.json"), JSON.stringify({ name: "store", plugins: entries }));
}

function makePlugin(dir: string, name: string): void {
  write(join(dir, ".danaco-plugin", "plugin.json"), JSON.stringify({ name, version: "1.0.0" }));
  write(join(dir, "note.txt"), "payload");
}

function config(overrides: Partial<MarketplaceSourceConfig> = {}): MarketplaceSourceConfig {
  return { localDirs: [], indexUrls: [], blocked: [], cacheDir: join(temp(), "cache"), fetchTimeoutMs: 1000, ...overrides };
}

test("resolveMarketplaceSources reads DANACO_* variables and applies defaults", () => {
  const resolved = resolveMarketplaceSources({
    DANACO_PLUGINS_MARKETPLACES: " /a , /b ,",
    DANACO_PLUGINS_MARKETPLACE_URLS: "https://m.example/index.json",
    DANACO_PLUGINS_MARKETPLACE_BLOCKED: "bad",
    DANACO_PLUGINS_MARKETPLACE_TIMEOUT_MS: "250",
    DANACO_PLUGINS_CACHE_DIR: "/c",
  });
  expect(resolved.localDirs).toEqual(["/a", "/b"]);
  expect(resolved.indexUrls).toEqual(["https://m.example/index.json"]);
  expect(resolved.blocked).toEqual(["bad"]);
  expect(resolved.fetchTimeoutMs).toBe(250);
  expect(resolved.cacheDir).toBe("/c");
  const empty = resolveMarketplaceSources({ DANACO_PLUGINS_MARKETPLACE_TIMEOUT_MS: "zero" });
  expect(empty.fetchTimeoutMs).toBe(10_000);
  expect(isMarketplaceConfigured(empty)).toBe(false);
  expect(isMarketplaceConfigured(resolved)).toBe(true);
});

test("an unconfigured marketplace yields a status message instead of an error", async () => {
  const loaded = await loadConfiguredMarketplaces(config());
  expect(loaded.status.configured).toBe(false);
  if (loaded.status.configured) return;
  expect(loaded.status.message).toBe(notConfiguredMessage());
  expect(loaded.failures).toEqual({});
});

test("remote and local sources are loaded; failures are collected per source", async () => {
  const root = temp();
  makeMarketplace(root, [{ name: "alpha", source: "./alpha" }]);
  const fetchPort: MarketplaceFetch = async (url) => {
    if (url.endsWith("ok.json")) return ok({ status: 200, text: JSON.stringify({ name: "remote", plugins: [{ name: "gamma", source: "https://r.example/g.git" }] }) });
    if (url.endsWith("404.json")) return ok({ status: 404, text: "" });
    if (url.endsWith("bad.json")) return ok({ status: 200, text: "{" });
    return err("network down");
  };
  const loaded = await loadConfiguredMarketplaces(
    config({ localDirs: [root], indexUrls: ["https://m/ok.json", "https://m/404.json", "https://m/bad.json", "https://m/down.json"] }),
    undefined,
    fetchPort,
  );
  expect(loaded.registry.sources()).toEqual([root, "https://m/ok.json"]);
  expect(loaded.failures["https://m/404.json"]).toContain("HTTP 404");
  expect(loaded.failures["https://m/bad.json"]).toContain("parse");
  expect(loaded.failures["https://m/down.json"]).toContain("network down");
  expect(loaded.status.configured).toBe(true);
});

test("the installer copies a local source into the cache after manifest verification", async () => {
  const root = temp();
  makeMarketplace(root, [{ name: "alpha", source: "./alpha" }]);
  makePlugin(join(root, "alpha"), "alpha");
  const cfg = config({ localDirs: [root] });
  const install = createPluginInstaller(cfg);
  const first = await install({ name: "alpha", source: "./alpha" }, root);
  expect(first.ok).toBe(true);
  if (!first.ok) return;
  expect(first.value.path).toBe(join(cfg.cacheDir, "alpha"));
  expect(readFileSync(join(first.value.path, "note.txt"), "utf8")).toBe("payload");
  const again = await install({ name: "alpha", source: "./alpha" }, root);
  expect(again.ok).toBe(true);
  expect(existsSync(join(cfg.cacheDir, ".staging-"))).toBe(false);
});

test("the installer rejects unsafe names, escaping sources and mismatched manifests", async () => {
  const root = temp();
  makePlugin(join(root, "alpha"), "other");
  const install = createPluginInstaller(config({ localDirs: [root] }));
  const bad = await install({ name: "../x", source: "./alpha" }, root);
  expect(bad.ok).toBe(false);
  const escape = await install({ name: "alpha", source: "../outside" }, root);
  expect(escape.ok).toBe(false);
  if (!escape.ok) expect(escape.error).toContain("escapes");
  const absolute = await install({ name: "alpha", source: "/etc" }, root);
  expect(absolute.ok).toBe(false);
  const mismatch = await install({ name: "alpha", source: "./alpha" }, root);
  expect(mismatch.ok).toBe(false);
  if (!mismatch.ok) expect(mismatch.error).toContain("does not match");
  const missing = await install({ name: "ghost", source: "./ghost" }, root);
  expect(missing.ok).toBe(false);
  const remote = await install({ name: "alpha", source: "./alpha" }, "https://m.example/index.json");
  expect(remote.ok).toBe(false);
});

test("the installer clones remote repository sources through the clone port", async () => {
  const cfg = config();
  const calls: string[] = [];
  const install = createPluginInstaller(cfg, {
    clone: async (url, destination) => {
      calls.push(url);
      makePlugin(destination, "beta");
      return ok(undefined);
    },
  });
  const result = await install({ name: "beta", source: "https://r.example/beta.git" }, "https://m.example/index.json");
  expect(result.ok).toBe(true);
  expect(calls).toEqual(["https://r.example/beta.git"]);
  const failing = createPluginInstaller(cfg, { clone: async () => err("clone refused") });
  const failed = await failing({ name: "beta", source: "git@host.example:o/beta.git" }, "https://m.example/index.json");
  expect(failed.ok).toBe(false);
});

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

const emptyPlugins: PluginRegistry = { plugins: [], failures: {}, disabled: {}, byName: () => undefined, list: () => [] };

test("plugin tools report an unconfigured marketplace as a normal result", async () => {
  const tools = pluginModelTools({
    registry: () => emptyPlugins,
    marketplaces: new MarketplaceRegistry(),
    status: () => ({ configured: false, message: notConfiguredMessage() }),
  });
  for (const [name, input] of [
    ["SearchPlugins", { keywords: ["x"] }],
    ["SuggestPluginInstall", { task: "x" }],
    ["InstallPlugin", { name: "x" }],
  ] as const) {
    const tool = tools.find((item) => item.name === name);
    const result = await tool!.run(input, context());
    expect(result.isError).toBeUndefined();
    expect(result.text).toContain("DANACO_PLUGINS_MARKETPLACES");
    expect((result.data as { configured: boolean }).configured).toBe(false);
  }
});

test("SearchPlugins accepts keyword lists and SuggestPluginInstall verifies named plugins", async () => {
  const marketplaces = new MarketplaceRegistry();
  marketplaces.register(
    { name: "store", plugins: [{ name: "alpha", source: "./a", description: "meeting notes" }, { name: "beta", source: "./b", description: "lint helper" }] },
    "store",
  );
  const tools = pluginModelTools({ registry: () => emptyPlugins, marketplaces });
  const search = tools.find((item) => item.name === "SearchPlugins")!;
  const found = await search.run({ keywords: ["meeting", "lint", "meeting"] }, context());
  expect((found.data as { results: { id: string }[] }).results.map((item) => item.id)).toEqual(["alpha@store", "beta@store"]);
  const suggest = tools.find((item) => item.name === "SuggestPluginInstall")!;
  const named = await suggest.run({ contextLabel: "notes", plugins: [{ pluginId: "beta@store" }, { pluginId: "ghost" }, { pluginId: "beta" }] }, context());
  expect((named.data as { suggestions: { name: string }[] }).suggestions.map((item) => item.name)).toEqual(["beta"]);
});

test("ListPlugins filters by keyword and InstallPlugin reports the activation step", async () => {
  const marketplaces = new MarketplaceRegistry();
  marketplaces.register({ name: "store", plugins: [{ name: "alpha", source: "./a" }] }, "store");
  const tools = pluginModelTools({
    registry: () => emptyPlugins,
    marketplaces,
    install: async (entry) => ok({ name: entry.name, path: "/cache/alpha" }),
  });
  const list = await tools.find((item) => item.name === "ListPlugins")!.run({ keywords: ["zzz"] }, context());
  expect(list.text).toBe("No plugins loaded.");
  const installed = await tools.find((item) => item.name === "InstallPlugin")!.run({ name: "alpha@store" }, context());
  expect(installed.text).toContain("DANACO_PLUGINS_ENABLED");
});

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
