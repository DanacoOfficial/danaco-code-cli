// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przelewu wyniku: oznaczenia, katalog i plik nadwyżki, ucięcie do limitu oraz zbiór
// odnośników bieżącego wywołania.

import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { deliver, finalizeText, LinkCollector, linesIn, MARK_FULL, MARK_SHORT, overflowDir, stampText, storeOverflow, stripMark } from "../../../src/tools/core/index.ts";
import { plainRuntime, tempRoot, testRuntime } from "./helpers.ts";

test("stampText adds the full or short mark once and stripMark removes it", () => {
  expect(stampText("x")).toBe(MARK_SHORT + "\nx");
  expect(stampText("x", "verbose")).toBe(MARK_FULL + "\nx");
  expect(stampText(stampText("x"))).toBe(MARK_SHORT + "\nx");
  expect(stripMark(MARK_FULL + "\nx\ny")).toBe("x\ny");
  expect(stripMark("x\ny")).toBe("x\ny");
  expect(stripMark("bez nowej linii")).toBe("bez nowej linii");
  expect(linesIn("")).toBe(0);
  expect(linesIn("a")).toBe(1);
  expect(linesIn("a\nb\n")).toBe(2);
});

test("deliver keeps short text, writes long text to a private file in the named directory and names the read tool", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root, { DANACO_TOOLS_CORE_READ_TOOL: "mcp__danaco-files-mcp__danaco_read" });
    const collector = new LinkCollector(runtime);
    const text = Array.from({ length: 2000 }, (_value, index) => "wiersz " + String(index).padStart(5, "0")).join("\n");
    const result = deliver(text, "test", undefined, { directoryName: "danaco-programs-results", runtime, collector });
    expect((result.split("\n[… shown")[0] ?? "").length).toBeLessThanOrEqual(10000);
    expect(result).toContain("(read the file with the mcp__danaco-files-mcp__danaco_read tool)");
    const path = (result.split("full content: ")[1] ?? "").split(" (read the file")[0] ?? "";
    expect(readFileSync(path, "utf8")).toBe(text);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(basename(dirname(path))).toBe("danaco-programs-results");
    expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    expect(basename(path)).toMatch(/^test-\d{8}-\d{6}-[0-9a-f]{6}\.txt$/);
    expect(collector.take()[0]).toEqual([{ path, description: "result overflow (2000 lines)", kind: "overflow", rel: "" }]);
    expect(deliver("krótki", "t", undefined, { runtime, collector: new LinkCollector(runtime) })).toBe("krótki");
  } finally {
    cleanup();
  }
});

test("deliver respects the Code CLI limit, cuts on a line boundary and reports when the remainder was not saved", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root, { MAX_MCP_OUTPUT_TOKENS: "4000" });
    const result = deliver(Array.from({ length: 150 }, () => "x".repeat(99)).join("\n"), "test", 10000, { runtime, collector: new LinkCollector(runtime) });
    expect((result.split("\n[… shown")[0] ?? "").length).toBeLessThanOrEqual(6400);
    expect(result).toContain("[… shown");
    expect(result).toMatch(/\[… shown \d+ of 14999 characters; full content: /);
    writeFileSync(join(root, "blocked"), "file");
    const failing = testRuntime(root, { TMPDIR: join(root, "blocked") });
    const unsaved = deliver(Array.from({ length: 3000 }, () => "wiersz").join("\n"), "t", undefined, { runtime: failing, collector: new LinkCollector(runtime) });
    expect(unsaved.endsWith("full content was not saved]")).toBe(true);
    expect(storeOverflow("x", "tekst", undefined, failing, new LinkCollector(failing))).toBe("");
  } finally {
    cleanup();
  }
});

test("finalizeText cuts on a line boundary, stores the full text and appends one control line", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root);
    const collector = new LinkCollector(runtime);
    const [text, cut, path] = finalizeText(Array.from({ length: 100 }, () => "linia").join("\n"), 100, "x", { runtime, collector });
    expect(cut).toBe(true);
    expect(text.split("\n").at(-1)).toMatch(/^…\[\+\d+L, file=.+\]$/);
    expect(readFileSync(path, "utf8").split("\n").length - 1).toBe(99);
    expect(collector.take()[0][0]?.description).toBe("result overflow (100 lines)");
    expect(finalizeText("krótki", 100, "x", { runtime, collector: new LinkCollector(runtime) })).toEqual(["krótki", false, ""]);
    writeFileSync(join(root, "blocked"), "file");
    const [unsaved, unsavedCut, unsavedPath] = finalizeText("a\nb\nc\nd", 3, "x", { runtime: testRuntime(root, { TMPDIR: join(root, "blocked") }), collector: new LinkCollector(runtime) });
    expect([unsaved, unsavedCut, unsavedPath]).toEqual(["a\n…[+4L]", true, ""]);
  } finally {
    cleanup();
  }
});

test("old overflow files are removed and files that cannot be inspected are skipped", () => {
  const { root, cleanup } = tempRoot();
  try {
    const runtime = testRuntime(root);
    const directory = overflowDir(undefined, runtime);
    expect(directory).toBe(join(root, "danaco-tools-results"));
    const old = join(directory, "old-result.txt");
    writeFileSync(old, "stare");
    const longAgo = runtime.clock.now() / 1000 - 172800 - 60;
    utimesSync(old, longAgo, longAgo);
    const fresh = join(directory, "fresh-result.txt");
    writeFileSync(fresh, "nowe");
    const recent = runtime.clock.now() / 1000 - 10;
    utimesSync(fresh, recent, recent);
    expect(storeOverflow("fresh", "nowe", undefined, runtime, new LinkCollector(runtime))).not.toBe("");
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(overflowDir("x", plainRuntime({ HOME: root }))).toBe(join(root, ".cache", "x"));
  } finally {
    cleanup();
  }
});

test("LinkCollector gathers core and tool links, trims descriptions and clears on take", () => {
  const collector = new LinkCollector(plainRuntime({ DANACO_TOOLS_CORE_LINK_DESCRIPTION_MAX: "5" }));
  collector.note("/a", "plik", "session", "rel/a");
  collector.add("danaco://x", "bardzo długi opis", "text/plain", "x");
  const [core, tool] = collector.take();
  expect(core).toEqual([{ path: "/a", description: "plik", kind: "session", rel: "rel/a" }]);
  expect(tool).toEqual([{ path: "danaco://x", description: "bardz", mime: "text/plain", name: "x" }]);
  expect(collector.take()).toEqual([[], []]);
  collector.note("/b", "inny");
  collector.begin();
  expect(collector.take()).toEqual([[], []]);
});
