// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie hooków bram zasobów z nagraniem pierwowzoru oraz funkcji zgodnych z Pythonem.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changedRows } from "../../../src/hooks/danaco/gate/difflib.ts";
import { shlexSplit } from "../../../src/hooks/danaco/gate/shlex.ts";
import { fnmatch, globPattern } from "../../../src/hooks/danaco/gate/python.ts";
import { GATE_CASES } from "./gate-cases.ts";
import { portResult, prepareRoot } from "./gate-fixture.ts";
import type { CaseResult } from "./gate-fixture.ts";

const EXPECTED = JSON.parse(readFileSync(join(import.meta.dir, "gate-expected.json"), "utf8")) as (CaseResult & {
  name: string;
})[];
const DIFF_PAIRS = JSON.parse(readFileSync(join(import.meta.dir, "gate-difflib.json"), "utf8")) as [string, string, number][];
const BASE = realpathSync(mkdtempSync(join(tmpdir(), "gate-hooks-")));
const ORIGINAL_DIRECTORY = process.cwd();

function withoutExceptionText(text: string): string {
  return text.replace(/\b[A-Za-z]*(Error|Exception)\((?:'[^']*'|"[^"]*")\)/g, "<ERROR>");
}

afterAll(() => {
  process.chdir(ORIGINAL_DIRECTORY);
  rmSync(BASE, { recursive: true, force: true });
});

describe("The resource gate hooks match the server originals", () => {
  test("The expectations cover every defined case in the same order.", () => {
    expect(EXPECTED.map((item) => item.name)).toEqual(GATE_CASES.map((item) => item.name));
  });

  GATE_CASES.forEach((gateCase, index) => {
    test(gateCase.name, () => {
      const root = join(BASE, "root");
      prepareRoot(root, gateCase);
      process.chdir(join(root, "work"));
      const result = portResult(gateCase, root);
      process.chdir(ORIGINAL_DIRECTORY);
      const expected = EXPECTED[index] as CaseResult;
      expect(result.stdout).toBe(expected.stdout);
      expect(withoutExceptionText(result.stderr)).toBe(withoutExceptionText(expected.stderr));
      expect(result.exitCode).toBe(expected.exitCode);
      expect(result.files).toEqual(expected.files);
    });
  });
});

describe("The Python helpers behave like the standard library", () => {
  test("The changed row count equals the count from difflib.ndiff of Python 3.14.", () => {
    for (const [previous, current, rows] of DIFF_PAIRS) expect(changedRows(previous, current)).toBe(rows);
  });

  test("The shlex split handles quotes, escapes and comments that start inside a word.", () => {
    expect(shlexSplit(`a "b c" 'd e' f\\ g h#i # j\nk`)).toEqual(["a", "b c", "d e", "f g", "h", "k"]);
    expect(shlexSplit(`"a\\"b" 'c\\d' "e\\f"`)).toEqual(['a"b', "c\\d", "e\\f"]);
    expect(shlexSplit(`'' "" x`)).toEqual(["", "", "x"]);
    expect(() => shlexSplit("a 'b")).toThrow("No closing quotation");
    expect(() => shlexSplit("a \\")).toThrow("No escaped character");
  });

  test("The fnmatch patterns support classes, ranges and negation like Python.", () => {
    expect(fnmatch("a.test.ts", "*.test.*")).toBe(true);
    expect(fnmatch("x.snap", "*.snap")).toBe(true);
    expect(fnmatch("b", "[a-c]")).toBe(true);
    expect(fnmatch("d", "[!a-c]")).toBe(true);
    expect(fnmatch("]", "[]]")).toBe(true);
    expect(fnmatch("[", "[")).toBe(true);
    expect(fnmatch("A", "a")).toBe(false);
  });

  test("The fnmatch ranges compare code points and drop an empty range with a surrogate pair like Python.", () => {
    const afterPrivateUse = "[x\u{1F600}-\u{E000}y]";
    expect(["x", "y", "z", "\u{1F600}"].map((name) => fnmatch(name, afterPrivateUse))).toEqual([true, true, false, false]);
    const afterLetter = "[x\u{1F600}-y]";
    expect(["x", "y", "\u{1F600}"].map((name) => fnmatch(name, afterLetter))).toEqual([true, false, false]);
    expect(fnmatch("\u{1F600}", "[\u{1F600}-a]")).toBe(false);
    expect(fnmatch("\u{1F600}", "[a-\u{1F600}]")).toBe(true);
  });

  test("The glob pattern skips hidden names and walks several levels.", () => {
    const root = join(BASE, "glob");
    prepareRoot(root, { name: "glob", hook: "programs", mode: "", event: {}, files: {
      "users/a/sessions/2026-01-01-x/session.json": "{}",
      "users/.b/sessions/2026-01-02-x/session.json": "{}",
    } });
    expect(globPattern(join(root, "users/*/sessions/*-x"))).toEqual([join(root, "users/a/sessions/2026-01-01-x")]);
    expect(globPattern(join(root, "users/a/sessions"))).toEqual([join(root, "users/a/sessions")]);
    expect(globPattern(join(root, "missing/*"))).toEqual([]);
  });
});
