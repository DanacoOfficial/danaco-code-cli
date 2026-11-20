// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy połączenia źródeł marketplace z ładowaniem pluginów: opcje odkrywania, stan konfiguracji,
// wczytanie zdalnego indeksu, instalacja wpisu oraz odkrycie zainstalowanego pluginu.

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { err, ok } from "../../src/shared/index.ts";
import { buildSources } from "../../src/plugins/discovery.ts";
import { loadPlugins } from "../../src/plugins/loader.ts";
import { connectMarketplace, marketplaceDiscoveryOptions, notConfiguredMessage } from "../../src/plugins/marketplace-source.ts";
import type { MarketplaceFetch } from "../../src/plugins/marketplace-source.ts";

const roots: string[] = [];

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "danaco-mkt-wire-"));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function makeMarketplace(root: string, entries: object[]): void {
  write(join(root, ".danaco-plugin", "marketplace.json"), JSON.stringify({ name: "store", plugins: entries }));
}

function makePlugin(dir: string, name: string): void {
  write(join(dir, ".danaco-plugin", "plugin.json"), JSON.stringify({ name, version: "1.0.0" }));
}

test("the connection exposes the install directory and the local marketplace directories as discovery options", async () => {
  const root = temp();
  const cache = join(temp(), "cache");
  makeMarketplace(root, [{ name: "alpha", source: "./alpha" }]);
  const connection = await connectMarketplace({ DANACO_PLUGINS_MARKETPLACES: root, DANACO_PLUGINS_CACHE_DIR: cache });
  expect(connection.discovery).toEqual({ cacheDir: cache, marketplaceDirs: [root] });
  expect(connection.discovery).toEqual(marketplaceDiscoveryOptions(connection.config));
  expect(connection.status()).toMatchObject({ configured: true, sources: [root] });
  expect(connection.registry.search("alpha").map((item) => item.entry.name)).toEqual(["alpha"]);
});

test("an unconfigured or disabled marketplace reports its status and contributes no sources", async () => {
  const empty = await connectMarketplace({});
  const status = empty.status();
  expect(status.configured).toBe(false);
  if (!status.configured) expect(status.message).toBe(notConfiguredMessage());
  expect(empty.discovery.marketplaceDirs).toEqual([]);

  const root = temp();
  makeMarketplace(root, [{ name: "alpha", source: "./alpha" }]);
  const disabled = await connectMarketplace({ DANACO_PLUGINS_MARKETPLACES: root, DANACO_PLUGINS_MARKETPLACE_URLS: "https://m.example/index.json" }, false);
  expect(disabled.status().configured).toBe(false);
  expect(disabled.discovery.marketplaceDirs).toEqual([]);
  expect(disabled.registry.search("")).toEqual([]);
});

test("a remote index joins the registry and a failing one is reported without blocking the others", async () => {
  const fetchPort: MarketplaceFetch = async (url) => {
    if (url.endsWith("ok.json")) return ok({ status: 200, text: JSON.stringify({ name: "remote", plugins: [{ name: "gamma", source: "https://r.example/g.git" }] }) });
    return err("network down");
  };
  const connection = await connectMarketplace(
    { DANACO_PLUGINS_MARKETPLACE_URLS: "https://m.example/ok.json, https://m.example/down.json" },
    true,
    { fetchPort },
  );
  expect(connection.registry.search("gamma").map((item) => item.entry.name)).toEqual(["gamma"]);
  expect(connection.failures["https://m.example/down.json"]).toContain("network down");
  expect(connection.status()).toMatchObject({ configured: true });
});

test("an entry installed through the connection is discovered and loaded once it is listed as enabled", async () => {
  const root = temp();
  const cache = join(temp(), "cache");
  makeMarketplace(root, [{ name: "alpha", source: "./alpha" }]);
  makePlugin(join(root, "alpha"), "alpha");
  const connection = await connectMarketplace({ DANACO_PLUGINS_MARKETPLACES: root, DANACO_PLUGINS_CACHE_DIR: cache });
  const found = connection.registry.search("alpha")[0];
  expect(found).toBeDefined();
  if (found === undefined) return;
  const installed = await connection.install(found.entry, found.marketplace);
  expect(installed).toMatchObject({ ok: true, value: { name: "alpha", path: join(cache, "alpha") } });

  const sources = buildSources({ configDirs: [], builtinDirs: [], ...connection.discovery });
  const before = loadPlugins({ sources });
  expect(before.plugins.map((plugin) => plugin.name)).toEqual([]);
  expect(Object.keys(before.disabled)).toContain("alpha");
  const after = loadPlugins({ sources, enabled: ["alpha"] });
  expect(after.plugins.map((plugin) => plugin.name)).toEqual(["alpha"]);
});
