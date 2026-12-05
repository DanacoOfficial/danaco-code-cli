// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/metadata.test.ts
// Responsibility:   Moduł metadata.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { parseSkillFrontmatter } from "@danaco-code-cli/engine/skills/frontmatter.ts";
import { asBoolean, asString, asToolList, buildSkill, firstBodyLine } from "@danaco-code-cli/engine/skills/metadata.ts";

test("a complete header maps to every metadata field", () => {
  const parsed = parseSkillFrontmatter(
    "---\nname: coding\ndescription: Do things\nallowed-tools: [Read, Grep]\nwhen_to_use: when coding\nargument-hint: <path>\nmodel: fast\nversion: 1.2.0\nlicense: MIT\nuser-invocable: false\ndisable-model-invocation: true\n---\nbody",
  );
  const skill = buildSkill({ entry: "dir", directory: "/d", parsed, descriptionLimit: 1024 });
  expect(skill).toEqual({
    name: "coding",
    description: "Do things",
    directory: "/d",
    body: "body",
    allowedTools: ["Read", "Grep"],
    whenToUse: "when coding",
    argumentHint: "<path>",
    model: "fast",
    version: "1.2.0",
    license: "MIT",
    userInvocable: false,
    disableModelInvocation: true,
  });
});

test("a broken header falls back to the directory name and the first body line", () => {
  const parsed = parseSkillFrontmatter("---\njust prose\n---\nFirst body line\nsecond\n");
  const skill = buildSkill({ entry: "mydir", directory: "/d", parsed, descriptionLimit: 1024 });
  expect(skill.name).toBe("mydir");
  expect(skill.description).toBe("First body line");
  expect(skill.allowedTools).toEqual([]);
  expect(skill.broken).toBe(true);
});

test("a header without a block keeps an empty description and omits optional fields", () => {
  const parsed = parseSkillFrontmatter("plain body");
  const skill = buildSkill({ entry: "plain", directory: "/d", parsed, descriptionLimit: 1024 });
  expect(skill.name).toBe("plain");
  expect(skill.description).toBe("");
  expect(skill.whenToUse).toBeUndefined();
  expect(skill.broken).toBeUndefined();
});

test("the description is clipped to the limit", () => {
  const parsed = parseSkillFrontmatter("---\nname: c\ndescription: Do things\n---\nb");
  const skill = buildSkill({ entry: "c", directory: "/d", parsed, descriptionLimit: 5 });
  expect(skill.description).toBe("Do th");
});

test("the scalar, boolean and tool-list helpers tolerate odd input", () => {
  expect(asString("x")).toBe("x");
  expect(asString("")).toBeUndefined();
  expect(asString(["a"])).toBeUndefined();
  expect(asBoolean("YES")).toBe(true);
  expect(asBoolean("off")).toBe(false);
  expect(asBoolean("maybe")).toBeUndefined();
  expect(asBoolean(["a"])).toBeUndefined();
  expect(asToolList("a, b c")).toEqual(["a", "b", "c"]);
  expect(asToolList(["Read", ""])).toEqual(["Read"]);
  expect(asToolList(undefined)).toEqual([]);
  expect(firstBodyLine("\n\n  hello\nworld")).toBe("hello");
  expect(firstBodyLine("   \n")).toBe("");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
