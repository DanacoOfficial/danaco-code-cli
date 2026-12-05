// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/instructions.test.ts
// Responsibility:   Testy ładowania instrukcji projektu: hierarchia katalogów, importy, reguły, limity treści, segmenty cache, skróty i zdarzenia o załadowaniu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { autoMemoryDirectory, resolveMemoryConfig } from "@danaco-code-cli/engine/memory/keys.ts";
import {
  charsPerToken,
  contentLimits,
  directoryChain,
  hashInstructions,
  instructionSegments,
  instructionWatchList,
  instructionsLoadedEvents,
  loadInstructions,
  mergeInstructions,
  parseFrontmatter,
  parseImports,
  projectFileCandidates,
  segmentFor,
  segmentsText,
} from "@danaco-code-cli/engine/memory/instructions.ts";
import { nestedDirectories, nestedInstructions, nestedReminder, toolPaths } from "@danaco-code-cli/engine/memory/nested.ts";
import type { EntryInfo, InstructionFs } from "@danaco-code-cli/engine/memory/instructions.ts";

const config = resolveMemoryConfig({});

function fakeFs(files: Record<string, string>): InstructionFs {
  const dirs = new Set<string>();
  for (const path of Object.keys(files)) {
    let dir = path;
    while (dir.includes("/") && dir !== "/") {
      dir = dir.slice(0, dir.lastIndexOf("/")) || "/";
      dirs.add(dir);
    }
  }
  return {
    async info(path): Promise<EntryInfo> {
      if (path in files) return { kind: "file", bytes: Buffer.byteLength(files[path] ?? ""), symlink: false, realPath: path, links: 1 };
      if (dirs.has(path)) return { kind: "directory", bytes: 0, symlink: false, realPath: path, links: 1 };
      return { kind: "absent", bytes: 0, symlink: false, realPath: path, links: 0 };
    },
    async read(path) {
      const text = files[path];
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
    async list(path) {
      const prefix = path.endsWith("/") ? path : path + "/";
      const names = new Set<string>();
      const out: { name: string; kind: "file" | "directory" }[] = [];
      for (const candidate of Object.keys(files)) {
        if (!candidate.startsWith(prefix)) continue;
        const rest = candidate.slice(prefix.length);
        const name = rest.split("/")[0] ?? "";
        if (names.has(name)) continue;
        names.add(name);
        out.push({ name, kind: rest.includes("/") ? "directory" : "file" });
      }
      return out;
    },
  };
}

test("the directory chain runs from the project root down to the current directory and skips excluded directories", () => {
  expect(directoryChain("/repo/a/b", "/repo", () => false)).toEqual(["/repo", "/repo/a", "/repo/a/b"]);
  expect(directoryChain("/repo/a/b", "/repo", (dir) => dir === "/repo/a")).toEqual(["/repo", "/repo/a/b"]);
  expect(directoryChain("/repo", "/repo", () => false)).toEqual(["/repo"]);
  expect(projectFileCandidates("/repo", config)).toEqual(["/repo/DANACO.md", "/repo/.danaco/DANACO.md", "/repo/AGENTS.md", "/repo/.danaco/AGENTS.md"]);
});

test("imports are parsed from plain text only, resolved against the file directory and the home directory", () => {
  const text = [
    "See @docs/guide.md and @./local.md and @~/user.md and @/abs/file.md",
    "Not imports: @@handle, @#tag, a lone @/ and email@example.com",
    "```\n@code/ignored.md\n```",
    "Inline `@inline/ignored.md` and <!-- @hidden/visible.md --> plus @with\\ space.md#section",
  ].join("\n");
  const imports = parseImports(text, "/repo/DANACO.md", "/home/u");
  expect(imports).toEqual(["/repo/docs/guide.md", "/repo/local.md", "/users/u/user.md", "/abs/file.md", "/repo/hidden/visible.md", "/repo/with space.md"]);
});

test("frontmatter paths become conditional globs and a universal glob means no condition", () => {
  expect(parseFrontmatter("---\npaths: [\"src/**\", \"docs/*.md\"]\n---\nbody")).toEqual({ content: "body", paths: ["src", "docs/*.md"] });
  expect(parseFrontmatter("---\npaths:\n  - lib/**\n---\nbody").paths).toEqual(["lib"]);
  expect(parseFrontmatter("---\npaths: [\"**\"]\n---\nbody")).toEqual({ content: "body" });
  expect(parseFrontmatter("plain")).toEqual({ content: "plain" });
});

test("frontmatter paths written as a string split on commas outside braces and expand braces, as in the original", () => {
  expect(parseFrontmatter("---\npaths: src/**\n---\nbody")).toEqual({ content: "body", paths: ["src"] });
  expect(parseFrontmatter("---\npaths: \"src/**, test/{unit,e2e}/*.ts\"\n---\nbody").paths).toEqual(["src", "test/unit/*.ts", "test/e2e/*.ts"]);
  expect(parseFrontmatter("---\npaths: [\"{a,b}/x.md\", c.md]\n---\nbody").paths).toEqual(["a/x.md", "b/x.md", "c.md"]);
  expect(parseFrontmatter("---\npaths:\n  - lib/**, docs/*.md\n---\nbody").paths).toEqual(["lib", "docs/*.md"]);
  expect(parseFrontmatter("---\npaths: \"**\"\n---\nbody")).toEqual({ content: "body" });
});

test("loading follows the hierarchy, honours imports with depth and cycle protection and reports withheld files", async () => {
  const fs = fakeFs({
    "/managed/DANACO.md": "managed rules",
    "/users/u/.danaco/DANACO.md": "user rules @~/extra.md",
    "/users/u/extra.md": "user extra",
    "/repo/DANACO.md": "root @docs/a.md",
    "/repo/docs/a.md": "a imports @b.md",
    "/repo/docs/b.md": "b imports @a.md",
    "/repo/DANACO.local.md": "local override",
    "/repo/.danaco/rules/style.md": "always rule",
    "/repo/.danaco/rules/cond.md": "---\npaths: [\"src/**\"]\n---\nconditional rule",
    "/repo/pkg/DANACO.md": "nested @/outside/secret.md @image.png",
    "/outside/secret.md": "outside",
    "/repo/pkg/image.png": "binary",
    "/repo/pkg/AGENTS.md": "agents file",
  });
  const result = await loadInstructions({ cwd: "/repo/pkg", projectRoot: "/repo", userConfigDir: "/users/u/.danaco", managedDir: "/managed", managedContent: "policy text", homeDir: "/home/u", now: () => 5 }, config, fs);
  expect(result.loaded.map((file) => file.path)).toEqual([
    "/managed/DANACO.md",
    "<managed-settings>",
    "/users/u/.danaco/DANACO.md",
    "/users/u/extra.md",
    "/repo/DANACO.md",
    "/repo/docs/a.md",
    "/repo/docs/b.md",
    "/repo/.danaco/rules/style.md",
    "/repo/DANACO.local.md",
    "/repo/pkg/DANACO.md",
    "/repo/pkg/AGENTS.md",
  ]);
  expect(result.loaded.find((file) => file.path === "/repo/docs/a.md")?.parent).toBe("/repo/DANACO.md");
  expect(result.loaded.find((file) => file.path === "/repo/.danaco/rules/style.md")?.isRule).toBe(true);
  expect(result.withheld.map((file) => file.why)).toEqual(["import outside the project without approval", "import is not a text file"]);
  expect(result.stats.byType).toEqual({ User: 2, Project: 6, Local: 1, Managed: 2, AutoMem: 0 });
  expect(result.stats.fileCount).toBe(11);
});

test("imports stop at the configured depth, excluded globs and disabled sources are skipped and disabling instructions returns nothing", async () => {
  const fs = fakeFs({ "/repo/DANACO.md": "@l1.md", "/repo/l1.md": "@l2.md", "/repo/l2.md": "@l3.md", "/repo/l3.md": "deep", "/repo/DANACO.local.md": "local", "/repo/skip/DANACO.md": "skipped" });
  const shallow = await loadInstructions({ cwd: "/repo", projectRoot: "/repo", homeDir: "/home/u" }, resolveMemoryConfig({ DANACO_CODE_CLI_MEMORY_MAX_IMPORT_DEPTH: "2", DANACO_CODE_CLI_MEMORY_ALLOW_LOCAL_FILES: "false", DANACO_CODE_CLI_MEMORY_EXCLUDES: "**/skip/**" }), fs);
  expect(shallow.loaded.map((file) => file.path)).toEqual(["/repo/DANACO.md", "/repo/l1.md"]);
  const nothing = await loadInstructions({ cwd: "/repo", homeDir: "/home/u" }, resolveMemoryConfig({ DANACO_CODE_CLI_MEMORY_INSTRUCTIONS_ENABLED: "0" }), fs);
  expect(nothing.loaded).toEqual([]);
  const limited = await loadInstructions({ cwd: "/repo", homeDir: "/home/u" }, resolveMemoryConfig({ DANACO_CODE_CLI_MEMORY_MAX_FILES: "1" }), fs);
  expect(limited.loaded.length).toBe(1);
  expect(limited.withheld[0]?.why).toBe("file budget exhausted");
});

test("the real file system loader skips oversized files and symlinked user files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-instr-"));
  try {
    await mkdir(join(dir, "home", ".danaco"), { recursive: true });
    await mkdir(join(dir, "repo"), { recursive: true });
    await writeFile(join(dir, "repo", "DANACO.md"), "project text", "utf8");
    await writeFile(join(dir, "home", "target.md"), "target", "utf8");
    await symlink(join(dir, "home", "target.md"), join(dir, "home", ".danaco", "DANACO.md"));
    const result = await loadInstructions({ cwd: join(dir, "repo"), projectRoot: join(dir, "repo"), userConfigDir: join(dir, "home", ".danaco"), homeDir: join(dir, "home") }, resolveMemoryConfig({ DANACO_CODE_CLI_MEMORY_MAX_FILE_BYTES: "5" }));
    expect(result.loaded).toEqual([]);
    expect(result.withheld.map((file) => file.why).sort()).toEqual(["exceeds 5 bytes", "user file is a link or has multiple hard links"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("content limits, segments, hashes, merged text and loaded events are derived from the files", () => {
  const files = [
    { path: "/u/DANACO.md", type: "User" as const, content: "x".repeat(50), contentDiffersFromDisk: false },
    { path: "/repo/DANACO.md", type: "Project" as const, content: "y".repeat(45000), contentDiffersFromDisk: false },
    { path: "/repo/docs/a.md", type: "Project" as const, content: "z", contentDiffersFromDisk: false, parent: "/repo/DANACO.md", globs: ["src"] },
    { path: "<managed-settings>", type: "Managed" as const, content: "policy", contentDiffersFromDisk: true },
  ];
  const report = contentLimits(files, config, 200000);
  expect(report.limitChars).toBe(40000);
  expect(report.totalLimitChars).toBe(120000);
  expect(report.filesOverLimit).toEqual(["/repo/DANACO.md"]);
  expect(report.totalOverLimit).toBe(false);
  expect(report.largest[0]?.path).toBe("/repo/DANACO.md");
  expect(segmentFor("User")).toBe("T0");
  expect(segmentFor("Project")).toBe("T1");
  expect(segmentFor("AutoMem")).toBe("T2");
  expect(hashInstructions(files)).toBe(hashInstructions([...files]));
  expect(hashInstructions(files)).not.toBe(hashInstructions(files.slice(1)));
  expect(mergeInstructions(files.slice(0, 1))).toBe("# /u/DANACO.md\n\n" + "x".repeat(50));
  const events = instructionsLoadedEvents("s", files, "session_start");
  expect(events.length).toBe(3);
  expect(events[2]?.payload.loadReason).toBe("include");
  expect(events[2]?.payload.globs).toEqual(["src"]);
  expect(events[0]?.payload.loadReason).toBe("session_start");
  expect(events[0]?.type).toBe("memory.instructions_loaded");
});

test("the managed layer keeps the order of the original: file, policy text, rules, and the auto memory index comes last", async () => {
  const fs = fakeFs({
    "/managed/DANACO.md": "managed file",
    "/managed/.danaco/rules/r.md": "managed rule",
    "/repo/DANACO.md": "project",
    "/mem/MEMORY.md": Array.from({ length: 205 }, (_, line) => `- [e${line}](e${line}.md) — x`).join("\n"),
  });
  const result = await loadInstructions({ cwd: "/repo", projectRoot: "/repo", managedDir: "/managed", managedContent: "policy", homeDir: "/home/u", autoMemoryDir: "/mem" }, config, fs);
  expect(result.loaded.map((file) => [file.path, file.type])).toEqual([
    ["/managed/DANACO.md", "Managed"],
    ["<managed-settings>", "Managed"],
    ["/managed/.danaco/rules/r.md", "Managed"],
    ["/repo/DANACO.md", "Project"],
    ["/mem/MEMORY.md", "AutoMem"],
  ]);
  expect(result.loaded.at(-1)?.content).toContain("> WARNING: MEMORY.md is 205 lines (limit: 200).");
  const off = await loadInstructions({ cwd: "/repo", projectRoot: "/repo", homeDir: "/home/u", autoMemoryDir: "/mem" }, resolveMemoryConfig({ DANACO_CODE_CLI_MEMORY_AUTO_ENABLED: "false" }), fs);
  expect(off.loaded.map((file) => file.path)).toEqual(["/repo/DANACO.md"]);
});

test("the content limit multiplies the window by the characters per token of the model family", () => {
  const files = [{ path: "/repo/DANACO.md", type: "Project" as const, content: "y".repeat(160000), contentDiffersFromDisk: false }];
  expect(charsPerToken("danaco-haiku-4-5")).toBe(4);
  expect(charsPerToken("claude-sonnet-4-6-20260101")).toBe(4);
  expect(charsPerToken("danaco-opus-4-8")).toBe(3);
  expect(charsPerToken(undefined)).toBe(4);
  expect(contentLimits(files, config, 1000000, 4).limitChars).toBe(200000);
  expect(contentLimits(files, config, 1000000, 3).filesOverLimit).toEqual(["/repo/DANACO.md"]);
  expect(contentLimits(files, config, 200000).limitChars).toBe(40000);
});

test("segments split the files into T0, T1 and T2 and their text follows that order", () => {
  const files = [
    { path: "/repo/DANACO.md", type: "Project" as const, content: "project", contentDiffersFromDisk: false },
    { path: "/u/DANACO.md", type: "User" as const, content: "user", contentDiffersFromDisk: false },
    { path: "/mem/MEMORY.md", type: "AutoMem" as const, content: "index", contentDiffersFromDisk: false },
  ];
  const segments = instructionSegments(files);
  expect(segments.T0?.files).toEqual(["/u/DANACO.md"]);
  expect(segments.T1?.hash).toBe(hashInstructions([files[0]!]));
  expect(segments.T2?.text).toBe("# /mem/MEMORY.md\n\nindex");
  expect(segmentsText(segments)).toBe(["# /u/DANACO.md\n\nuser", "# /repo/DANACO.md\n\nproject", "# /mem/MEMORY.md\n\nindex"].join("\n\n"));
  expect(instructionSegments([]).T1).toBeUndefined();
});

test("the watch list covers absent candidates, rule directories, the policy file directory and the index", () => {
  const paths = instructionWatchList({ cwd: "/repo", projectRoot: "/repo", userConfigDir: "/u/.danaco", managedDir: "/managed", homeDir: "/u", autoMemoryDir: "/mem" }, config, [
    { path: "/repo/.danaco/rules/sub/a.md", type: "Project", content: "a", contentDiffersFromDisk: false, isRule: true },
  ]);
  expect(paths).toContain("/repo/DANACO.md");
  expect(paths).toContain("/repo/AGENTS.md");
  expect(paths).toContain("/repo/.danaco/rules");
  expect(paths).toContain("/repo/.danaco/rules/sub");
  expect(paths).toContain("/u/.danaco/DANACO.md");
  expect(paths).toContain("/managed/.danaco/rules");
  expect(paths).toContain("/mem/MEMORY.md");
});

test("nested instructions load the directories below cwd and the matching conditional rules with their reasons", async () => {
  const fs = fakeFs({
    "/repo/pkg/DANACO.md": "package",
    "/repo/pkg/DANACO.local.md": "package local",
    "/repo/pkg/.danaco/rules/plain.md": "plain rule",
    "/repo/.danaco/rules/src.md": "---\npaths: [\"pkg/src/**\"]\n---\nsource rule",
    "/repo/.danaco/rules/docs.md": "---\npaths: [\"docs/**\"]\n---\ndocs rule",
    "/u/.danaco/rules/ts.md": "---\npaths: [\"*.ts\"]\n---\nuser ts rule",
  });
  const sources = { cwd: "/repo", projectRoot: "/repo", userConfigDir: "/u/.danaco", homeDir: "/u" };
  const loaded = await nestedInstructions(sources, config, "/repo/pkg/src/x.ts", [], fs);
  expect(loaded.map((file) => file.path)).toEqual(["/u/.danaco/rules/ts.md", "/repo/pkg/DANACO.md", "/repo/pkg/DANACO.local.md", "/repo/pkg/.danaco/rules/plain.md", "/repo/.danaco/rules/src.md"]);
  const reasons = instructionsLoadedEvents("s", loaded, "nested_traversal", "/repo/pkg/src/x.ts").map((event) => event.payload.loadReason);
  expect(reasons).toEqual(["path_glob_match", "nested_traversal", "nested_traversal", "nested_traversal", "path_glob_match"]);
  expect(await nestedInstructions(sources, config, "/elsewhere/x.ts", [], fs)).toEqual([]);
  expect((await nestedInstructions(sources, config, "/repo/pkg/a.ts", ["/repo/pkg/DANACO.md"], fs)).map((file) => file.path)).not.toContain("/repo/pkg/DANACO.md");
  expect(nestedDirectories("/repo/a/b/c.ts", "/repo")).toEqual(["/repo/a", "/repo/a/b"]);
  expect(toolPaths({ file_path: "a.ts", paths: ["/x/b.ts", 3], path: "" }, "/repo")).toEqual(["/repo/a.ts", "/x/b.ts"]);
});

test("a nested reminder is cut at the last line end before the limit, except for managed files", () => {
  const file = { path: "/repo/pkg/DANACO.md", type: "Project" as const, content: "line\n".repeat(10), contentDiffersFromDisk: false };
  const cut = nestedReminder(file, 12);
  expect(cut.cut).toBe(true);
  expect(cut.text).toBe("<system-reminder>\nContents of /repo/pkg/DANACO.md:\n\nline\nline\n\n> Only the start of this file is shown. For the rest, call Read on /repo/pkg/DANACO.md with offset=3 and a limit.\n</system-reminder>");
  expect(nestedReminder({ ...file, type: "Managed" }, 12).cut).toBe(false);
});

test("the default auto memory directory is keyed by the project root under the configuration directory", () => {
  expect(autoMemoryDirectory(config, "/home/u", "/work/my.repo")).toBe("/users/u/projects/-work-my-repo/memory");
  expect(autoMemoryDirectory(resolveMemoryConfig({ DANACO_CODE_CLI_MEMORY_DIR: "/data/mem" }), "/home/u", "/work")).toBe("/data/mem");
});

test("the auto memory key is the canonical git root, shared by a subdirectory and an additional worktree", async () => {
  const root = await mkdtemp(join(tmpdir(), "danaco-memory-git-"));
  try {
    const repo = join(root, "repo");
    const tree = join(root, "tree");
    const admin = join(repo, ".git", "worktrees", "tree");
    await mkdir(admin, { recursive: true });
    await mkdir(join(repo, "pkg", "src"), { recursive: true });
    await mkdir(join(tree, "sub"), { recursive: true });
    await writeFile(join(tree, ".git"), `gitdir: ${admin}\n`);
    await writeFile(join(admin, "commondir"), "../..\n");
    await writeFile(join(admin, "gitdir"), join(tree, ".git") + "\n");
    const expected = join("/home/u", "projects", repo.replace(/[^A-Za-z0-9]/g, "-"), "memory");
    expect(autoMemoryDirectory(config, "/home/u", join(repo, "pkg", "src"))).toBe(expected);
    expect(autoMemoryDirectory(config, "/home/u", join(tree, "sub"))).toBe(expected);
    await writeFile(join(admin, "gitdir"), join(root, "elsewhere", ".git") + "\n");
    expect(autoMemoryDirectory(config, "/home/u", tree)).toBe(join("/home/u", "projects", tree.replace(/[^A-Za-z0-9]/g, "-"), "memory"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
