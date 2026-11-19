// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy kanału podglądu sesji: zapis zdarzeń, deduplikacja, pliki diff z maskowaniem,
// rotacja dziennika oraz widok Markdown.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { emit, family, latest, previewDirectory, pruneDiffs, renderPreviewMarkdown, storeDiff, PREVIEW_KINDS, PREVIEW_STATES } from "../../../src/tools/core/index.ts";
import { plainRuntime, tempRoot, testRuntime } from "./helpers.ts";

/** Kontekst rdzenia z pustym środowiskiem dla wywołań bez ustawień. */
const RUNTIME = plainRuntime();

test("the preview directory lives under a writable DANACO_SESSION or under the session results directory", () => {
  const { root, cleanup } = tempRoot();
  try {
    const session = join(root, "session");
    mkdirSync(session);
    expect(previewDirectory(false, testRuntime(root, { DANACO_SESSION: session }))).toBe(join(session, "preview"));
    const fallback = testRuntime(root, { DANACO_TOOLS_CORE_RESULTS_DIR: join(root, "results"), DANACO_CODE_CLI_SESSION_ID: "abc" });
    expect(previewDirectory(true, fallback)).toBe(join(root, "results", "abc", "preview"));
    expect(statSync(join(root, "results", "abc", "preview", "diffs")).isDirectory()).toBe(true);
    expect(statSync(join(root, "results", "abc", "preview")).mode & 0o777).toBe(0o770);
  } finally {
    cleanup();
  }
});

test("emit writes a masked event to events.jsonl and the kind state file, dedupes by key and ignores unknown kinds", () => {
  const { root, cleanup } = tempRoot();
  try {
    const session = join(root, "session");
    mkdirSync(session);
    const runtime = testRuntime(root, { DANACO_SESSION: session });
    const event = emit("process", "Bash", "running", "ls", "GITHUB_TOKEN=abcdefghij12345", { job: "job-1", exit_code: null, tail: "", hits: [], extra: {} }, runtime);
    expect(event).toMatchObject({ tool: "Bash", family: "Bash", kind: "process", state: "running", target: "ls", summary: "GITHUB_TOKEN=[MASKED]", job: "job-1" });
    expect(event).not.toHaveProperty("exit_code");
    expect(event).not.toHaveProperty("tail");
    expect(event?.ts).toBe("2023-11-14T22:13:20.000Z");
    emit("process", "Bash", "ok", "ls", "done", { job: "job-1" }, runtime);
    emit("process", "Bash", "ok", "pwd", "other", { job: "job-2" }, runtime);
    emit("search", "SearchContent", "weird", "pattern", "3 hits", {}, runtime);
    const journal = readFileSync(join(session, "preview", "events.jsonl"), "utf8").trim().split("\n");
    expect(journal).toHaveLength(4);
    expect(statSync(join(session, "preview", "events.jsonl")).mode & 0o007).toBe(0);
    const processes = latest("process", runtime);
    expect(processes.map((item) => [item["job"], item["state"]])).toEqual([["job-2", "ok"], ["job-1", "ok"]]);
    expect(latest("search", runtime)[0]).toMatchObject({ state: "ok", family: "Search" });
    expect(emit("unknown", "X", "ok", "", "", {}, runtime)).toBeNull();
    expect(emit("process", "X", "ok", "", "", {}, { ...runtime, env: { ...runtime.env, DANACO_TOOLS_CORE_PREVIEW_ENABLED: "0" } })).toBeNull();
    expect(latest("missing", runtime)).toEqual([]);
    expect(PREVIEW_KINDS).toContain("git");
    expect(PREVIEW_STATES).toContain("stopped");
  } finally {
    cleanup();
  }
});

test("the state file keeps only the newest events per kind and the journal rotates beyond the byte limit", () => {
  const { root, cleanup } = tempRoot();
  try {
    const session = join(root, "session");
    mkdirSync(session);
    const runtime = testRuntime(root, { DANACO_SESSION: session, DANACO_TOOLS_CORE_PREVIEW_KEEP_PER_KIND: "2", DANACO_TOOLS_CORE_PREVIEW_MAX_BYTES: "300" });
    for (let index = 0; index < 4; index++) emit("search", "SearchFile", "ok", "t" + index, "s", {}, runtime);
    expect(latest("search", runtime).map((item) => item["target"])).toEqual(["t3", "t2"]);
    expect(existsSync(join(session, "preview", "events.jsonl.1"))).toBe(true);
  } finally {
    cleanup();
  }
});

test("storeDiff writes a masked, truncated private diff file and returns an empty path when disabled or empty", () => {
  const { root, cleanup } = tempRoot();
  try {
    const session = join(root, "session");
    mkdirSync(session);
    const runtime = testRuntime(root, { DANACO_SESSION: session, DANACO_TOOLS_CORE_PREVIEW_DIFF_MAX_BYTES: "80" });
    const path = storeDiff("/x/plik.py", "--- a\n+++ b\n+API_TOKEN=abcdefghijklmnopqrstuvwxyz\n+" + "y".repeat(100), runtime);
    expect(path).toMatch(/\/preview\/diffs\/\d{8}-\d{6}-\d+-\d{4}-plik\.py\.diff$/);
    const content = readFileSync(path, "utf8");
    expect(content).toContain("API_TOKEN=[MASKED: credential value]");
    expect(Buffer.byteLength(content)).toBeLessThanOrEqual(80);
    expect(content.endsWith("y".repeat(100))).toBe(false);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(storeDiff("/x/plik.py", "  \n", runtime)).toBe("");
    expect(storeDiff("/x/plik.py", "+a", { ...runtime, env: { ...runtime.env, DANACO_TOOLS_CORE_PREVIEW_ENABLED: "0" } })).toBe("");
    expect(storeDiff("", "+a", runtime)).toMatch(/-plik\.diff$/);
  } finally {
    cleanup();
  }
});

test("storeDiff prunes the diff directory after every write when the pruning interval equals 1", () => {
  const { root, cleanup } = tempRoot();
  try {
    const session = join(root, "session");
    mkdirSync(session);
    const runtime = testRuntime(root, { DANACO_SESSION: session, DANACO_TOOLS_CORE_PREVIEW_PRUNE_EVERY: "1", DANACO_TOOLS_CORE_PREVIEW_DIFFS_MAX_FILES: "2" });
    for (let index = 0; index < 4; index++) expect(storeDiff("/x/p" + index + ".txt", "+a", runtime)).not.toBe("");
    expect(readdirSync(join(session, "preview", "diffs")).filter((name) => name.endsWith(".diff"))).toHaveLength(2);
  } finally {
    cleanup();
  }
});

test("pruneDiffs removes the oldest diff files beyond the count and size limits and returns the number removed", () => {
  const { root, cleanup } = tempRoot();
  try {
    const folder = join(root, "diffs");
    mkdirSync(folder);
    for (let index = 0; index < 5; index++) {
      const path = join(folder, "d" + index + ".diff");
      writeFileSync(path, "x".repeat(100));
      utimesSync(path, index + 1, index + 1);
    }
    writeFileSync(join(folder, "note.txt"), "keep");
    expect(pruneDiffs(folder, 3, 10_000, RUNTIME)).toBe(2);
    expect(readdirSync(folder).sort()).toEqual(["d2.diff", "d3.diff", "d4.diff", "note.txt"]);
    expect(pruneDiffs(folder, 10, 250, RUNTIME)).toBe(1);
    expect(readdirSync(folder).sort()).toEqual(["d3.diff", "d4.diff", "note.txt"]);
    expect(pruneDiffs(join(root, "missing"), undefined, undefined, RUNTIME)).toBe(0);
  } finally {
    cleanup();
  }
});

test("renderPreviewMarkdown shows sections with the latest events, escapes pipes, links diffs and reports an empty preview", () => {
  const { root, cleanup } = tempRoot();
  try {
    const session = join(root, "session");
    mkdirSync(session);
    const runtime = testRuntime(root, { DANACO_SESSION: session });
    expect(renderPreviewMarkdown(runtime)).toBe("# Podgląd sesji\n\nBrak zdarzeń podglądu.\n");
    emit("change", "Edit", "ok", "/a|b.txt", "zmiana\nwielowierszowa", { diff_ref: "/d/1.diff" }, runtime);
    emit("process", "Bash", "ok", "ls", "x", {}, runtime);
    const markdown = renderPreviewMarkdown(runtime);
    expect(markdown.startsWith("# Podgląd sesji\n\n## Procesy\n")).toBe(true);
    expect(markdown).toContain("## Zmiany plików");
    expect(markdown).toContain("| 22:13:20 | ok | Edit | /a\\|b.txt | zmiana wielowierszowa ([diff](/d/1.diff)) |");
    expect(markdown.endsWith("\n")).toBe(true);
    emit("change", "Write", "ok", "/dir/a\nb.txt", "x", {}, runtime);
    expect(renderPreviewMarkdown(runtime)).toContain("| Write | /dir/a b.txt | x |");
  } finally {
    cleanup();
  }
});

test("emit returns null instead of throwing when the preview directory cannot be created", () => {
  const { root, cleanup } = tempRoot();
  try {
    writeFileSync(join(root, "blocked"), "file");
    const runtime = testRuntime(root, { DANACO_TOOLS_CORE_RESULTS_DIR: join(root, "blocked") });
    expect(emit("process", "Bash", "ok", "ls", "x", {}, runtime)).toBeNull();
    expect(storeDiff("/x/a.txt", "+a", runtime)).toBe("");
  } finally {
    cleanup();
  }
});

test("family returns the family of a tool name and an empty string for bare or unknown names", () => {
  expect(family("SearchContent")).toBe("Search");
  expect(family("Vm")).toBe("Vm");
  expect(family("Vmx")).toBe("");
  expect(family("Read")).toBe("");
  expect(family("Programs3d")).toBe("Programs");
});
