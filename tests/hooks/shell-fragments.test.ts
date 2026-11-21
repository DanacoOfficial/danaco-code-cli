// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy dzielenia poleceń powłoki na fragmenty i pojedyncze polecenia oraz tłumaczenia wzorców
// modułu `re` Pythona.

import { expect, test } from "bun:test";
import { fragments, pyRe, segments, translatePattern, withoutHeredoc } from "../../src/hooks/danaco/shell-fragments.ts";

test("pattern translation keeps Python whitespace, word boundaries and the final newline rule", () => {
  expect(pyRe(String.raw`^a\sb$`).test("a\x1cb\n")).toBe(true);
  expect(pyRe(String.raw`\bś\b`).test("x ś y")).toBe(true);
  expect(pyRe(String.raw`a.b`).test("a\rb")).toBe(true);
  expect(translatePattern(String.raw`[\w.-]`)).toContain("\\p{L}");
});

test("withoutHeredoc drops the body of an embedded document together with its closing line", () => {
  expect(withoutHeredoc("cat <<EOF\nsekret\nEOF\nls")).toBe("cat <<EOF\nls");
  expect(withoutHeredoc("a\nb")).toBe("a\nb");
});

test("fragments returns the text and the code nested in substitutions and shell executors", () => {
  expect(fragments("echo $(cat a)")).toEqual(["echo $(cat a)", "cat a"]);
  expect(fragments("ssh host 'cat b'")).toEqual(["ssh host 'cat b'", "cat b"]);
  expect(fragments("echo 'cat c'")).toEqual(["echo 'cat c'"]);
});

test("segments splits a command on shell operators and keeps quoted operators inside words", () => {
  expect(segments("a b && c | d; e")).toEqual([["a", "b"], ["c"], ["d"], ["e"]]);
  expect(segments("echo 'x | y' z")).toEqual([["echo", "'x | y'", "z"]]);
});
