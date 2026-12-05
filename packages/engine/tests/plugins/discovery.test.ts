// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plugins/discovery.test.ts
// Responsibility:   Moduł discovery.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { homedir } from "node:os";
import { BUILTIN_PLUGINS_DIRECTORY, buildSources, discoverCandidates, expandHome } from "@danaco-code-cli/engine/plugins/discovery.ts";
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

test("expandHome resolves the tilde prefix only", () => {
  expect(expandHome("~")).toBe(homedir());
  expect(expandHome("~/a")).toBe(`${homedir()}/a`);
  expect(expandHome("/abs")).toBe("/abs");
  expect(expandHome("rel")).toBe("rel");
});

test("buildSources splits explicit dirs from containers", () => {
  const sources = buildSources({ pluginDirs: ["/p"], configDirs: ["/c"], cacheDir: "/cache", marketplaceDirs: ["/mk"] });
  expect(sources.pluginDirs).toEqual(["/p", "/c"]);
  expect(sources.containerDirs).toEqual(["/cache", "/mk"]);
  expect(buildSources({}).containerDirs).toEqual([]);
});

test("buildSources adds the container of built-in tool plugins unless the list is given", () => {
  expect(buildSources({}).builtinDirs).toEqual([BUILTIN_PLUGINS_DIRECTORY]);
  expect(BUILTIN_PLUGINS_DIRECTORY.endsWith("/src/tools/native/plugins")).toBe(true);
  expect(buildSources({ builtinDirs: [] }).builtinDirs).toEqual([]);
});

test("discoverCandidates lists built-in plugins first with their own origin", () => {
  const fs = memFs({
    "/builtin/files/.danaco-plugin/plugin.json": "{}",
    "/explicit/.danaco-plugin/plugin.json": "{}",
    "/cache/one/plugin.json": "{}",
  });
  const candidates = discoverCandidates({ pluginDirs: ["/explicit"], containerDirs: ["/cache"], builtinDirs: ["/builtin", "/gone"] }, fs);
  expect(candidates.map((candidate) => [candidate.dir, candidate.origin])).toEqual([
    ["/builtin/files", "builtin"],
    ["/explicit", "dir"],
    ["/cache/one", "container"],
  ]);
});

test("discoverCandidates finds plugin dirs and container children", () => {
  const fs = memFs({
    "/explicit/.danaco-plugin/plugin.json": "{}",
    "/cache/one/.danaco-plugin/plugin.json": "{}",
    "/cache/two/plugin.json": "{}",
    "/cache/not-a-plugin/readme.md": "x",
  });
  const candidates = discoverCandidates({ pluginDirs: ["/explicit"], containerDirs: ["/cache"] }, fs);
  const dirs = candidates.map((candidate) => candidate.dir).sort();
  expect(dirs).toEqual(["/cache/one", "/cache/two", "/explicit"]);
  expect(candidates.find((candidate) => candidate.dir === "/explicit")?.origin).toBe("dir");
  expect(candidates.find((candidate) => candidate.dir === "/cache/one")?.origin).toBe("container");
});

test("discoverCandidates skips missing roots and deduplicates", () => {
  const fs = memFs({ "/p/.danaco-plugin/plugin.json": "{}" });
  const candidates = discoverCandidates({ pluginDirs: ["/p", "/p"], containerDirs: ["/gone"] }, fs);
  expect(candidates).toHaveLength(1);
  expect(candidates[0]?.manifestPath).toBe("/p/.danaco-plugin/plugin.json");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
