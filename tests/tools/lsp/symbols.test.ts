// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { pythonSymbols } from "../../../src/tools/lsp/symbols-python.ts";
import { ctagsAvailable, ctagsSymbols, normalizeKind, regexSymbols } from "../../../src/tools/lsp/symbols-regex.ts";
import { fileSymbols, findUses, fnmatch, index, iterFiles, readText, search, wordAt } from "../../../src/tools/lsp/symbols-index.ts";
import { readText as readLimited } from "../../../src/tools/lsp/files.ts";
import { SAMPLE, TEST_ENV, localContext, makeProject, settings, withEnv, write } from "./helpers.ts";
import type { Project } from "./helpers.ts";

const names = (items: { name: string; kind: string }[], kind = ""): string[] => items.filter((item) => !kind || item.kind === kind).map((item) => item.name);

describe("python symbols", () => {
  test("python parser reports classes, methods with signatures, fields, constants and variables like ast", () => {
    const found = pythonSymbols("m.py", SAMPLE);
    const byName = Object.fromEntries(found.map((item) => [item.name, item]));
    expect(byName["Alpha"]!.kind).toBe("class");
    expect([byName["Alpha"]!.line, byName["Alpha"]!.end_line]).toEqual([4, 10]);
    expect([byName["run"]!.kind, byName["run"]!.container]).toEqual(["method", "Alpha"]);
    expect(byName["run"]!.detail).toBe("def run(self, value, *rest, key)");
    expect(byName["load"]!.detail).toBe("async def load(path)");
    expect([byName["LIMIT"]!.kind, byName["MAX_SIZE"]!.kind, byName["name"]!.kind]).toEqual(["field", "constant", "variable"]);
  });

  test("python parser nests containers, keeps annotated names and skips loops, tuples and function bodies", () => {
    const found = pythonSymbols("m.py", "class A:\n    class B:\n        def f(self, **kw): ...\nx: int = 1\nfor i in []: pass\na, b = 1, 2\ndef g():\n    inner = 1\n    def h(): ...\n");
    expect(found.map((item) => [item.name, item.container])).toEqual([["A", ""], ["B", "A"], ["f", "A.B"], ["x", ""], ["g", ""]]);
    expect(found.find((item) => item.name === "f")!.detail).toBe("def f(self, **kw)");
  });

  test("python parser returns an empty list for a syntax error and for a null byte", () => {
    expect(pythonSymbols("m.py", "def (:\n")).toEqual([]);
    expect(pythonSymbols("m.py", "x = \x00\n")).toEqual([]);
  });
});

describe("regex symbols", () => {
  test("javascript and typescript rules find classes, functions, arrow functions, constants, interfaces, types and enums", () => {
    const text = "export class Widget {}\nexport default async function render() {}\nconst helper = async (a) => a;\nconst LIMIT = 5;\ninterface Props {}\nexport type Id = string;\nexport const enum Mode {}\nfunction* gen() {}\n";
    expect(names(regexSymbols("a.ts", text, "typescript"))).toEqual(["Widget", "render", "helper", "LIMIT", "Props", "Id", "Mode", "gen"]);
    expect(names(regexSymbols("a.js", text, "javascript"))).toEqual(["Widget", "render", "helper", "LIMIT", "gen"]);
  });

  test("go, rust, c and cpp rules find their declarations and an unknown language yields nothing", () => {
    expect(names(regexSymbols("a.go", "package x\nfunc Run(a int) {}\nfunc (s *S) Method() {}\ntype Server struct {}\nconst Max = 1\n", "go"))).toEqual(["Run", "Method", "Server", "Max"]);
    expect(names(regexSymbols("a.rs", "pub fn run() {}\npub(crate) async fn go() {}\nstruct S;\npub enum E {}\npub trait T {}\nmod m {}\n", "rust"))).toEqual(["run", "go", "S", "E", "T", "m"]);
    expect(names(regexSymbols("a.c", "#define SIZE 4\nstruct node {\n};\nint main(int argc, char **argv) {\n}\n", "c"))).toEqual(["SIZE", "node", "main"]);
    expect(names(regexSymbols("a.cpp", "class Foo {\n};\n", "cpp"))).toContain("Foo");
    expect(regexSymbols("a.txt", "def x", "plain")).toEqual([]);
  });

  test("kind normalization lowercases, trims and resolves aliases", () => {
    expect(normalizeKind("Member")).toBe("method");
    expect(normalizeKind("namespace")).toBe("module");
    expect(normalizeKind(" CLASS ")).toBe("class");
    expect(normalizeKind("")).toBe("");
  });
});

describe("local index", () => {
  let project: Project;
  beforeEach(() => {
    project = makeProject();
  });
  afterEach(() => project.cleanup());

  test.if(ctagsAvailable(TEST_ENV))("ctags returns symbols for listed files and nothing for an empty list", () => {
    const found = ctagsSymbols([path.join(project.root, "web", "app.js")], settings(), TEST_ENV);
    expect(names(found)).toContain("Widget");
    expect(ctagsSymbols([], settings(), TEST_ENV)).toEqual([]);
    expect(fileSymbols(path.join(project.root, "web", "app.js"), localContext(project.root)).source).toBe("ctags");
  });

  test("ctags yields an empty list when the program is not on PATH", () => {
    const restore = withEnv({ PATH: "/nonexistent" });
    try {
      expect(ctagsAvailable(TEST_ENV)).toBe(false);
      expect(ctagsSymbols([path.join(project.root, "web", "app.js")], settings(), TEST_ENV)).toEqual([]);
    } finally {
      restore();
    }
  });

  test("file symbols pick ast for python, regex without ctags, and none for unknown or missing files", () => {
    const context = localContext(project.root, false);
    expect(fileSymbols(project.module, context).source).toBe("ast");
    const js = fileSymbols(path.join(project.root, "web", "app.js"), context);
    expect([js.source, names(js.symbols).includes("Widget")]).toEqual(["regex", true]);
    expect(fileSymbols(path.join(project.root, "pyproject.toml"), context)).toEqual({ symbols: [], source: "none" });
    expect(fileSymbols(path.join(project.root, "missing.py"), context)).toEqual({ symbols: [], source: "none" });
    expect(fileSymbols("x.py", context, "def a(): ...").source).toBe("ast");
  });

  test("read text honours the size limit from settings and rejects special files", () => {
    const restore = withEnv({ DANACO_TOOLS_LSP_MAX_FILE_BYTES: "5" });
    try {
      expect(readText(project.module, localContext(project.root))).toBeNull();
    } finally {
      restore();
    }
    expect(readText(path.join(project.root, "missing.py"), localContext(project.root))).toBeNull();
    expect(readLimited("/dev/zero", 100)).toBeNull();
    const big = write(project.root, "big.py", "x = 1\n".repeat(100));
    expect(readLimited(big, 100)).toBeNull();
    expect(readLimited(big, 10_000)).not.toBeNull();
    Bun.spawnSync(["mkfifo", path.join(project.root, "pipe.py")]);
    expect(readLimited(path.join(project.root, "pipe.py"), 100)).toBeNull();
  });

  test("iter files skips ignored directories, filters by language and glob, and accepts a file root", () => {
    const context = localContext(project.root);
    expect(iterFiles(project.root, context).map((item) => path.relative(project.root, item))).toEqual(["pkg/other.py", "pkg/sample.py", "web/app.js"]);
    expect(iterFiles(project.root, context, "", "javascript").map((item) => path.basename(item))).toEqual(["app.js"]);
    expect(iterFiles(project.root, context, "sample.*").map((item) => path.basename(item))).toEqual(["sample.py"]);
    expect(iterFiles(project.root, context, "web/*.js").map((item) => path.basename(item))).toEqual(["app.js"]);
    expect(iterFiles(project.module, context)).toEqual([project.module]);
    expect(fnmatch("a/b.py", "*.py")).toBe(true);
    expect(fnmatch("b.ts", "[!b]*.ts")).toBe(false);
    expect(fnmatch("b.ts", "?.ts")).toBe(true);
  });

  test("iter files skips fifo and device files without blocking and skips oversized sources", () => {
    Bun.spawnSync(["mkfifo", path.join(project.root, "pkg", "pipe.py")]);
    fs.symlinkSync("/dev/zero", path.join(project.root, "pkg", "zero.py"));
    const found = iterFiles(project.root, localContext(project.root));
    expect(found.filter((item) => item.endsWith("pipe.py") || item.endsWith("zero.py"))).toEqual([]);
    write(project.root, "pkg/huge.py", "class Huge:\n    pass\n");
    const restore = withEnv({ DANACO_TOOLS_LSP_MAX_FILE_BYTES: "10" });
    try {
      expect(iterFiles(project.root, localContext(project.root)).filter((item) => item.endsWith("huge.py"))).toEqual([]);
    } finally {
      restore();
    }
  });

  test("iter files respects protected paths and the file cap, and index reports the cap", () => {
    const restore = withEnv({ DANACO_TOOLS_FILES_PATHS_PROTECTED: path.join(project.root, "pkg", "other.py") });
    try {
      expect(iterFiles(project.root, localContext(project.root)).map((item) => path.basename(item))).not.toContain("other.py");
    } finally {
      restore();
    }
    const capped = withEnv({ DANACO_TOOLS_LSP_MAX_FILES: "1" });
    try {
      expect(iterFiles(project.root, localContext(project.root)).length).toBe(1);
      expect(index(project.root, localContext(project.root)).filesCapped).toBe(true);
    } finally {
      capped();
    }
  });

  test("index without ctags uses regex for non-python files and counts sources per analysis", () => {
    const result = index(project.root, localContext(project.root, false));
    expect(result.sources).toEqual({ ast: 2, regex: 1 });
    expect(names(result.symbols)).toContain("Widget");
  });

  test("search ranks exact and prefix matches first and supports kinds, regex, exact and prefix modes", () => {
    const context = localContext(project.root, false);
    const found = search(project.root, "alpha", context);
    expect(names(found.symbols)).toEqual(["Alpha"]);
    expect(found.sources["ast"]).toBe(2);
    expect(names(search(project.root, "i", context, { kind: "class" }).symbols)).toEqual(["Widget"]);
    expect(names(search(project.root, "", context, { kind: "class" }).symbols)).toEqual(["Alpha", "Widget"]);
    expect(names(search(project.root, "^A", context, { mode: "regex" }).symbols)).toEqual(["Alpha"]);
    expect(names(search(project.root, "run", context, { mode: "exact" }).symbols)).toEqual(["run"]);
    expect(names(search(project.root, "MAX", context, { mode: "prefix" }).symbols)).toEqual(["MAX_SIZE"]);
    expect(search(project.root, "nothing", context).total).toBe(0);
    const everything = search(project.root, "", context, { limit: 3 });
    expect([everything.symbols.length, everything.truncated]).toEqual([3, true]);
    expect(() => search(project.root, "(", context, { mode: "regex" })).toThrow();
    write(project.root, "pkg/more.py", "def run(): ...\ndef runner(): ...\ndef rerun(): ...\n");
    const order = names(search(project.root, "run", context, { language: "python" }).symbols);
    expect(order.slice(0, 2)).toEqual(["run", "run"]);
    expect(order.indexOf("runner")).toBeLessThan(order.indexOf("rerun"));
  });

  test("word at position returns the identifier under or just before the column", () => {
    const text = "def emit(kind, $x):\n    return emit\n";
    expect(wordAt(text, 1, 5)).toBe("emit");
    expect(wordAt(text, 1, 9)).toBe("emit");
    expect(wordAt(text, 1, 16)).toBe("$x");
    expect(wordAt(text, 2, 12)).toBe("emit");
    expect(wordAt("a  b\n", 1, 3)).toBe("");
    expect(wordAt(text, 9, 1)).toBe("");
  });

  test("find uses returns whole-word occurrences with file, line and column and honours limit and language", () => {
    const context = localContext(project.root);
    const uses = findUses(project.root, "Alpha", context);
    expect(uses.map((use) => [path.basename(use.path), use.line, use.column])).toEqual([["other.py", 1, 24], ["other.py", 3, 9], ["sample.py", 4, 7]]);
    expect(findUses(project.root, "Alpha", context, { limit: 1 })[0]!.text).toBe("from pkg.sample import Alpha");
    expect(findUses(project.root, "Alph", context)).toEqual([]);
    expect(findUses(project.root, "Alpha", context, { language: "javascript" })).toEqual([]);
  });
});
