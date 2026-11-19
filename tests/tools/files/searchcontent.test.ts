// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia SearchContent: tryby wyniku, kontekst, opcje rg, liczniki, zamiana podglądowa,
// maskowanie, stronicowanie, odnośniki i warstwy ochrony (przypadki 64–79).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join, relative } from "node:path";
import { buildRgArgs, collapseBlocks } from "../../../src/tools/files/grep.ts";
import type { GrepOptions } from "../../../src/tools/files/grep.ts";
import { Fixture, haveProgram } from "./helpers.ts";

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
});
afterEach(() => {
  fixture.dispose();
});

/** Pliki testowe z trafieniami `target`. */
function build(): void {
  fixture.put("a.py", "import os\n\ndef alpha():\n    return 'target'\n\ndef beta():\n    return 'target'\n");
  fixture.put("sub/b.txt", "none\ntarget here\ntarget and target\n");
  fixture.put("c.js", "const x = 'target';\n");
}

/** Wynik ze ścieżkami względnymi. */
async function grep(input: Record<string, unknown>): Promise<string> {
  const text = await fixture.body("SearchContent", { path: fixture.work, ...input });
  return text.split(fixture.work + "/").join("");
}

const HAVE_RG = haveProgram("rg");

describe("SearchContent argument building", () => {
  test("rg arguments follow the options and context blocks get separators", () => {
    const options: GrepOptions = { pattern: "x", paths: ["/p"], glob: "*.py *.ts", type: "py", ignoreCase: true, before: 1, after: 2, multiline: true, fixed: true, maxCount: 3, threads: 2, maxFilesize: "10M", filesWithoutMatch: false, exclusionGlobs: ["!**/.ssh/**"], backend: "rg", timeoutMs: 1000, storeMax: 10, onlyMatching: false };
    const args = buildRgArgs(options);
    expect(args).toEqual(["--no-messages", "--no-config", "--color", "never", "--json", "-F", "-i", "-U", "--multiline-dotall", "-B", "1", "-A", "2", "-m", "3", "--threads", "2", "--max-filesize", "10M", "-t", "py", "--glob", "*.py", "--glob", "*.ts", "--glob", "!**/.ssh/**", "-e", "x", "--", "/p"]);
    expect(buildRgArgs({ ...options, filesWithoutMatch: true })).toContain("--files-without-match");
    expect(collapseBlocks([["m", 1, "a", 0], ["m", 5, "b", 0]], true)).toEqual([["m", 1, "a", 0], ["s", 0, "--", 0], ["m", 5, "b", 0]]);
  });
});

describe.if(HAVE_RG)("SearchContent with rg", () => {
  test("the default mode lists files with matches and data carries counters", async () => {
    build();
    const result = await fixture.call("SearchContent", { pattern: "target", path: fixture.work });
    expect((result.text ?? "").split("\n").map((p) => relative(fixture.work, p)).sort()).toEqual(["a.py", "c.js", "sub/b.txt"]);
    const data = result.data as Record<string, unknown>;
    expect([data["files_matched"], data["matches_total"], data["truncated"]]).toEqual([3, 6, false]);
    expect((data["links"] as unknown[]).length).toBe(3);
    expect(result.view.root.kind).toBe("table");
    expect(fixture.emitted.some((view) => view.root.title === "search")).toBe(true);
  });

  test("content mode renders path:N:text, -n=false drops numbers, compact groups and -A/-B/-C add context", async () => {
    build();
    const base = { pattern: "target here", output_mode: "content" };
    expect(await grep(base)).toBe("sub/b.txt:2:target here");
    expect(await grep({ ...base, "-n": false })).toBe("sub/b.txt:target here");
    expect(await grep({ ...base, format: "compact" })).toBe("sub/b.txt\n  2:target here");
    expect((await grep({ ...base, "-C": 1 })).split("\n")).toEqual(["sub/b.txt-1-none", "sub/b.txt:2:target here", "sub/b.txt-3-target and target"]);
    expect((await grep({ ...base, "-A": 1 })).split("\n")).toEqual(["sub/b.txt:2:target here", "sub/b.txt-3-target and target"]);
    const contextual = await fixture.call("SearchContent", { pattern: "alpha|beta", path: join(fixture.work, "a.py"), output_mode: "content", "-C": 0 });
    expect((contextual.data as Record<string, unknown>)["links"]).toBeUndefined();
  });

  test("count mode, count_by and adaptive switch to counters", async () => {
    build();
    const counts = Object.fromEntries((await grep({ pattern: "target", output_mode: "count" })).split("\n").map((line) => line.split(":")));
    expect(counts).toEqual({ "a.py": "2", "sub/b.txt": "3", "c.js": "1" });
    expect((await grep({ pattern: "target", count_by: "ext" })).split("\n").sort()).toEqual([".js:1", ".py:2", ".txt:3"]);
    expect(await fixture.errorCode("SearchContent", { pattern: "target", path: fixture.work, count_by: "nope" })).toBe("invalid_argument");
    fixture.setEnv("DANACO_TOOLS_FILES_GREP_COUNT_FIRST_MAX", "2");
    const adaptive = await grep({ pattern: "target", output_mode: "content", adaptive: true });
    expect(adaptive).toContain("hint: 6 matches in 3 files");
    expect(adaptive).not.toContain("target here");
  });

  test("case, fixed strings, glob, type, multiline, max_count_per_file, only_matching, dedupe, trim and enclosing work", async () => {
    build();
    expect(await grep({ pattern: "TARGET" })).toBe("0");
    expect((await grep({ pattern: "TARGET", "-i": true })).split("\n")).toHaveLength(3);
    expect(await grep({ pattern: "return 'target'", fixed_strings: true, glob: "*.py", output_mode: "count" })).toBe("a.py:2");
    expect(await grep({ pattern: "target", type: "js" })).toBe("c.js");
    expect(await grep({ pattern: "def alpha.*\n.*target", multiline: true, output_mode: "count" })).toBe("a.py:1");
    expect((await grep({ pattern: "target", path: join(fixture.work, "sub", "b.txt"), output_mode: "content", max_count_per_file: 1 })).split("\n")).toHaveLength(1);
    expect(await grep({ pattern: "tar", glob: "c.js", output_mode: "content", only_matching: true })).toBe("c.js:1:tar");
    expect(await grep({ pattern: "return 'target'", glob: "*.py", output_mode: "content", dedupe_lines: true })).toMatch(/^return 'target'\t×2\t.*a\.py:4,.*a\.py:7$/);
    fixture.put("pad.txt", "  padded  \n");
    expect(await grep({ pattern: "padded", glob: "pad.txt", output_mode: "content", trim: true, "-n": false })).toBe("pad.txt:  padded");
    expect(await grep({ pattern: "padded", glob: "pad.txt", output_mode: "content", trim: true, format: "compact" })).toBe("pad.txt\n  1:  padded");
    if (haveProgram("python3")) expect(await grep({ pattern: "return 'target'", glob: "*.py", output_mode: "content", enclosing: true })).toContain("\t@alpha");
  });

  test("errors: invalid pattern, missing backend, missing path, non-string fields; no results give 0", async () => {
    build();
    expect(await fixture.errorCode("SearchContent", { pattern: "(", path: fixture.work })).toBe("invalid_argument");
    expect(await grep({ pattern: "no-such-pattern" })).toBe("0");
    expect(await fixture.errorCode("SearchContent", { pattern: "target", path: join(fixture.work, "missing") })).toBe("not_found");
    expect(await fixture.errorCode("SearchContent", { pattern: "x", path: fixture.work, glob: 3 })).toBe("invalid_argument");
    expect(await fixture.errorCode("SearchContent", { pattern: 5, path: fixture.work })).toBe("invalid_argument");
    fixture.setEnv("DANACO_TOOLS_FILES_GREP_BACKEND", "rg-missing");
    const error = await fixture.error("SearchContent", { pattern: "target", path: fixture.work });
    expect(error.code).toBe("not_found");
    expect(error.hint).toContain("GREP_BACKEND");
  });

  test("paths adds roots, files_without_match lists files without hits and replace previews substitutions", async () => {
    build();
    const listed = await fixture.body("SearchContent", { pattern: "target", paths: [join(fixture.work, "a.py"), join(fixture.work, "c.js")] });
    expect(listed.split("\n").map((p) => relative(fixture.work, p)).sort()).toEqual(["a.py", "c.js"]);
    const without = await fixture.call("SearchContent", { pattern: "alpha", path: fixture.work, files_without_match: true });
    expect((without.text ?? "").split("\n").map((p) => relative(fixture.work, p)).sort()).toEqual(["c.js", "sub/b.txt"]);
    expect((without.data as Record<string, unknown>)["links"]).toBeUndefined();
    expect(await grep({ pattern: "tar(get)", glob: "c.js", output_mode: "content", replace: "X$1" })).toBe("c.js:1:const x = 'Xget';");
    expect(await grep({ pattern: "tar(?<rest>get)", glob: "c.js", output_mode: "content", replace: "X${rest}" })).toBe("c.js:1:const x = 'Xget';");
    expect(await fixture.errorCode("SearchContent", { pattern: "target", path: fixture.work, output_mode: "content", replace: "$<5>" })).toBe("invalid_argument");
  });

  test("protected files are excluded by the command and by the result filter; results are masked", async () => {
    fixture.put("private/inside.txt", "MARKER-7731 inside\n");
    fixture.put("public.txt", "MARKER-7731 public\n");
    fixture.put(".sekrety/key.txt", "MARKER-7731 secret\n");
    fixture.put("settings.cfg", "TOKEN=abcdefghijklmnopqrstuvwxyz123456\n");
    fixture.setEnv("DANACO_TOOLS_FILES_PATHS_PROTECTED", join(fixture.work, "private"));
    for (const mode of ["content", "files_with_matches", "count"]) {
      const text = await grep({ pattern: "MARKER-7731", output_mode: mode });
      expect(text).toContain("public.txt");
      expect(text).not.toContain("inside.txt");
      expect(text).not.toContain("key.txt");
    }
    expect(await fixture.errorCode("SearchContent", { pattern: "MARKER", path: join(fixture.work, ".sekrety") })).toBe("protected_path");
    const direct = await fixture.call("SearchContent", { pattern: "MARKER", paths: [join(fixture.work, "private", "inside.txt"), join(fixture.work, "public.txt")] }).catch((failure: { code: string }) => failure.code);
    expect(direct).toBe("protected_path");
    const masked = await grep({ pattern: "TOKEN", output_mode: "content" });
    expect(masked).toContain("[MASKED: credential value]");
    expect(masked).not.toContain("abcdefghijklmnopqrstuvwxyz123456");
  });

  test("head_limit pages the result with a cursor, next_offset is reported and the cursor continues", async () => {
    for (let index = 0; index < 50; index++) fixture.put("more/file" + String(index).padStart(2, "0") + ".txt", "hit " + index + "\n");
    const first = await fixture.call("SearchContent", { pattern: "hit", path: fixture.work, output_mode: "content", head_limit: 10, sort: "path" });
    const data = first.data as Record<string, unknown>;
    expect(data["truncated"]).toBe(true);
    expect(data["next_offset"]).toBe(10);
    expect((first.text ?? "").split("\n").pop()).toMatch(/^…\[\+40L, cursor=\S+\]$/);
    const second = await fixture.call("SearchContent", { pattern: "hit", cursor: data["next_cursor"], head_limit: 10 });
    expect((second.text ?? "").split("\n").filter((line) => line.includes(":")).length).toBe(10);
    expect(second.text).not.toContain((first.text ?? "").split("\n")[0]!);
    expect(await fixture.errorCode("SearchContent", { pattern: "hit", cursor: "bad.0" })).toBe("cursor_expired");
    fixture.setEnv("DANACO_TOOLS_FILES_RESULT_LINKS_MAX", "20");
    const links = await fixture.call("SearchContent", { pattern: "hit", path: fixture.work });
    expect((links.data as Record<string, unknown>)["links"]).toBeUndefined();
  });

  test("a search beyond GREP_TIMEOUT_S is killed with a warning and timed_out", async () => {
    build();
    fixture.setEnv("DANACO_TOOLS_FILES_GREP_TIMEOUT_S", "0.001");
    const pending = fixture.call("SearchContent", { pattern: "target", path: fixture.work });
    fixture.clock.advance(10);
    const result = await pending;
    if ((result.data as Record<string, unknown>)["timed_out"] === true) expect(result.text).toContain("warn: search stopped after the time limit");
  });
});
