// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia SearchFile: wzorce, filtry, sortowanie, widoki, stronicowanie kursorem, widok
// sizes i ochrona ścieżek (przypadki 42–63).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { utimesSync } from "node:fs";
import { join, relative } from "node:path";
import { expandBraces, globToRegex, parseSize, parseTimeSpec } from "../../../src/tools/files/glob.ts";
import { Fixture, haveProgram } from "./helpers.ts";

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
});
afterEach(() => {
  fixture.dispose();
});

/** Buduje drzewo testowe z czasami zmian. */
function build(): void {
  const ages: [string, number][] = [["a.py", 300], ["src/b.py", 200], ["src/c.py", 100], ["src/d.txt", 50], ["z/e.py", 10]];
  for (const [name, age] of ages) {
    const path = fixture.put(name, name);
    const stamp = fixture.clock.now() / 1000 - age;
    utimesSync(path, stamp, stamp);
  }
}

/** Nazwy względne wyniku listy. */
async function names(input: Record<string, unknown>): Promise<string[]> {
  const text = await fixture.body("SearchFile", { path: fixture.work, ...input });
  if (text === "0") return [];
  return text.split("\n").filter((line) => !line.startsWith("…[")).map((path) => relative(fixture.work, path));
}

describe("SearchFile patterns and filters", () => {
  test("glob syntax: * stays in a directory, ** crosses, ?, [ab] and {a,b} work and brace expansion is limited", () => {
    expect(expandBraces("a.{b,c{d,e}}", 1000)).toEqual(["a.b", "a.cd", "a.ce"]);
    expect(() => expandBraces("{a,b}".repeat(16), 1000)).toThrow();
    expect(globToRegex("src/**/*.py", 1000).test("src/deep/d.py")).toBe(true);
    expect(globToRegex("*.py", 1000).test("src/c.py")).toBe(false);
    expect(globToRegex("[!a]x", 1000).test("bx")).toBe(true);
    expect(parseSize("10k")).toBe(10240);
    expect(parseSize("2M")).toBe(2 * 1024 ** 2);
    expect(() => parseSize("lots")).toThrow();
    expect(parseTimeSpec("2h", 10000)).toBe(10000 - 7200);
    expect(parseTimeSpec("1970-01-02", 0)).toBe(86400);
    expect(() => parseTimeSpec("tomorrow", 0)).toThrow();
  });

  test("results are sorted newest first with counts, count_only gives a number and no match gives 0", async () => {
    build();
    const result = await fixture.call("SearchFile", { pattern: "**/*.py", path: fixture.work });
    expect((result.text ?? "").split("\n").map((p) => relative(fixture.work, p))).toEqual(["z/e.py", "src/c.py", "src/b.py", "a.py"]);
    expect((result.data as Record<string, unknown>)["total"]).toBe(4);
    expect(result.view.root.kind).toBe("table");
    expect(await fixture.body("SearchFile", { pattern: "**/*.py", path: fixture.work, count_only: true })).toBe("4");
    expect(await fixture.body("SearchFile", { pattern: "**/*.zip", path: fixture.work })).toBe("0");
    expect(fixture.emitted.some((view) => view.root.title === "search")).toBe(true);
  });

  test("limit, offset, sort, order, type, max_depth, name_regex and exclude narrow the list", async () => {
    build();
    expect(await names({ pattern: "**/*.py", sort: "name" })).toEqual(["a.py", "src/b.py", "src/c.py", "z/e.py"]);
    expect(await names({ pattern: "**/*.py", sort: "name", order: "desc", limit: 2 })).toEqual(["z/e.py", "src/c.py"]);
    expect(await names({ pattern: "**/*.py", sort: "name", offset: 3 })).toEqual(["z/e.py"]);
    expect(await names({ pattern: "*", type: "d", sort: "name" })).toEqual(["src", "z"]);
    expect(await names({ pattern: "**/*.py", max_depth: 1 })).toEqual(["a.py"]);
    expect(await names({ pattern: "**/*", name_regex: "^c\\.", type: "f" })).toEqual(["src/c.py"]);
    expect(await names({ pattern: "**/*.py", exclude: ["src"], sort: "name" })).toEqual(["a.py", "z/e.py"]);
    expect(await names({ pattern: "**/*.py", sort: "name", min_size: "7" })).toEqual(["src/b.py", "src/c.py"]);
    expect(await names({ pattern: "**/*.py", sort: "name", max_size: "6" })).toEqual(["a.py", "z/e.py"]);
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: fixture.work, name_regex: "(" })).toBe("invalid_argument");
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: fixture.work, min_size: "lots" })).toBe("invalid_argument");
  });

  test("hidden entries need include_hidden or a dot in the pattern and exclude presets drop vcs and deps directories", async () => {
    fixture.put(".hidden/f.py", "x");
    fixture.put(".git/HEAD", "ref");
    fixture.put("node_modules/m.js", "x");
    fixture.put("a.txt", "a");
    expect(await names({ pattern: "**/*.py" })).toEqual([]);
    expect(await names({ pattern: "**/*.py", include_hidden: true })).toEqual([".hidden/f.py"]);
    expect(await names({ pattern: ".hidden/*.py" })).toEqual([".hidden/f.py"]);
    const all = await names({ pattern: "**/*", include_hidden: true, sort: "name" });
    expect(all).not.toContain(".git/HEAD");
    expect(all).toContain("node_modules/m.js");
    expect(await names({ pattern: "**/*", include_hidden: true, exclude_preset: ["none"], sort: "name" })).toContain(".git/HEAD");
    const skipped = await fixture.call("SearchFile", { pattern: "**/*.js", path: fixture.work, exclude_preset: ["vcs", "deps"] });
    expect(skipped.text).toBe("0");
    expect((skipped.data as Record<string, unknown>)["excluded_by_preset"]).toBe(1);
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: fixture.work, exclude_preset: ["nope"] })).toBe("invalid_argument");
  });

  test("time filters accept relative times, ISO dates and reference files, and a protected reference is refused regardless of existence", async () => {
    build();
    const secret = fixture.put(".sekrety/key.txt", "SECRET");
    expect(await names({ pattern: "**/*", type: "f", newer_than: "60s", sort: "name" })).toEqual(["src/d.txt", "z/e.py"]);
    expect(await names({ pattern: "**/*", type: "f", older_than: "2099-01-01", sort: "name" })).toHaveLength(5);
    expect(await names({ pattern: "**/*.py", newer_than: join(fixture.work, "src", "b.py"), sort: "name" })).toEqual(["src/c.py", "z/e.py"]);
    for (const reference of [secret, join(fixture.work, ".sekrety", "absent.txt")]) {
      const error = await fixture.error("SearchFile", { pattern: "*.txt", path: fixture.work, newer_than: reference });
      expect(error.code).toBe("protected_path");
      expect(error.message).not.toContain("SECRET");
    }
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: fixture.work, newer_than: "tomorrow" })).toBe("invalid_argument");
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: fixture.work, newer_than: 5 })).toBe("invalid_argument");
  });

  test("an absolute pattern splits into root and relative pattern; missing, file and protected roots give their codes", async () => {
    build();
    const absolute = await fixture.body("SearchFile", { pattern: join(fixture.work, "src", "*.py"), sort: "name" });
    expect(absolute.split("\n").map((p) => relative(fixture.work, p))).toEqual(["src/b.py", "src/c.py"]);
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: join(fixture.work, "missing") })).toBe("not_found");
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: join(fixture.work, "src", "b.py") })).toBe("invalid_argument");
    fixture.put(".sekrety/key.txt", "SECRET");
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: join(fixture.work, ".sekrety") })).toBe("protected_path");
    const result = await fixture.call("SearchFile", { pattern: "**/*", path: fixture.work, include_hidden: true, type: "f" });
    expect(result.text).not.toContain("key.txt");
    expect((result.data as Record<string, unknown>)["hidden_by_policy"]).toBeGreaterThanOrEqual(1);
  });

  test("a search that exceeds the time budget stops with a warning and timed_out in data", async () => {
    build();
    fixture.setEnv("DANACO_TOOLS_FILES_GLOB_SCAN_MAX", "1");
    const result = await fixture.call("SearchFile", { pattern: "**/*.py", path: fixture.work });
    expect(result.text).toContain("warn: search stopped after the time limit; result incomplete");
    expect((result.data as Record<string, unknown>)["timed_out"]).toBe(true);
  });
});

describe("SearchFile views and paging", () => {
  test("columns, path styles, tree view and grouping render their rows and unknown columns are refused", async () => {
    build();
    const base = { path: fixture.work, pattern: "**/*.py", sort: "name" };
    const rows = (await fixture.body("SearchFile", { ...base, columns: ["size", "mode"] })).split("\n");
    expect(rows[0]).toBe(join(fixture.work, "a.py") + "\t4\t644");
    expect((await fixture.body("SearchFile", { ...base, columns: ["lines"] })).split("\n")[0]).toBe(join(fixture.work, "a.py") + "\t1");
    expect((await fixture.body("SearchFile", { ...base, path_style: "relative" })).split("\n")).toEqual(["a.py", "src/b.py", "src/c.py", "z/e.py"]);
    const factored = (await fixture.body("SearchFile", { ...base, path_style: "factored" })).split("\n");
    expect(factored.slice(0, 2)).toEqual([fixture.work + "/", "  a.py"]);
    const tree = await fixture.call("SearchFile", { ...base, view: "tree" });
    expect((tree.text ?? "").split("\n")).toContain("src/\t2");
    expect(tree.view.root.kind).toBe("tree");
    expect(await fixture.body("SearchFile", { ...base, group_by: "ext" })).toBe(".py\t4");
    expect((await fixture.body("SearchFile", { ...base, group_by: "dir" })).split("\n")[0]).toBe("src\t2");
    const error = await fixture.error("SearchFile", { pattern: "*", path: fixture.work, columns: ["nope"] });
    expect(error.code).toBe("invalid_argument");
    expect(error.message).toContain("path, size, mtime, mode, type, lines");
  });

  test("a result above the limit ends with a cursor line, the cursor continues without repeating and a bad cursor is cursor_expired", async () => {
    for (let index = 0; index < 30; index++) fixture.put("many/f-" + String(index).padStart(2, "0") + ".txt", "a\nb\nc\n");
    const first = await fixture.call("SearchFile", { pattern: "many/*.txt", path: fixture.work, columns: ["size", "lines"], limit: 4, sort: "name" });
    const cursor = (first.data as Record<string, unknown>)["next_cursor"] as string;
    expect(cursor).toMatch(/^\S+\.4$/);
    expect((first.text ?? "").split("\n").pop()).toBe("…[+26L, cursor=" + cursor + "]");
    const second = await fixture.call("SearchFile", { pattern: "many/*.txt", path: fixture.work, columns: ["size", "lines"], limit: 4, cursor });
    const rows = (second.text ?? "").split("\n").filter((line) => line.includes("\t"));
    expect(rows).toHaveLength(4);
    for (const row of rows) expect(row).toMatch(/\/many\/f-\d\d\.txt\t6\t3$/);
    expect(second.text).not.toContain((first.text ?? "").split("\n")[0]!);
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: fixture.work, cursor: "bad-cursor.0" })).toBe("cursor_expired");
    fixture.clock.advance(301_000);
    expect(await fixture.errorCode("SearchFile", { pattern: "*", path: fixture.work, cursor })).toBe("cursor_expired");
  });

  test("the page budget limits rows and the lines column is read only for shown entries", async () => {
    for (let index = 0; index < 400; index++) fixture.put("many/file-with-a-fairly-long-name-" + String(index).padStart(4, "0") + ".txt", "a\nb\n");
    fixture.setEnv("DANACO_TOOLS_FILES_RESULT_MAX_CHARS", "6400");
    const result = await fixture.call("SearchFile", { pattern: "many/*.txt", path: fixture.work, columns: ["lines"], sort: "name" });
    expect((result.text ?? "").length).toBeLessThanOrEqual(6400);
    expect((result.text ?? "").split("\n").pop()).toMatch(/^…\[\+\d+L, cursor=\S+\]$/);
    expect((result.text ?? "").split("\n").filter((line) => line.includes("\t")).length).toBeLessThan(400);
  });

  test("unchanged_since returns the equals line and data carries entries only for plain lists", async () => {
    fixture.put("a/x.py", "x");
    fixture.put("b/y.py", "y");
    const arguments_ = { pattern: "**/*.py", path: fixture.work };
    const first = await fixture.call("SearchFile", arguments_);
    const tag = (first.data as Record<string, unknown>)["etag"];
    expect(await fixture.body("SearchFile", { ...arguments_, unchanged_since: tag })).toBe("= " + tag);
    expect(((first.data as Record<string, unknown>)["entries"] as unknown[]).length).toBe(2);
    for (const extra of [{ group_by: "dir" }, { view: "tree" }, { path_style: "factored" }]) expect((await fixture.call("SearchFile", { ...arguments_, ...extra })).data).not.toHaveProperty("entries");
  });

  test("respect_gitignore uses the rg file list and non-UTF-8 names survive", async () => {
    build();
    if (haveProgram("rg") && haveProgram("git")) {
      fixture.put(".gitignore", "z/\n");
      Bun.spawnSync(["git", "init", "-q", fixture.work]);
      expect(await names({ pattern: "**/*.py", respect_gitignore: true, sort: "name" })).toEqual(["a.py", "src/b.py", "src/c.py"]);
    }
    Bun.spawnSync(["bash", "-c", "printf 'needle\\n' > \"$1\"/$(printf 'bad\\377\\376name.txt')", "x", fixture.work]);
    const listed = await fixture.body("SearchFile", { pattern: "*.txt", path: fixture.work, sort: "name" });
    expect(listed).toContain("bad\\xff\\xfename.txt");
    expect(await fixture.body("SearchFile", { pattern: "bad*", path: fixture.work, columns: ["size"] })).toContain("name.txt\t7");
  });
});

describe("SearchFile sizes view", () => {
  /** Drzewo testowe: a ma 3 pliki po 100 B, b ma plik 1000 B oraz b/c z 2 plikami po 50 B. */
  function tree(): string {
    for (let index = 0; index < 3; index++) fixture.put("tree/a/f" + index + ".txt", "x".repeat(100));
    fixture.put("tree/b/big.bin", "y".repeat(1000));
    for (let index = 0; index < 2; index++) fixture.put("tree/b/c/s" + index + ".txt", "z".repeat(50));
    return join(fixture.work, "tree");
  }

  test("rows per directory are sorted by size with a right-aligned size column and a total row", async () => {
    const root = tree();
    const lines = (await fixture.body("SearchFile", { pattern: "**/*", path: root, view: "sizes", path_style: "relative" })).split("\n");
    expect(lines).toEqual(["1.1 kB 3  b", " 300 B 3  a", "total: 1.4 kB in 6 files"]);
    const deep = (await fixture.body("SearchFile", { pattern: "**/*", path: root, view: "sizes", path_style: "relative", group_depth: 2 })).split("\n");
    expect(deep[2]).toBe(" 100 B 2  b/c");
    fixture.put("tree/top.txt", "t".repeat(10));
    const withRoot = (await fixture.body("SearchFile", { pattern: "**/*", path: root, view: "sizes", path_style: "relative" })).split("\n");
    expect(withRoot[withRoot.length - 2]).toBe("  10 B 1  .");
    expect(withRoot[withRoot.length - 1]).toBe("total: 1.4 kB in 7 files");
    const absolute = (await fixture.body("SearchFile", { pattern: "**/*", path: root, view: "sizes" })).split("\n");
    expect(absolute[0]!.endsWith("  " + join(root, "b"))).toBe(true);
  });

  test("count_only gives only the total, an empty result gives a zero total, type=d is refused and filters apply", async () => {
    const root = tree();
    expect(await fixture.body("SearchFile", { pattern: "**/*", path: root, view: "sizes", count_only: true })).toBe("total: 1.4 kB in 6 files");
    expect(await fixture.body("SearchFile", { pattern: "**/*.none", path: root, view: "sizes" })).toBe("total: 0 B in 0 files");
    expect(await fixture.body("SearchFile", { pattern: "**/*.txt", path: root, view: "sizes", path_style: "relative" })).toBe("300 B 3  a\n100 B 2  b\ntotal: 400 B in 5 files");
    expect((await fixture.error("SearchFile", { pattern: "**/*", path: root, view: "sizes", type: "d" })).message).toContain("type=d");
  });

  test("sizes paging keeps the total row on the last page and offset skips rows", async () => {
    const root = tree();
    const first = await fixture.call("SearchFile", { pattern: "**/*", path: root, view: "sizes", path_style: "relative", limit: 1 });
    const lines = (first.text ?? "").split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("1.1 kB 3  b");
    const cursor = /cursor=(\S+)\]/.exec(lines[1]!)![1]!;
    const second = await fixture.body("SearchFile", { pattern: "**/*", path: root, view: "sizes", cursor });
    expect(second.split("\n")).toEqual([" 300 B 3  a", "total: 1.4 kB in 6 files"]);
    expect((await fixture.body("SearchFile", { pattern: "**/*", path: root, view: "sizes", path_style: "relative", offset: 1 })).split("\n")).toEqual([" 300 B 3  a", "total: 1.4 kB in 6 files"]);
  });
});
