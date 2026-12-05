// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plugins/manifest.test.ts
// Responsibility:   Moduł manifest.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  componentLayout,
  isSemver,
  locateManifest,
  nodePluginFs,
  parseManifest,
  readManifest,
} from "@danaco-code-cli/engine/plugins/manifest.ts";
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
    isDirectory(path) {
      return dirs.has(path);
    },
    isFile(path) {
      return Object.prototype.hasOwnProperty.call(files, path);
    },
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

test("parseManifest reads a full manifest", () => {
  const raw = JSON.stringify({
    name: "  demo  ",
    version: "1.2.3",
    description: "d",
    displayName: "Demo",
    author: { name: "A", email: "a@b.c", url: "https://x" },
    keywords: ["k1", "k2"],
    mcpServers: { s: { command: "node" } },
    skills: "my-skills",
  });
  const result = parseManifest(raw);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.name).toBe("demo");
  expect(result.value.author?.email).toBe("a@b.c");
  expect(result.value.keywords).toEqual(["k1", "k2"]);
  expect(result.value.skills).toBe("my-skills");
});

test("parseManifest rejects invalid JSON", () => {
  const result = parseManifest("{not json");
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code).toBe("parse");
});

test("parseManifest rejects a non-object and a missing or empty name", () => {
  expect(parseManifest("[]").ok).toBe(false);
  expect(parseManifest("42").ok).toBe(false);
  expect(parseManifest(JSON.stringify({})).ok).toBe(false);
  expect(parseManifest(JSON.stringify({ name: "   " })).ok).toBe(false);
  expect(parseManifest(JSON.stringify({ name: 7 })).ok).toBe(false);
});

test("parseManifest rejects wrong optional field types", () => {
  expect(parseManifest(JSON.stringify({ name: "a", version: 1 })).ok).toBe(false);
  expect(parseManifest(JSON.stringify({ name: "a", keywords: ["ok", 2] })).ok).toBe(false);
  expect(parseManifest(JSON.stringify({ name: "a", keywords: "no" })).ok).toBe(false);
  expect(parseManifest(JSON.stringify({ name: "a", author: "no" })).ok).toBe(false);
  expect(parseManifest(JSON.stringify({ name: "a", author: {} })).ok).toBe(false);
  expect(parseManifest(JSON.stringify({ name: "a", author: { name: "A", url: 5 } })).ok).toBe(false);
  expect(parseManifest(JSON.stringify({ name: "a", mcpServers: [] })).ok).toBe(false);
});

test("parseManifest accepts a bare minimal manifest", () => {
  const result = parseManifest(JSON.stringify({ name: "x" }));
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.version).toBeUndefined();
  expect(result.value.author).toBeUndefined();
});

test("isSemver distinguishes valid and invalid versions", () => {
  expect(isSemver("1.0.0")).toBe(true);
  expect(isSemver("2.3.4-rc.1+build5")).toBe(true);
  expect(isSemver("1.0")).toBe(false);
  expect(isSemver("v1.0.0")).toBe(false);
  expect(isSemver("x")).toBe(false);
});

test("locateManifest tries the canonical, compatible and bare locations", () => {
  const canonical = memFs({ "/a/.danaco-plugin/plugin.json": "{}" });
  const compat = memFs({ "/b/.claude-plugin/plugin.json": "{}" });
  const bare = memFs({ "/c/plugin.json": "{}" });
  expect(locateManifest("/a", canonical)).toEqual({ ok: true, value: "/a/.danaco-plugin/plugin.json" });
  expect(locateManifest("/b", compat)).toEqual({ ok: true, value: "/b/.claude-plugin/plugin.json" });
  expect(locateManifest("/c", bare)).toEqual({ ok: true, value: "/c/plugin.json" });
  const none = locateManifest("/d", memFs({ "/d/other.txt": "" }));
  expect(none.ok).toBe(false);
});

test("readManifest surfaces read errors and parse errors", () => {
  const missing = readManifest("/nope", memFs({}));
  expect(missing.ok).toBe(false);
  const broken = readManifest("/p", memFs({ "/p/.danaco-plugin/plugin.json": "{bad" }));
  expect(broken.ok).toBe(false);
  if (broken.ok) return;
  expect(broken.error.code).toBe("parse");
  const good = readManifest("/p", memFs({ "/p/.danaco-plugin/plugin.json": JSON.stringify({ name: "ok" }) }));
  expect(good.ok).toBe(true);
  if (!good.ok) return;
  expect(good.value.manifest.name).toBe("ok");
  expect(good.value.manifestPath).toBe("/p/.danaco-plugin/plugin.json");
});

test("componentLayout uses defaults and honors overrides", () => {
  const base = componentLayout({ name: "x" }, "/root");
  expect(base.skills).toBe("/admin/skills");
  expect(base.mcp).toBe("/admin/.mcp.json");
  const override = componentLayout({ name: "x", skills: "s", hooks: "h", commands: "c", agents: "a" }, "/root");
  expect(override.skills).toBe("/admin/s");
  expect(override.hooks).toBe("/admin/h");
  expect(override.commands).toBe("/admin/c");
  expect(override.agents).toBe("/admin/a");
});

test("nodePluginFs reads real files and reports missing ones", () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-plugin-"));
  try {
    mkdirSync(join(dir, ".danaco-plugin"));
    writeFileSync(join(dir, ".danaco-plugin", "plugin.json"), JSON.stringify({ name: "fs" }));
    const fs = nodePluginFs();
    expect(fs.isDirectory(dir)).toBe(true);
    expect(fs.isDirectory(join(dir, "missing"))).toBe(false);
    expect(fs.isFile(join(dir, ".danaco-plugin", "plugin.json"))).toBe(true);
    expect(fs.isFile(join(dir, "nope"))).toBe(false);
    expect(fs.listEntries(dir)).toContain(".danaco-plugin");
    expect(fs.listEntries(join(dir, "missing"))).toEqual([]);
    const read = fs.readFile(join(dir, ".danaco-plugin", "plugin.json"));
    expect(read.ok).toBe(true);
    const bad = fs.readFile(join(dir, "nope"));
    expect(bad.ok).toBe(false);
    const parsed = readManifest(dir, fs);
    expect(parsed.ok).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
