// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/skills.test.ts
// Responsibility:   Testy ładowania umiejętności z katalogów i narzędzia Skill.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { loadSkills, parseFrontmatter } from "@danaco-code-cli/engine/skills/loader.ts";
import { skillText, skillTool, skillsListing } from "@danaco-code-cli/engine/skills/tool.ts";

let workspace = "";

// Zakłada katalog umiejętności z plikiem SKILL.md o podanej treści.
function skill(root: string, name: string, text: string): void {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(join(root, name, "SKILL.md"), text);
}

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-skills-"));
  skill(join(workspace, "project"), "coding", "---\nname: coding\ndescription: >\n  Pisanie kodu\n  według standardu.\nallowed-tools:\n  - Read\n  - \"Bash(git:*)\"\n---\n# Kodowanie\nUżyj $ARGUMENTS.\n");
  skill(join(workspace, "general"), "coding", "---\nname: coding\ndescription: ogólna\n---\nogólna\n");
  skill(join(workspace, "general"), "review", "---\nname: review\ndescription: \"Przegląd: zmiany\"\nallowed-tools: [Read, Grep]\n---\r\nTreść przeglądu.\r\n");
  skill(join(workspace, "general"), "plain", "Bez nagłówka.\n");
  mkdirSync(join(workspace, "general", "empty"), { recursive: true });
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

test("skills are loaded from every directory and the earlier directory wins a repeated name", () => {
  const skills = loadSkills([join(workspace, "project"), join(workspace, "general"), join(workspace, "missing")]);
  expect(skills.map((item) => [item.name, item.description, item.allowedTools])).toEqual([
    ["coding", "Pisanie kodu według standardu.", ["Read", "Bash(git:*)"]],
    ["plain", "", []],
    ["review", "Przegląd: zmiany", ["Read", "Grep"]],
  ]);
});

test("a directory that holds SKILL.md itself is loaded as one skill and its tool comes from the metadata", () => {
  const plugin = join(workspace, "plugin", "tools");
  skill(plugin, "Stat", "---\nname: stat\ndescription: Metadane ścieżek.\nmetadata:\n  tool: Stat\n  plugin: files\n---\n# Stat\n");
  const skills = loadSkills([join(plugin, "Stat"), join(workspace, "general")]);
  expect(skills.map((item) => [item.name, item.tool, item.directory])).toEqual([
    ["stat", "Stat", join(plugin, "Stat")],
    ["coding", undefined, join(workspace, "general", "coding")],
    ["plain", undefined, join(workspace, "general", "plain")],
    ["review", undefined, join(workspace, "general", "review")],
  ]);
  const tool = skillTool(skills);
  expect(tool.description).not.toContain("- stat:");
  expect(tool.description).toContain("- review: Przegląd: zmiany");
  expect(tool.description).toEndWith("each arrives with the tool definition on the first call of that tool.");
  expect(skillTool(skills.filter((item) => item.tool === undefined)).description).toEndWith("- review: Przegląd: zmiany");
});

test("a directory without read permission is skipped and the remaining directories are still loaded", () => {
  const locked = join(workspace, "locked");
  mkdirSync(locked, { recursive: true });
  chmodSync(locked, 0o000);
  try {
    const skills = loadSkills([locked, join(workspace, "general")]);
    expect(skills.map((item) => item.name)).toEqual(["coding", "plain", "review"]);
  } finally {
    chmodSync(locked, 0o700);
  }
});

test("the front matter reads folded and literal blocks, quoted values and lists", () => {
  expect(parseFrontmatter("---\na: |\n  x\n  y\nb: 'q'\n---\nbody").fields).toEqual({ a: "x\ny", b: "q" });
  expect(parseFrontmatter("no header").body).toBe("no header");
});

test("the Skill tool returns the skill text with its base directory and substituted arguments", async () => {
  const skills = loadSkills([join(workspace, "project"), join(workspace, "general")]);
  const tool = skillTool(skills);
  const result = await tool.run({ skill: "coding", args: "Bun" }, {} as never);
  expect(result.text).toBe(`Base directory for this skill: ${join(workspace, "project", "coding")}\n\n# Kodowanie\nUżyj Bun.`);
  const review = await tool.run({ skill: "/review", args: "src" }, {} as never);
  expect(review.text?.endsWith("Treść przeglądu.\n\nARGUMENTS: src")).toBe(true);
  const unknown = await tool.run({ skill: "nope" }, {} as never);
  expect(unknown.isError).toBe(true);
  expect(tool.description).toContain("- review: Przegląd: zmiany");
  expect(skillsListing([])).toBe("");
});

test("skillText inserts the arguments and the directory verbatim, without replacement patterns", () => {
  const base = { name: "s", description: "d", directory: "/d$&x", allowedTools: [] };
  const withToken = skillText({ ...base, body: "Dir ${DANACO_SKILL_DIR}, args $ARGUMENTS." }, "q$&r$'s");
  expect(withToken).toBe("Base directory for this skill: /d$&x\n\nDir /d$&x, args q$&r$'s.");
  const appended = skillText({ ...base, body: "Body" }, "q$&r$'s");
  expect(appended).toBe("Base directory for this skill: /d$&x\n\nBody\n\nARGUMENTS: q$&r$'s");
});

test("the Danaco plugin skills on this server load with names and descriptions", () => {
  const skills = loadSkills(["/data-root/danaco-config/danaco-code-cli-config/plugin/skills"]);
  if (skills.length === 0) return;
  expect(skills.length).toBeGreaterThan(100);
  expect(skills.every((item) => item.name !== "")).toBe(true);
  expect(skills.find((item) => item.name === "coding")?.description).toContain("Pisanie, budowa i debugowanie kodu");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
