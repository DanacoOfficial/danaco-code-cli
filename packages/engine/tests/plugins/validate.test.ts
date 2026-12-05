// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/plugins/validate.test.ts
// Responsibility:   Moduł validate.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { summarizeValidation, validatePlugin } from "@danaco-code-cli/engine/plugins/validate.ts";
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

function severities(diags: { severity: string }[]): string[] {
  return diags.map((diag) => diag.severity);
}

test("a missing manifest fails validation", () => {
  const result = validatePlugin("/none", memFs({}));
  expect(result.ok).toBe(false);
  expect(result.name).toBeUndefined();
  expect(result.diagnostics[0]?.where).toBe("manifest");
});

test("a clean plugin with version and author validates", () => {
  const fs = memFs({
    "/p/.danaco-plugin/plugin.json": JSON.stringify({ name: "p", version: "1.0.0", author: { name: "A" } }),
    "/p/skills/s1/SKILL.md": "body",
  });
  const result = validatePlugin("/p", fs);
  expect(result.ok).toBe(true);
  expect(result.name).toBe("p");
  expect(result.diagnostics).toEqual([]);
});

test("missing version warns, and publish mode turns it into an error", () => {
  const fs = memFs({ "/p/.danaco-plugin/plugin.json": JSON.stringify({ name: "p", author: { name: "A" } }) });
  expect(validatePlugin("/p", fs).ok).toBe(true);
  expect(severities(validatePlugin("/p", fs).diagnostics)).toContain("warning");
  const publish = validatePlugin("/p", fs, { requireVersion: true });
  expect(publish.ok).toBe(false);
});

test("an invalid semver and a missing author are reported", () => {
  const fs = memFs({ "/p/.danaco-plugin/plugin.json": JSON.stringify({ name: "p", version: "nope" }) });
  const result = validatePlugin("/p", fs);
  expect(result.ok).toBe(false);
  expect(severities(result.diagnostics)).toContain("info");
});

test("component problems surface as diagnostics", () => {
  const fs = memFs({
    "/p/.danaco-plugin/plugin.json": JSON.stringify({ name: "p", version: "1.0.0", author: { name: "A" } }),
    "/p/skills/broken/readme.md": "x",
    "/p/hooks/bad.json": "{broken",
    "/p/hooks/weird.json": JSON.stringify({ unknownCapability: [] }),
    "/p/.mcp.json": "{broken",
  });
  const result = validatePlugin("/p", fs);
  expect(result.ok).toBe(false);
  const wheres = result.diagnostics.map((diag) => diag.where);
  expect(wheres).toContain("skills");
  expect(wheres).toContain("hooks/bad.json");
  expect(wheres).toContain("hooks/weird.json");
  expect(wheres).toContain(".mcp.json");
});

test("a non-object mcpServers field is an error", () => {
  const fs = memFs({
    "/p/.danaco-plugin/plugin.json": JSON.stringify({ name: "p", version: "1.0.0", author: { name: "A" } }),
    "/p/.mcp.json": JSON.stringify({ mcpServers: [] }),
  });
  expect(validatePlugin("/p", fs).ok).toBe(false);
});

test("a hook file that cannot be read is an error diagnostic", () => {
  const base = memFs({ "/p/.danaco-plugin/plugin.json": JSON.stringify({ name: "p", version: "1.0.0", author: { name: "A" } }) });
  const fs: PluginFs = {
    ...base,
    isDirectory: (path) => path === "/p/hooks" || base.isDirectory(path),
    listEntries: (path) => (path === "/p/hooks" ? ["x.json"] : base.listEntries(path)),
    readFile: (path) => (path === "/p/hooks/x.json" ? { ok: false, error: "EACCES" } : base.readFile(path)),
  };
  const result = validatePlugin("/p", fs);
  expect(result.diagnostics.some((diag) => diag.where === "hooks/x.json" && diag.severity === "error")).toBe(true);
});

test("summarizeValidation renders a readable report", () => {
  const fs = memFs({ "/p/.danaco-plugin/plugin.json": JSON.stringify({ name: "p", version: "nope" }) });
  const text = summarizeValidation(validatePlugin("/p", fs));
  expect(text).toContain("Plugin p: FAILED");
  expect(text).toContain("[error]");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
