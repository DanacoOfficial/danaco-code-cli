// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy zapisu wyniku pod celem save_to: katalogi wyników, dozwolone korzenie, kolizje nazw,
// nadpisywanie, podgląd oraz odnośniki do zapisanych plików.

import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { installSecretsGuard, LinkCollector, MARK_FULL, PolicyDenied, resolveSaveTarget, safeSession, SaveError, saveRoots, saveText, sessionDir, sizeText } from "../../../src/tools/core/index.ts";
import type { CoreRuntime } from "../../../src/tools/core/index.ts";
import { tempRoot, testRuntime } from "./helpers.ts";

/** Kontekst testowy z katalogiem wyników i wpisem chronionym. */
function setup(root: string, extra: Record<string, string> = {}): { runtime: CoreRuntime; results: string; outside: string } {
  const results = join(root, "activity");
  const outside = join(root, "outside");
  mkdirSync(outside);
  const runtime = testRuntime(root, { DANACO_TOOLS_CORE_RESULTS_DIR: results, DANACO_TOOLS_CORE_AUDIT_FILE: join(root, "audit.jsonl"), DANACO_TOOLS_FILES_PATHS_PROTECTED: join(root, "protected"), ...extra });
  return { runtime, results, outside };
}

beforeEach(() => installSecretsGuard(null, "test"));

test("a relative save_to path is written under the session files directory with the mark, size, hash and modes", () => {
  const { root, cleanup } = tempRoot();
  try {
    const { runtime, results } = setup(root);
    const collector = new LinkCollector(runtime);
    const result = saveText("a\nb\nc\n", "report/result.txt", "session-1", { tool: "danaco_grep", runtime, collector });
    const expected = join(results, "session-1", "files", "report", "result.txt");
    expect(result.saved_to).toBe(expected);
    expect(readFileSync(expected, "utf8").split("\n").slice(1).join("\n")).toBe("a\nb\nc\n");
    expect([result.bytes, result.lines, result.sha8.length]).toEqual([Buffer.byteLength(MARK_FULL + "\n") + 6, 3, 8]);
    expect(statSync(expected).mode & 0o007).toBe(0);
    expect(statSync(expected).mode & 0o600).toBe(0o600);
    expect(collector.take()[0]).toEqual([{ path: expected, description: "save_to write (" + sizeText(result.bytes) + ")", kind: "session", rel: "report/result.txt" }]);
    expect(sessionDir("s", false, runtime.env)).toBe(join(results, "s"));
  } finally {
    cleanup();
  }
});

test("the preview is limited by the setting, by the call and shows everything on request", () => {
  const { root, cleanup } = tempRoot();
  try {
    const { runtime } = setup(root);
    const text = Array.from({ length: 30 }, (_value, index) => "w" + index).join("\n");
    expect(saveText(text, "a.txt", "s", { runtime, collector: new LinkCollector(runtime) }).preview.split("\n")).toEqual(Array.from({ length: 10 }, (_value, index) => "w" + index));
    expect(saveText(text, "b.txt", "s", { runtime: { ...runtime, env: { ...runtime.env, DANACO_TOOLS_CORE_SAVE_PREVIEW_LINES: "3" } }, collector: new LinkCollector(runtime) }).preview.split("\n")).toHaveLength(3);
    expect(saveText(text, "c.txt", "s", { runtime, fullPreview: true, collector: new LinkCollector(runtime) }).preview.split("\n")).toHaveLength(30);
    expect(saveText(text, "d.txt", "s", { runtime, previewLines: 2, collector: new LinkCollector(runtime) }).preview).toBe("w0\nw1");
    expect(saveText(text, "e.txt", "s", { runtime: { ...runtime, env: { ...runtime.env, DANACO_TOOLS_CORE_SAVE_PREVIEW_LINES: "abc" } }, collector: new LinkCollector(runtime) }).preview.split("\n")).toHaveLength(10);
  } finally {
    cleanup();
  }
});

test("a name collision gets a numeric suffix unless overwrite is enabled, which replaces the file in place", () => {
  const { root, cleanup } = tempRoot();
  try {
    const { runtime } = setup(root);
    const first = saveText("1", "x.txt", "s", { runtime, collector: new LinkCollector(runtime) }).saved_to;
    const second = saveText("2", "x.txt", "s", { runtime, collector: new LinkCollector(runtime) }).saved_to;
    const third = saveText("3", "x.txt", "s", { runtime, collector: new LinkCollector(runtime) }).saved_to;
    expect([first, second, third].map((path) => basename(path))).toEqual(["x.txt", "x-2.txt", "x-3.txt"]);
    const again = saveText("new", "x.txt", "s", { runtime: { ...runtime, env: { ...runtime.env, DANACO_TOOLS_CORE_SAVE_TO_OVERWRITE: "1" } }, collector: new LinkCollector(runtime) }).saved_to;
    expect(again).toBe(first);
    expect(readFileSync(first, "utf8").split("\n").slice(1).join("\n")).toBe("new");
    expect(readdirSync(dirname(first)).sort()).toEqual(["x-2.txt", "x-3.txt", "x.txt"]);
    const limited = { ...runtime, env: { ...runtime.env, DANACO_TOOLS_CORE_SAVE_NAME_ATTEMPTS: "3" } };
    expect(() => saveText("4", "x.txt", "s", { runtime: limited, collector: new LinkCollector(runtime) })).toThrow(SaveError);
    const stamped = saveText("Danaco Agent [danaco-agent-5-0] · Danaco Code CLI\nbody", "m.txt", "s", { runtime, collector: new LinkCollector(runtime) });
    expect(readFileSync(stamped.saved_to, "utf8")).toBe("Danaco Agent [danaco-agent-5-0] · Danaco Code CLI\nbody");
  } finally {
    cleanup();
  }
});

test("relative traversal, the directory itself, empty values and symlink escapes are rejected without creating files", () => {
  const { root, cleanup } = tempRoot();
  try {
    const { runtime, results, outside } = setup(root);
    for (const value of ["../x.txt", "a/../../x.txt", ".", "", "  ", "a\u0000b", 5, null]) {
      expect(() => saveText("x", value as string, "s", { runtime, collector: new LinkCollector(runtime) })).toThrow(SaveError);
    }
    try {
      resolveSaveTarget("", "s", "", runtime);
    } catch (failure) {
      expect((failure as SaveError).code).toBe("invalid_argument");
    }
    const base = join(results, "s", "files");
    mkdirSync(base, { recursive: true });
    symlinkSync(outside, join(base, "link"));
    expect(() => saveText("x", "link/leak.txt", "s", { runtime, collector: new LinkCollector(runtime) })).toThrow(SaveError);
    expect(readdirSync(outside)).toEqual([]);
  } finally {
    cleanup();
  }
});

test("absolute paths are accepted only inside the results directory or the configured roots", () => {
  const { root, cleanup } = tempRoot();
  try {
    const { runtime, results, outside } = setup(root);
    expect(() => saveText("x", join(outside, "a.txt"), "s", { runtime, collector: new LinkCollector(runtime) })).toThrow(SaveError);
    const inside = saveText("x", join(results, "s", "custom.txt"), "s", { runtime, collector: new LinkCollector(runtime) });
    expect(existsSync(inside.saved_to)).toBe(true);
    const collector = new LinkCollector(runtime);
    const extra = saveText("x", join(outside, "a.txt"), "s", { runtime: { ...runtime, env: { ...runtime.env, DANACO_TOOLS_CORE_SAVE_TO_ROOTS: outside } }, collector });
    expect(extra.saved_to).toBe(join(outside, "a.txt"));
    expect(collector.take()[0][0]?.kind).toBe("file");
    expect(saveRoots({ ...runtime.env, DANACO_TOOLS_CORE_SAVE_TO_ROOTS: "~/r1:" + outside + ": " })).toEqual([results, join(root, "home", "r1"), outside]);
  } finally {
    cleanup();
  }
});

test("a protected target is rejected by the path policy before any file is created", () => {
  const { root, cleanup } = tempRoot();
  try {
    const { runtime } = setup(root);
    const protectedDir = join(root, "protected");
    mkdirSync(protectedDir);
    expect(() => saveText("x", join(protectedDir, "a.txt"), "s", { runtime: { ...runtime, env: { ...runtime.env, DANACO_TOOLS_CORE_SAVE_TO_ROOTS: protectedDir } }, collector: new LinkCollector(runtime) })).toThrow(PolicyDenied);
    expect(readdirSync(protectedDir)).toEqual([]);
  } finally {
    cleanup();
  }
});

test("safeSession sanitises identifiers and sizeText formats bytes, kilobytes and megabytes with a decimal comma", () => {
  expect(safeSession("../../etc", {})).not.toContain("/");
  expect(safeSession("../../etc", {})).toBe("_.._etc");
  expect(safeSession("", {})).toBe("bez-sesji");
  expect(safeSession("a".repeat(100), {})).toHaveLength(80);
  expect(sizeText(10)).toBe("10 B");
  expect(sizeText(2048)).toBe("2,0 KB");
  expect(sizeText(3 * 1024 * 1024)).toBe("3,0 MB");
});
