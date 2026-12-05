// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plugins/marketplace.test.ts
// Responsibility:   Moduł marketplace.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  MarketplaceRegistry,
  loadMarketplaces,
  parseMarketplace,
  parsePluginRef,
  readMarketplace,
} from "@danaco-code-cli/engine/plugins/marketplace.ts";
import type { Marketplace } from "@danaco-code-cli/engine/plugins/marketplace.ts";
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

const INDEX = JSON.stringify({
  name: "store",
  owner: { name: "o", email: "o@x", url: "https://o" },
  metadata: { featured: true },
  plugins: [
    { name: "alpha", source: "./alpha", version: "1.0.0", description: "first tool" },
    { name: "beta", source: "github:beta" },
  ],
});

test("parseMarketplace reads a full index", () => {
  const result = parseMarketplace(INDEX);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.name).toBe("store");
  expect(result.value.plugins).toHaveLength(2);
  expect(result.value.owner?.email).toBe("o@x");
});

test("parseMarketplace rejects malformed input", () => {
  expect(parseMarketplace("{bad").ok).toBe(false);
  expect(parseMarketplace("[]").ok).toBe(false);
  expect(parseMarketplace(JSON.stringify({ plugins: [] })).ok).toBe(false);
  expect(parseMarketplace(JSON.stringify({ name: "s", plugins: {} })).ok).toBe(false);
  expect(parseMarketplace(JSON.stringify({ name: "s", plugins: [{ source: "x" }] })).ok).toBe(false);
  expect(parseMarketplace(JSON.stringify({ name: "s", plugins: [{ name: "p" }] })).ok).toBe(false);
  expect(parseMarketplace(JSON.stringify({ name: "s", plugins: [{ name: "p", source: "x", version: 1 }] })).ok).toBe(false);
  expect(parseMarketplace(JSON.stringify({ name: "s", plugins: [], owner: "no" })).ok).toBe(false);
  expect(parseMarketplace(JSON.stringify({ name: "s", plugins: [], metadata: 1 })).ok).toBe(false);
});

test("parsePluginRef splits name and marketplace", () => {
  expect(parsePluginRef("x")).toEqual({ name: "x" });
  expect(parsePluginRef("x@mk")).toEqual({ name: "x", marketplace: "mk" });
  expect(parsePluginRef("@mk")).toEqual({ name: "@mk" });
});

test("readMarketplace tries the known locations", () => {
  const fs = memFs({ "/s/.danaco-plugin/marketplace.json": INDEX });
  expect(readMarketplace("/s", fs).ok).toBe(true);
  const bare = memFs({ "/s/marketplace.json": INDEX });
  expect(readMarketplace("/s", bare).ok).toBe(true);
  expect(readMarketplace("/empty", memFs({})).ok).toBe(false);
});

test("registry blocks sources, searches and resolves entries", () => {
  const marketplace = (parseMarketplace(INDEX) as { ok: true; value: Marketplace }).value;
  const blocked = new MarketplaceRegistry(["store"]);
  expect(blocked.register(marketplace, "store").ok).toBe(false);
  const registry = new MarketplaceRegistry();
  expect(registry.register(marketplace, "store").ok).toBe(true);
  expect(registry.sources()).toEqual(["store"]);
  expect(registry.entries()).toHaveLength(2);
  expect(registry.search("first").map((item) => item.entry.name)).toEqual(["alpha"]);
  expect(registry.search("").length).toBe(2);
  expect(registry.find("beta")?.marketplace).toBe("store");
  expect(registry.find("alpha", "nope")).toBeUndefined();
});

test("loadMarketplaces aggregates indices and records failures", () => {
  const fs = memFs({
    "/good/marketplace.json": INDEX,
    "/bad/marketplace.json": "{broken",
  });
  const loaded = loadMarketplaces(["/good", "/bad", "/missing"], fs);
  expect(loaded.registry.sources()).toEqual(["/good"]);
  expect(Object.keys(loaded.failures).sort()).toEqual(["/bad", "/missing"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
