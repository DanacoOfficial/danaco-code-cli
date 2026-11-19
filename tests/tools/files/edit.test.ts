// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Edit: dopasowania, diagnoza, tolerancja białych znaków, wsady, odczyt
// częściowy, undo, dry_run, atomowość i walidacja (przypadki 105–126).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { computeEdits, operation, reindent } from "../../../src/tools/files/edit-plan.ts";
import { readFilesSettings } from "../../../src/tools/files/settings.ts";
import { ReadRegistry } from "../../../src/tools/files/state.ts";
import { MARK_FULL } from "../../../src/tools/files/marking.ts";
import { Fixture } from "./helpers.ts";

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
});
afterEach(() => {
  fixture.dispose();
});

const SHORT_HASH = "[0-9a-f]{8}";
const HEADER = "# " + MARK_FULL + "\n";

/** Rejestruje odczyt pliku (pełny albo z zakresami). */
function markRead(path: string, ranges?: number[][]): void {
  const raw = readFileSync(path);
  new ReadRegistry(readFilesSettings(fixture.env), "sess-files", () => fixture.clock.now(), fixture.env).recordRead(path, createHash("sha256").update(raw).digest("hex"), statSync(path).mtimeMs / 1000, raw.length, ranges !== undefined, ranges);
}

/** Zapisuje plik i rejestruje odczyt. */
function make(name: string, content: string | Uint8Array, read = true): string {
  const path = fixture.put(name, content);
  if (read) markRead(path);
  return path;
}

/** Wywołanie Edit. */
async function edit(path: string, fields: Record<string, unknown>) {
  return fixture.call("Edit", { file_path: path, ...fields });
}

/** Błąd Edit (kod, komunikat, podpowiedź). */
async function editError(path: string, fields: Record<string, unknown>) {
  return fixture.error("Edit", { file_path: path, ...fields });
}

describe("Edit replace", () => {
  test("a single replacement gives the confirmation grammar, marks the file once and registers the new content", async () => {
    const path = make("a.py", "x = 1\ny = 2\n");
    const result = await edit(path, { old_string: "y = 2", new_string: "y = 3" });
    expect(result.text).toMatch(new RegExp("^OK 1x " + SHORT_HASH + " \\+1-1 undo=" + SHORT_HASH + "$"));
    expect(readFileSync(path, "utf-8")).toBe(HEADER + "x = 1\ny = 3\n");
    expect(result.view.root.kind).toBe("diff");
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "changed: +1/−1 lines" }]);
    const again = await edit(path, { old_string: "y = 3", new_string: "y = 4" });
    expect(again.text).toMatch(/^OK 1x/);
    expect(readFileSync(path, "utf-8")).toBe(HEADER + "x = 1\ny = 4\n");
    expect(fixture.emitted.filter((view) => view.root.title === "change")).toHaveLength(2);
  });

  test("editing requires a read in the session, detects changes after the read and honours expect_sha256", async () => {
    const path = make("a.txt", "abc", false);
    const error = await editError(path, { old_string: "b", new_string: "x" });
    expect(error.code).toBe("stale");
    expect(error.message).toContain("read");
    expect(readFileSync(path, "utf-8")).toBe("abc");
    expect((await editError(path, { old_string: "b", new_string: "x", expect_sha256: "f".repeat(64) })).code).toBe("stale");
    await edit(path, { old_string: "b", new_string: "x", expect_sha256: createHash("sha256").update("abc").digest("hex") });
    expect(readFileSync(path, "utf-8")).toBe("axc");
    writeFileSync(path, "axcd");
    expect((await editError(path, { old_string: "a", new_string: "z" })).code).toBe("stale");
  });

  test("ambiguous matches list lines and change nothing; occurrence, replace_all and expected_count disambiguate", async () => {
    const path = make("a.txt", "X\nbar\nY\nX\n");
    const error = await editError(path, { old_string: "X", new_string: "Z" });
    expect(error.code).toBe("ambiguous");
    expect(error.message).toContain("lines 1, 4");
    expect(readFileSync(path, "utf-8")).toBe("X\nbar\nY\nX\n");
    await edit(path, { old_string: "X", new_string: "Z", expected_count: 2 });
    expect(readFileSync(path, "utf-8")).toBe("Z\nbar\nY\nZ\n");
    expect((await editError(path, { old_string: "Z", new_string: "Q", occurrence: 5 })).code).toBe("no_match");
    expect((await editError(path, { old_string: "Z", new_string: "Q", occurrence: 1, replace_all: true })).code).toBe("invalid_argument");
    expect((await editError(path, { old_string: "Z", new_string: "Q", expected_count: 3 })).code).toBe("ambiguous");
    await edit(path, { old_string: "Z", new_string: "Q", occurrence: 2 });
    expect(readFileSync(path, "utf-8")).toBe("Z\nbar\nY\nQ\n");
    await edit(path, { old_string: "Z", new_string: "W", replace_all: true });
    expect(readFileSync(path, "utf-8")).toBe("W\nbar\nY\nQ\n");
  });

  test("the match limit is exceeded only above EDIT_MAX_MATCHES and the number of matches equal to the limit is accepted", async () => {
    fixture.setEnv("DANACO_TOOLS_FILES_EDIT_MAX_MATCHES", "2");
    const path = make("limit.txt", "a\na\n");
    await edit(path, { old_string: "a", new_string: "b", replace_all: true });
    expect(readFileSync(path, "utf-8")).toBe("b\nb\n");
    const over = make("over.txt", "a\na\na\n");
    const error = await editError(over, { old_string: "a", new_string: "b", replace_all: true });
    expect(error.code).toBe("limit");
    expect(error.message).toContain("more than 2 matches");
    expect(readFileSync(over, "utf-8")).toBe("a\na\na\n");
  });

  test("regex with groups replaces all, invalid patterns and group references are refused and a no-op gives 0x", async () => {
    const path = make("a.txt", "v1.2.3\nv4.5.6\n");
    await edit(path, { old_string: "v(\\d+)\\.(\\d+)\\.\\d+", new_string: "$2/$1", regex: true, replace_all: true });
    expect(readFileSync(path, "utf-8")).toBe("2/1\n5/4\n");
    await edit(path, { old_string: "(\\d)/(\\d)", new_string: "\\2-\\1", regex: true, replace_all: true });
    expect(readFileSync(path, "utf-8")).toBe("1-2\n4-5\n");
    expect((await editError(path, { old_string: "(", new_string: "x", regex: true })).code).toBe("invalid_argument");
    expect((await editError(path, { old_string: "(\\d)", new_string: "$5", regex: true, replace_all: true })).code).toBe("invalid_argument");
    const idempotent = await edit(path, { old_string: "(1-2)", new_string: "$1", regex: true });
    expect(idempotent.text).toMatch(new RegExp("^OK 1x " + SHORT_HASH + " \\+0-0$"));
  });

  test("no match is diagnosed: tabs versus spaces, closest fragment with line_range hint and letter case", async () => {
    const tabs = make("a.py", "def f():\n\tif x:\n\t\treturn 1\n");
    const whitespace = await editError(tabs, { old_string: "    if x:\n        return 1", new_string: "pass" });
    expect(whitespace.code).toBe("no_match");
    expect(whitespace.message).toContain("whitespace");
    expect(whitespace.message).toContain("tabs");
    expect(whitespace.hint).toContain("whitespace=");
    expect(whitespace.message.length).toBeLessThanOrEqual(400);
    const closest = await editError(make("b.py", "alpha = 1\nbeta_value = compute(2)\ngamma = 3\n"), { old_string: "beta_value = compute(3)", new_string: "x" });
    expect(closest.message).toMatch(/Closest fragment: lines 2–2 \(\d+%\)/);
    expect(closest.hint).toContain("line_range=[2,2]");
    expect((await editError(make("c.txt", "Hello World\n"), { old_string: "hello world", new_string: "x" })).message).toContain("letter case");
    expect((await editError(make("d.txt", "a\nb\n"), { old_string: "a\r\nb", new_string: "x" })).message).toContain("CRLF");
  });

  test("the similarity of the closest fragment counts code points, so characters outside the BMP do not lower it", async () => {
    const error = await editError(make("emoji.txt", "😀😀😀😀\n"), { old_string: "😀😀😀x", new_string: "y" });
    expect(error.message).toContain("Closest fragment: lines 1–1 (75%)");
  });

  test("whitespace modes trailing, indent and normalize match and reindent the replacement", async () => {
    const tabs = make("a.py", "def f():\n\tif x:\n\t\treturn 1\n");
    await edit(tabs, { old_string: "    if x:\n        return 1", new_string: "    if y:\n        return 2", whitespace: "indent" });
    expect(readFileSync(tabs, "utf-8")).toBe(HEADER + "def f():\n\tif y:\n\t\treturn 2\n");
    const spaced = make("b.txt", "alfa   beta\ngamma\n");
    await edit(spaced, { old_string: "alfa beta gamma", new_string: "X", whitespace: "normalize" });
    expect(readFileSync(spaced, "utf-8")).toBe("X\n");
    const trailing = make("c.txt", "line  \nnext\n");
    await edit(trailing, { old_string: "line\nnext", new_string: "A\nB", whitespace: "trailing" });
    expect(readFileSync(trailing, "utf-8")).toBe("A\nB\n");
    expect(reindent("    a\n        b", "    x\n        y", "\tx\n\t\ty")).toBe("\ta\n\t\tb");
    expect(reindent("\ta\n\t\tb", "\tx\n\t\ty", "    x\n        y")).toBe("    a\n        b");
    const word = make("d.txt", "id idx id_\nid\n");
    await edit(word, { old_string: "id", new_string: "ID", replace_all: true, whole_word: true });
    expect(readFileSync(word, "utf-8")).toBe("ID idx id_\nID\n");
    const inLines = make("e.txt", "foo\nbar\nfoo\n");
    await edit(inLines, { old_string: "foo", new_string: "X", in_lines: [3, 3] });
    expect(readFileSync(inLines, "utf-8")).toBe("foo\nbar\nX\n");
    expect((await editError(inLines, { old_string: "foo", new_string: "Y", in_lines: [1, 9] })).code).toBe("invalid_argument");
  });

  test("argument validation rejects conflicting and missing fields and a CRLF file is edited with LF fields", async () => {
    const path = make("a.txt", "a\n");
    for (const fields of [{ new_string: "x" }, { old_string: "a" }, { old_string: "a", new_string: "a" }, { old_string: "a", new_string: "b", line_range: [1, 1] }, { line_range: [2, 1], new_string: "x" }, { insert_after: "a", insert_before: "a", new_string: "x" }, { old_string: "a", new_string: "b", regex: true, whitespace: "normalize" }, { insert_after: "", new_string: "x" }])
      expect((await editError(path, fields)).code).toBe("invalid_argument");
    expect(readFileSync(path, "utf-8")).toBe("a\n");
    const crlf = make("c.txt", "one\r\ntwo\r\n");
    await edit(crlf, { old_string: "two\r\n", new_string: "three\r\n" });
    expect(readFileSync(crlf, "utf-8")).toBe("one\r\nthree\r\n");
    const cp = make("p.txt", new Uint8Array([0x7a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6, 0x0a]));
    expect((await editError(cp, { old_string: "zażółć", new_string: "→" })).message).toContain("cp1250");
  });
});

describe("Edit lines, inserts and batches", () => {
  test("line_range replaces or deletes lines and inserts work relative to anchors and line numbers", async () => {
    const path = make("a.txt", "1\n2\n3\n4\n");
    await edit(path, { line_range: [2, 3], new_string: "X\nY" });
    expect(readFileSync(path, "utf-8")).toBe("1\nX\nY\n4\n");
    await edit(path, { line_range: [2, 3], new_string: "" });
    expect(readFileSync(path, "utf-8")).toBe("1\n4\n");
    expect((await editError(path, { line_range: [1, 9], new_string: "x" })).code).toBe("invalid_argument");
    const py = make("b.py", "import os\n\ndef f():\n    pass\n");
    await edit(py, { insert_after: "import os", new_string: "import sys" });
    await edit(py, { insert_before: "def f():", new_string: "# comment" });
    await edit(py, { at_line: 1, new_string: "# header" });
    expect(readFileSync(py, "utf-8")).toBe("# header\n" + HEADER + "import os\nimport sys\n\n# comment\ndef f():\n    pass\n");
    expect((await editError(py, { insert_after: "no such line", new_string: "x" })).code).toBe("no_match");
    const twice = make("c.txt", "x\ny\nx\n");
    expect((await editError(twice, { insert_after: "x", new_string: "z" })).code).toBe("ambiguous");
    await edit(twice, { insert_after: "x", new_string: "z", at_line: 3 });
    expect(readFileSync(twice, "utf-8")).toBe("x\ny\nx\nz\n");
    const tail = make("d.txt", "a\nb");
    await edit(tail, { insert_after: "b", new_string: "c" });
    expect(readFileSync(tail, "utf-8")).toBe("a\nb\nc");
    expect((await editError(tail, { at_line: 9, new_string: "x" })).code).toBe("invalid_argument");
  });

  test("a partial read allows old_string edits but line-based edits need the read ranges", async () => {
    const path = make("a.txt", "a\nb\nc\nd\n", false);
    markRead(path, [[1, 2]]);
    for (const fields of [{ line_range: [3, 3], new_string: "x" }, { line_range: [2, 3], new_string: "x" }, { insert_after: "c", new_string: "x" }, { insert_before: "d", new_string: "x" }, { at_line: 4, new_string: "x" }])
      expect((await editError(path, fields)).code).toBe("stale");
    expect(readFileSync(path, "utf-8")).toBe("a\nb\nc\nd\n");
    await edit(path, { old_string: "d", new_string: "X" });
    expect(readFileSync(path, "utf-8")).toBe("a\nb\nc\nX\n");
    markRead(path, [[1, 2]]);
    await edit(path, { line_range: [1, 2], new_string: "x\n" });
    expect(readFileSync(path, "utf-8")).toBe("x\nc\nX\n");
    const other = make("b.txt", "a\nb\n", false);
    markRead(other, []);
    expect((await editError(other, { line_range: [1, 1], new_string: "x" })).code).toBe("stale");
    await edit(other, { old_string: "b", new_string: "x" });
    expect(readFileSync(other, "utf-8")).toBe("a\nx\n");
  });

  test("a transaction applies every change or none, reports the failing change, skips with on_missing and rejects overlaps", async () => {
    const path = make("a.txt", "a\nb\nc\n");
    const result = await edit(path, { edits: [{ old_string: "a", new_string: "A" }, { old_string: "c", new_string: "C" }, { old_string: "A", new_string: "AA" }] });
    expect(readFileSync(path, "utf-8")).toBe("AA\nb\nC\n");
    expect((result.data as Record<string, unknown>)["replacements"]).toBe(3);
    const before = statSync(path).mtimeMs;
    const failure = await editError(path, { edits: [{ old_string: "AA", new_string: "x" }, { old_string: "none", new_string: "x" }, { old_string: "C", new_string: "x" }] });
    expect(failure.code).toBe("no_match");
    expect(failure.message).toMatch(/^Zero changes written; change 2 of 3/);
    expect(statSync(path).mtimeMs).toBe(before);
    expect(readdirSync(fixture.work).filter((name) => name.startsWith(".dcc-tmp-"))).toEqual([]);
    const skipped = await edit(path, { edits: [{ old_string: "none", new_string: "x", on_missing: "skip" }, { old_string: "b", new_string: "B" }] });
    expect((skipped.data as Record<string, unknown>)["skipped"]).toEqual([1]);
    expect(readFileSync(path, "utf-8")).toBe("AA\nB\nC\n");
    expect((await editError(path, { apply: "independent", edits: [{ old_string: "AA", new_string: "x" }, { old_string: "A", new_string: "y", replace_all: true }] })).code).toBe("invalid_argument");
    expect((await editError(path, { old_string: "a", new_string: "b", edits: [{ old_string: "a", new_string: "b" }] })).code).toBe("invalid_argument");
    expect((await editError(path, { edits: [{ old_string: "a", new_string: "b", unknown: 1 }] })).code).toBe("invalid_argument");
    expect((await editError(path, { edits: [] })).code).toBe("invalid_argument");
    fixture.setEnv("DANACO_TOOLS_FILES_EDIT_BATCH", "0");
    expect((await editError(path, { edits: [{ old_string: "AA", new_string: "b" }] })).code).toBe("disabled");
    const sequential = computeEdits("a b", [operation({ old: "a", new: "b" }), operation({ old: "b b", new: "c" })], "sequential", true, { maxMatches: 100, listLines: 6, closestMinRatio: 50, closestScanLines: 100 }, 400, 200);
    expect(sequential.text).toBe("c");
  });
});

describe("Edit undo, dry_run, files and validation", () => {
  test("undo restores the previous content, removes a file created by edit and is refused after external changes", async () => {
    const path = make("a.txt", "before\n");
    const first = (await edit(path, { old_string: "before", new_string: "after" })).data as Record<string, unknown>;
    const result = await edit(path, { undo: first["undo_id"] });
    expect(result.text).toMatch(new RegExp("^OK undo " + SHORT_HASH + "$"));
    expect(readFileSync(path, "utf-8")).toBe("before\n");
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "restored (undo " + first["undo_id"] + ")" }]);
    const other = make("b.txt", "other\n");
    const second = ((await edit(path, { old_string: "before", new_string: "again" })).data as Record<string, unknown>)["undo_id"];
    expect((await editError(other, { undo: second })).code).toBe("invalid_argument");
    writeFileSync(path, "external\n");
    expect((await editError(path, { undo: second })).code).toBe("stale");
    expect((await editError(path, { undo: "deadbeef" })).code).toBe("not_found");
    expect((await editError(path, { undo: "zz" })).code).toBe("invalid_argument");
    const created = join(fixture.work, "created.txt");
    const creation = await edit(created, { old_string: "", new_string: "text\n" });
    expect(readFileSync(created, "utf-8")).toBe("text\n");
    expect((await edit(created, { undo: (creation.data as Record<string, unknown>)["undo_id"] })).text).toBe("OK undo -");
    expect(existsSync(created)).toBe(false);
    expect((await editError(created, { old_string: "a", new_string: "b" })).code).toBe("not_found");
    fixture.setEnv("DANACO_TOOLS_FILES_EDIT_UNDO_KEEP", "0");
    expect(((await edit(other, { old_string: "other", new_string: "x" })).data as Record<string, unknown>)["undo_id"]).toBe("");
  });

  test("dry_run returns a diff without writing; context_lines and diff=unified add content to the result", async () => {
    const path = make("a.txt", "one\ntwo\n");
    const before = readFileSync(path, "utf-8");
    const result = await edit(path, { old_string: "two", new_string: "three", dry_run: true });
    expect((result.text ?? "").split("\n")[0]).toMatch(new RegExp("^DRY 1x " + SHORT_HASH + " \\+1-1$"));
    expect(result.text).toContain("-two");
    expect(result.text).toContain("+three");
    expect(readFileSync(path, "utf-8")).toBe(before);
    expect((result.data as Record<string, unknown>)["undo_id"]).toBe("");
    expect((result.data as Record<string, unknown>)["links"]).toEqual([{ path, description: "preview (dry_run)" }]);
    expect(fixture.permissionRequests).toEqual([]);
    const numbered = make("b.txt", "1\n2\n3\n4\n5\n6\n7\n");
    const text = (await edit(numbered, { old_string: "4", new_string: "X", context_lines: 1, diff: "unified" })).text ?? "";
    expect(text).toContain("@@");
    expect(text).toContain("3\t3\n4\tX\n5\t5");
  });

  test("missing files, directories, binaries, unreadable files and protected paths give their codes and symlinks edit the target", async () => {
    expect((await editError(join(fixture.work, "missing.txt"), { old_string: "a", new_string: "b" })).code).toBe("not_found");
    expect((await editError(fixture.work, { old_string: "a", new_string: "b" })).code).toBe("invalid_argument");
    expect((await editError(make("a.bin", Buffer.from([0, 1, 2, ...Buffer.from("binary")])), { old_string: "binary", new_string: "x" })).code).toBe("binary");
    fixture.put(".ssh/id_rsa", "KEY x\n");
    expect((await editError(join(fixture.work, ".ssh", "id_rsa"), { old_string: "x", new_string: "y" })).code).toBe("protected_path");
    const denial = await editError(join(fixture.work, ".ssh", "missing"), { old_string: "a", new_string: "b" });
    expect(denial.message).not.toContain("does not exist");
    const real = make("real.txt", "abc");
    const link = join(fixture.work, "link.txt");
    symlinkSync(real, link);
    await edit(link, { old_string: "b", new_string: "X" });
    expect(readFileSync(real, "utf-8")).toBe("aXc");
    expect(statSync(link, { throwIfNoEntry: true }).isFile()).toBe(true);
  });

  test("syntax validation warns or rejects after an edit and backup adds a copy link", async () => {
    const path = make("a.py", "x = 1\n");
    const warn = await edit(path, { old_string: "x = 1", new_string: "x = (" });
    if (Bun.which("python3") !== null) expect(warn.text).toContain("warn: py:");
    markRead(path);
    const json = make("b.json", '{"a": 1}');
    expect((await editError(json, { old_string: "1", new_string: "", validate: "reject" })).code).toBe("invalid_argument");
    expect(readFileSync(json, "utf-8")).toBe('{"a": 1}');
    const backups = join(fixture.root, "backups");
    fixture.setEnv("DANACO_TOOLS_FILES_BACKUP_DIR", backups);
    const result = await edit(json, { old_string: "1", new_string: "2", backup: true });
    const links = (result.data as Record<string, unknown>)["links"] as { description: string }[];
    expect(links.map((link) => link.description)).toEqual(["changed: +1/−1 lines", "backup copy"]);
    expect(readdirSync(backups)).toHaveLength(1);
  });

  test("parallel edits of one file are serialised and none is lost", async () => {
    const path = make("a.txt", Array.from({ length: 8 }, (_, n) => "line " + n + "\n").join(""));
    fixture.setEnv("DANACO_TOOLS_FILES_STALE_CHECK", "0");
    await Promise.all(Array.from({ length: 8 }, (_, n) => edit(path, { old_string: "line " + n, new_string: "change " + n })));
    expect(readFileSync(path, "utf-8")).toBe(Array.from({ length: 8 }, (_, n) => "change " + n + "\n").join(""));
  });
});
