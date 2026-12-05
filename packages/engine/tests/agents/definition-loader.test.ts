// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/definition-loader.test.ts
// Responsibility:   Testy loadera definicji na prawdziwym katalogu: pełny nagłówek, listy, błędne pola z ostrzeżeniem, pamięć, pominięcie plików spoza .md oraz pierwszeństwo wcześniejszego źródła.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDefinitions } from "@danaco-code-cli/engine/agents/definition-loader.ts";

const created: string[] = [];

function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "danaco-agent-defs-"));
  created.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

const FULL = [
  "---",
  "name: Reviewer",
  "description: Reviews changes for defects.",
  "tools:",
  "  - read",
  "  - grep",
  "disallowedTools: [write, edit]",
  "model: opus",
  "effort: high",
  "permissionMode: plan",
  "hooks: [pre, post]",
  "memory: notes.md",
  "omitDanacoMd: true",
  "---",
  "You are the reviewer.",
  "",
].join("\n");

test("a full frontmatter yields every parsed field and the body as prompt", () => {
  const dir = makeDir();
  writeFileSync(join(dir, "reviewer.md"), FULL);
  const { definitions, warnings } = loadDefinitions([{ dir, source: "project" }]);
  expect(warnings).toEqual([]);
  const def = definitions[0];
  expect(def).toBeDefined();
  if (!def) return;
  expect(def.name).toBe("Reviewer");
  expect(def.source).toBe("project");
  expect(def.tools).toEqual(["read", "grep"]);
  expect(def.disallowedTools).toEqual(["write", "edit"]);
  expect(def.model).toBe("opus");
  expect(def.effort).toBe("high");
  expect(def.permissionMode).toBe("plan");
  expect(def.hooks).toEqual(["pre", "post"]);
  expect(def.memory).toEqual({ store: "file", path: "notes.md" });
  expect(def.omitDanacoMd).toBe(true);
  expect(def.prompt).toBe("You are the reviewer.");
  expect(def.filePath).toBe(join(dir, "reviewer.md"));
});

test("an unknown permissionMode is dropped with a warning", () => {
  const dir = makeDir();
  writeFileSync(join(dir, "bad.md"), ["---", "name: Bad", "permissionMode: wild", "---", "body"].join("\n"));
  const { definitions, warnings } = loadDefinitions([{ dir, source: "user" }]);
  expect(definitions[0]?.permissionMode).toBeUndefined();
  expect(warnings.some((w) => w.message.includes("unknown permissionMode"))).toBe(true);
});

test("an unknown effort is ignored and the name falls back to the file name", () => {
  const dir = makeDir();
  writeFileSync(join(dir, "scout.md"), ["---", "effort: turbo", "omitDanacoMd: maybe", "---", "scout body"].join("\n"));
  const { definitions } = loadDefinitions([{ dir, source: "user" }]);
  expect(definitions[0]?.name).toBe("scout");
  expect(definitions[0]?.effort).toBeUndefined();
  expect(definitions[0]?.omitDanacoMd).toBeUndefined();
  expect(definitions[0]?.description).toBe("");
});

test("the cacheTtl field keeps only 5m and 1h and accepts the kebab-case spelling", () => {
  const dir = makeDir();
  writeFileSync(join(dir, "a.md"), ["---", "name: A", "cacheTtl: 1h", "---", "body"].join("\n"));
  writeFileSync(join(dir, "b.md"), ["---", "name: B", "cache-ttl: 5m", "---", "body"].join("\n"));
  writeFileSync(join(dir, "c.md"), ["---", "name: C", "cacheTtl: 2h", "---", "body"].join("\n"));
  const { definitions } = loadDefinitions([{ dir, source: "project" }]);
  expect(definitions.map((definition) => [definition.name, definition.cacheTtl])).toEqual([
    ["A", "1h"],
    ["B", "5m"],
    ["C", undefined],
  ]);
});

test("a file with an empty name is rejected with a warning", () => {
  const dir = makeDir();
  writeFileSync(join(dir, ".md"), ["---", "description: nameless", "---", "body"].join("\n"));
  const { definitions, warnings } = loadDefinitions([{ dir, source: "user" }]);
  expect(definitions).toEqual([]);
  expect(warnings.some((w) => w.message === "definition has no name")).toBe(true);
});

test("non-markdown files and markdown directories are skipped", () => {
  const dir = makeDir();
  writeFileSync(join(dir, "notes.txt"), "ignore me");
  mkdirSync(join(dir, "folder.md"));
  writeFileSync(join(dir, "real.md"), ["---", "name: Real", "---", "real"].join("\n"));
  const { definitions } = loadDefinitions([{ dir, source: "plugin" }]);
  expect(definitions.map((d) => d.name)).toEqual(["Real"]);
});

test("a missing directory yields no definitions and no warnings", () => {
  const { definitions, warnings } = loadDefinitions([{ dir: join(tmpdir(), "danaco-does-not-exist-xyz"), source: "user" }]);
  expect(definitions).toEqual([]);
  expect(warnings).toEqual([]);
});

test("the earlier source wins when two directories define the same name", () => {
  const first = makeDir();
  const second = makeDir();
  writeFileSync(join(first, "shared.md"), ["---", "name: Shared", "model: from-first", "---", "a"].join("\n"));
  writeFileSync(join(second, "shared.md"), ["---", "name: Shared", "model: from-second", "---", "b"].join("\n"));
  const { definitions } = loadDefinitions([
    { dir: first, source: "project" },
    { dir: second, source: "user" },
  ]);
  expect(definitions.length).toBe(1);
  expect(definitions[0]?.model).toBe("from-first");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
