// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/glob.test.ts
// Responsibility:   Moduł glob.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { matchGlob } from "@danaco-code-cli/engine/permissions/glob.ts";

const BASE = "/work/proj";

function matches(pattern: string, relative: string): boolean {
  return matchGlob(pattern, `${BASE}/${relative}`, BASE);
}

test("a pattern without a slash matches the name at any depth below the base", () => {
  expect(matches("*.ts", "a.ts")).toBe(true);
  expect(matches("*.ts", "src/deep/a.ts")).toBe(true);
  expect(matches("*.ts", "a.tsx")).toBe(false);
  expect(matches("README.md", "docs/README.md")).toBe(true);
});

test("a pattern with a slash is anchored at the base", () => {
  expect(matches("src/*.ts", "src/a.ts")).toBe(true);
  expect(matches("src/*.ts", "lib/src/a.ts")).toBe(false);
  expect(matches("/dist", "dist/app.js")).toBe(true);
  expect(matches("/dist", "packages/dist/app.js")).toBe(false);
  expect(matches("/a.ts", "a.ts")).toBe(true);
});

test("a single star never crosses a directory separator", () => {
  expect(matches("src/*.ts", "src/nested/a.ts")).toBe(false);
  expect(matches("src/*", "src/nested")).toBe(true);
  expect(matches("/s*c/a.ts", "src/a.ts")).toBe(true);
  expect(matches("/s*c/a.ts", "s/c/a.ts")).toBe(false);
});

test("a double star spans any number of directories, including none", () => {
  expect(matches("src/**/*.ts", "src/a.ts")).toBe(true);
  expect(matches("src/**/*.ts", "src/x/y/a.ts")).toBe(true);
  expect(matches("**/test", "a/b/test")).toBe(true);
  expect(matches("**/test", "test")).toBe(true);
  expect(matches("a/**/b", "a/b")).toBe(true);
  expect(matches("a/**/b", "a/x/y/b")).toBe(true);
  expect(matches("a/**/b", "a/x/y/c")).toBe(false);
  expect(matches("**/b/**/d", "a/b/c/d")).toBe(true);
  expect(matches("**/b/**/d", "a/c/d")).toBe(false);
  expect(matches("a/**/**/b", "a/b")).toBe(true);
  expect(matches("**", "anything/at/all")).toBe(true);
  expect(matches("/**", "x")).toBe(true);
});

test("a pattern naming a directory covers the directory and everything inside it", () => {
  expect(matches("docs/**", "docs/a.md")).toBe(true);
  expect(matches("docs/**", "docs/x/y/a.md")).toBe(true);
  expect(matches("docs/**", "docs")).toBe(true);
  expect(matches("node_modules", "pkg/node_modules/lib/index.js")).toBe(true);
  expect(matches("build/", "build/out.js")).toBe(true);
  expect(matches("build/", "build")).toBe(true);
  expect(matches("/src/gen", "src/gen/deep/file.ts")).toBe(true);
});

test("a directory pattern does not cover a sibling whose name only starts the same way", () => {
  expect(matches("docs/**", "docsx/a.md")).toBe(false);
  expect(matches("docs/**", "docs.bak/a.md")).toBe(false);
  expect(matches("docs/**", "nested/docs/a.md")).toBe(false);
  expect(matches("/src", "src2/a.ts")).toBe(false);
});

test("a question mark matches exactly one character within a segment", () => {
  expect(matches("file?.txt", "file1.txt")).toBe(true);
  expect(matches("file?.txt", "file10.txt")).toBe(false);
  expect(matches("file?.txt", "file.txt")).toBe(false);
  expect(matches("a?b", "a/b")).toBe(false);
  expect(matches("?", "😀")).toBe(true);
});

test("character classes support lists, ranges and negation", () => {
  expect(matches("[abc].ts", "b.ts")).toBe(true);
  expect(matches("[abc].ts", "d.ts")).toBe(false);
  expect(matches("[a-c]1", "b1")).toBe(true);
  expect(matches("[a-c]1", "d1")).toBe(false);
  expect(matches("[!a]x", "bx")).toBe(true);
  expect(matches("[!a]x", "ax")).toBe(false);
  expect(matches("[^a]x", "bx")).toBe(true);
  expect(matches("[^a]x", "ax")).toBe(false);
  expect(matches("[]]x", "]x")).toBe(true);
  expect(matches("[\\]a]x", "]x")).toBe(true);
  expect(matches("[a-]x", "-x")).toBe(true);
  expect(matches("[z-a]x", "mx")).toBe(false);
});

test("an unterminated class and an escaped character are literal", () => {
  expect(matches("a[b", "a[b")).toBe(true);
  expect(matches("a[b", "ab")).toBe(false);
  expect(matches("\\*.ts", "*.ts")).toBe(true);
  expect(matches("\\*.ts", "a.ts")).toBe(false);
  expect(matches("a\\?", "a?")).toBe(true);
  expect(matches("a\\?", "ab")).toBe(false);
  expect(matchGlob("a\\", `${BASE}/a\\`, BASE)).toBe(true);
});

test("the exclamation mark is a literal character, not a negation", () => {
  expect(matches("!important", "!important")).toBe(true);
  expect(matches("!*.ts", "a.ts")).toBe(false);
});

test("matching is case sensitive", () => {
  expect(matches("README.md", "readme.md")).toBe(false);
  expect(matches("/Src/a.ts", "src/a.ts")).toBe(false);
});

test("consecutive stars inside a segment behave like one star and backtrack correctly", () => {
  expect(matches("a**b", "axxb")).toBe(true);
  expect(matches("a**b", "a/b")).toBe(false);
  expect(matches("*a*b", "xaxbxab")).toBe(true);
  expect(matches("*a*b", "xaxbxa")).toBe(false);
  expect(matches("a*", "a")).toBe(true);
  expect(matches("*", "x")).toBe(true);
});

test("redundant slashes and dot segments in the pattern are ignored", () => {
  expect(matches("src//a.ts", "src/a.ts")).toBe(true);
  expect(matches("./src/a.ts", "src/a.ts")).toBe(true);
  expect(matches("./name", "deep/name")).toBe(true);
  expect(matches("src/./a.ts", "src/a.ts")).toBe(true);
});

test("an empty pattern matches nothing", () => {
  expect(matches("", "a")).toBe(false);
  expect(matches("/", "a")).toBe(false);
  expect(matches(".", "a")).toBe(false);
  expect(matches("./", "a")).toBe(false);
});

test("a path outside the base, equal to the base or not absolute never matches", () => {
  expect(matchGlob("**", "/work/other/a.ts", BASE)).toBe(false);
  expect(matchGlob("**", "/work/projx/a.ts", BASE)).toBe(false);
  expect(matchGlob("**", BASE, BASE)).toBe(false);
  expect(matchGlob("**", `${BASE}/`, BASE)).toBe(false);
  expect(matchGlob("**", "proj/a.ts", BASE)).toBe(false);
  expect(matchGlob("**", `${BASE}/a.ts`, "proj")).toBe(false);
  expect(matchGlob("**", "/", "/")).toBe(false);
});

test("the base may end with a slash and may be the file system root", () => {
  expect(matchGlob("/etc/**", "/etc/passwd", "/")).toBe(true);
  expect(matchGlob("src/*.ts", `${BASE}/src/a.ts`, `${BASE}/`)).toBe(true);
});

test("parent segments in the request path are resolved before matching", () => {
  expect(matchGlob("docs/**", `${BASE}/docs/../secret.txt`, BASE)).toBe(false);
  expect(matchGlob("docs/**", `${BASE}/docs/../../../etc/passwd`, BASE)).toBe(false);
  expect(matchGlob("**", `${BASE}/../outside.txt`, BASE)).toBe(false);
  expect(matchGlob("docs/**", `${BASE}/x/../docs/a.md`, BASE)).toBe(true);
  expect(matchGlob("/etc/**", `${BASE}/../../etc/shadow`, "/")).toBe(true);
  expect(matchGlob("docs/**", `${BASE}/./docs//a.md`, BASE)).toBe(true);
});

test("a parent segment in the pattern never matches", () => {
  expect(matchGlob("../other/**", "/work/other/a.ts", BASE)).toBe(false);
  expect(matches("docs/../*", "a.ts")).toBe(false);
});

test("pathological patterns finish quickly", () => {
  const started = performance.now();
  const deep = Array.from({ length: 60 }, (_, index) => `d${index}`).join("/");
  expect(matches(`${"**/".repeat(200)}nomatch`, deep)).toBe(false);
  expect(matches(`${"*a".repeat(200)}b`, `${"a".repeat(4000)}c`)).toBe(false);
  expect(matches(`/${"*/".repeat(59)}d59`, deep)).toBe(true);
  expect(performance.now() - started).toBeLessThan(2000);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
