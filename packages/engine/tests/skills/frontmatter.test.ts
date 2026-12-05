// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/frontmatter.test.ts
// Responsibility:   Moduł frontmatter.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { isFrontmatterBroken, parseSkillFrontmatter, unquote } from "@danaco-code-cli/engine/skills/frontmatter.ts";

test("a missing delimiter block yields the whole text as the body", () => {
  const parsed = parseSkillFrontmatter("no header");
  expect(parsed).toEqual({ present: false, fields: {}, body: "no header", problems: [] });
});

test("folded and literal blocks, including the strip variants, are read", () => {
  expect(parseSkillFrontmatter("---\nd: >\n  a\n  b\n---\nx").fields["d"]).toBe("a b");
  expect(parseSkillFrontmatter("---\nd: >-\n  a\n  b\n---\nx").fields["d"]).toBe("a b");
  expect(parseSkillFrontmatter("---\na: |\n  x\n  y\n---\nz").fields["a"]).toBe("x\ny");
  expect(parseSkillFrontmatter("---\na: |-\n  x\n  y\n---\nz").fields["a"]).toBe("x\ny");
});

test("inline and block lists are parsed and quotes removed", () => {
  expect(parseSkillFrontmatter('---\nt: [Read, "Bash(git:*)"]\n---\n').fields["t"]).toEqual(["Read", "Bash(git:*)"]);
  expect(parseSkillFrontmatter("---\nt:\n  - Read\n  - Grep\n---\n").fields["t"]).toEqual(["Read", "Grep"]);
});

test("a nested map and quoted scalars are recognized", () => {
  expect(parseSkillFrontmatter("---\nmeta:\n  a: 1\n  b: two\n---\n").fields["meta"]).toEqual({ a: "1", b: "two" });
  expect(parseSkillFrontmatter("---\nb: 'q'\nc: \"x: y\"\n---\n").fields).toEqual({ b: "q", c: "x: y" });
});

test("an empty value becomes an empty string and an empty block has no fields", () => {
  expect(parseSkillFrontmatter("---\nx:\n---\nbody").fields["x"]).toBe("");
  const empty = parseSkillFrontmatter("---\n\n---\nbody");
  expect(empty.present).toBe(true);
  expect(empty.fields).toEqual({});
  expect(empty.problems).toEqual([]);
});

test("a line that is not a field makes the block broken while valid fields still parse", () => {
  const parsed = parseSkillFrontmatter("---\nname: ok\nnot a field line\n---\nbody");
  expect(parsed.problems).toEqual(["not a field line"]);
  expect(parsed.fields["name"]).toBe("ok");
  expect(isFrontmatterBroken(parsed)).toBe(true);
});

test("a block with only prose rejects every field", () => {
  const parsed = parseSkillFrontmatter("---\njust prose here\nmore prose\n---\nBody line one\n");
  expect(parsed.fields).toEqual({});
  expect(parsed.problems).toEqual(["just prose here", "more prose"]);
  expect(isFrontmatterBroken(parsed)).toBe(true);
});

test("CRLF line endings are normalized before parsing", () => {
  const parsed = parseSkillFrontmatter("---\r\nname: x\r\n---\r\nbody\r\n");
  expect(parsed.fields["name"]).toBe("x");
  expect(parsed.body).toBe("body\n");
  expect(isFrontmatterBroken(parsed)).toBe(false);
});

test("unquote strips a single matching pair only", () => {
  expect(unquote('"abc"')).toBe("abc");
  expect(unquote("'abc'")).toBe("abc");
  expect(unquote("abc")).toBe("abc");
  expect(unquote('"')).toBe('"');
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
