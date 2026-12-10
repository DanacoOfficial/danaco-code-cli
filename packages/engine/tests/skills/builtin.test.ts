// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/builtin.test.ts
// Responsibility:   Implements builtin.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundledSkillsDirectory } from "../../src/skills/discovery.ts";
import { loadSkills } from "../../src/skills/loader.ts";

const EXPECTED = [
  "artifact-design",
  "artifact-diagramming",
  "build-llm-app",
  "configuration-guide",
  "Data Visualization",
  "design-sync",
  "plugin-authoring",
  "plugin-mods",
  "run",
  "run-skill-generator",
  "sign-in",
  "test-chat",
  "test-runner",
  "test-spec-author",
  "verify",
];

test("every bundled skill loads from the built-in directory with a description", () => {
  const skills = loadSkills([bundledSkillsDirectory()], 4096);
  expect(skills.map((skill) => skill.name).sort()).toEqual([...EXPECTED].sort());
  for (const skill of skills) expect(skill.description.length, skill.name).toBeGreaterThan(10);
});

test("the design-sync skill carries its two source-shape references", () => {
  expect(existsSync(join(bundledSkillsDirectory(), "design-sync", "package-source-shape.md"))).toBe(true);
  expect(existsSync(join(bundledSkillsDirectory(), "design-sync", "storybook-source-shape.md"))).toBe(true);
});

test("a project skill of the same name takes precedence over the bundled one", () => {
  const project = mkdtempSync(join(tmpdir(), "bundled-"));
  try {
    mkdirSync(join(project, "verify"), { recursive: true });
    writeFileSync(join(project, "verify", "SKILL.md"), "---\nname: verify\ndescription: project override of verify\n---\nbody\n");
    const skills = loadSkills([project, bundledSkillsDirectory()], 4096);
    expect(skills.find((skill) => skill.name === "verify")?.description).toBe("project override of verify");
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
