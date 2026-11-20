// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadOutputStyleDirectory,
  parseOutputStyleFile,
  parsePluginOutputStyleFile,
} from "../../src/output-styles/loader.ts";

const TEMP_DIRS: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "output-styles-"));
  TEMP_DIRS.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

test("a file with full frontmatter yields a typed style from its settings layer", () => {
  const text = ["---", "name: Terse", "description: Short answers", "keep-coding-instructions: true", "---", "Body text", "more"].join("\n");
  const { style, warnings } = parseOutputStyleFile("ignored.md", text, "project", "/base");
  expect(style.name).toBe("Terse");
  expect(style.description).toBe("Short answers");
  expect(style.keepCodingInstructions).toBe(true);
  expect(style.source).toBe("project");
  expect(style.baseDir).toBe("/base");
  expect(style.prompt).toBe("Body text\nmore");
  expect(warnings).toEqual([]);
});

test("a missing frontmatter falls back to the file name and the first body line", () => {
  const { style } = parseOutputStyleFile("my-style.md", "# My Heading\nrest", "user");
  expect(style.name).toBe("my-style");
  expect(style.description).toBe("My Heading");
  expect(style.keepCodingInstructions).toBe(false);
  expect(style.baseDir).toBeUndefined();
});

test("force-for-plugin in a settings-layer file is ignored with a warning", () => {
  const text = ["---", "name: Keep", "force-for-plugin: true", "---", "body"].join("\n");
  const { style, warnings } = parseOutputStyleFile("keep.md", text, "policy");
  expect(style.forceForPlugin).toBeUndefined();
  expect(warnings.length).toBe(1);
  expect(warnings[0]).toContain("force-for-plugin");
});

test("a plugin style is qualified with the plugin name and keeps force-for-plugin", () => {
  const text = ["---", "name: House", "force-for-plugin: true", "keep-coding-instructions: true", "---", "plugin body"].join("\n");
  const style = parsePluginOutputStyleFile("house.md", text, "team");
  expect(style.name).toBe("team:House");
  expect(style.source).toBe("plugin");
  expect(style.forceForPlugin).toBe(true);
  expect(style.keepCodingInstructions).toBe(true);
});

test("the directory loader reads .md files, skips others and ignores a missing directory", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "alpha.md"), ["---", "name: Alpha", "---", "alpha body"].join("\n"));
  writeFileSync(join(dir, "notes.txt"), "not a style");
  const { styles } = loadOutputStyleDirectory(dir, "user");
  expect(styles.map((entry) => entry.name)).toEqual(["Alpha"]);
  expect(styles[0]?.source).toBe("user");
  expect(loadOutputStyleDirectory(join(dir, "absent"), "user").styles).toEqual([]);
});
