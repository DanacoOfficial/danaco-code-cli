// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy ładowania instrukcji projektu: hierarchia katalogów, importy, reguły, limity treści,
// segmenty cache, skróty i zdarzenia o załadowaniu.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveMemoryConfig } from "../../src/memory/keys.ts";
import { contentLimits, directoryChain, hashInstructions, instructionsLoadedEvents, loadInstructions, mergeInstructions, parseFrontmatter, parseImports, projectFileCandidates, segmentFor } from "../../src/memory/instructions.ts";
import type { EntryInfo, InstructionFs } from "../../src/memory/instructions.ts";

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
  expect(imports).toEqual(["/repo/docs/guide.md", "/repo/local.md", "/home/u/user.md", "/abs/file.md", "/repo/hidden/visible.md", "/repo/with space.md"]);
});

test("frontmatter paths become conditional globs and a universal glob means no condition", () => {
  expect(parseFrontmatter("---\npaths: [\"src/**\", \"docs/*.md\"]\n---\nbody")).toEqual({ content: "body", paths: ["src", "docs/*.md"] });
  expect(parseFrontmatter("---\npaths:\n  - lib/**\n---\nbody").paths).toEqual(["lib"]);
  expect(parseFrontmatter("---\npaths: [\"**\"]\n---\nbody")).toEqual({ content: "body" });
  expect(parseFrontmatter("plain")).toEqual({ content: "plain" });
});

test("loading follows the hierarchy, honours imports with depth and cycle protection and reports withheld files", async () => {
  const fs = fakeFs({
    "/managed/DANACO.md": "managed rules",
    "/home/u/.danaco/DANACO.md": "user rules @~/extra.md",
    "/home/u/extra.md": "user extra",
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
  const result = await loadInstructions({ cwd: "/repo/pkg", projectRoot: "/repo", userConfigDir: "/home/u/.danaco", managedDir: "/managed", managedContent: "policy text", homeDir: "/home/u", now: () => 5 }, config, fs);
  expect(result.loaded.map((file) => file.path)).toEqual([
    "/managed/DANACO.md",
    "<managed-settings>",
    "/home/u/.danaco/DANACO.md",
    "/home/u/extra.md",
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
  const shallow = await loadInstructions({ cwd: "/repo", projectRoot: "/repo", homeDir: "/home/u" }, resolveMemoryConfig({ DANACO_MEMORY_MAX_IMPORT_DEPTH: "2", DANACO_MEMORY_ALLOW_LOCAL_FILES: "false", DANACO_MEMORY_EXCLUDES: "**/skip/**" }), fs);
  expect(shallow.loaded.map((file) => file.path)).toEqual(["/repo/DANACO.md", "/repo/l1.md"]);
  const nothing = await loadInstructions({ cwd: "/repo", homeDir: "/home/u" }, resolveMemoryConfig({ DANACO_MEMORY_INSTRUCTIONS_ENABLED: "0" }), fs);
  expect(nothing.loaded).toEqual([]);
  const limited = await loadInstructions({ cwd: "/repo", homeDir: "/home/u" }, resolveMemoryConfig({ DANACO_MEMORY_MAX_FILES: "1" }), fs);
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
    const result = await loadInstructions({ cwd: join(dir, "repo"), projectRoot: join(dir, "repo"), userConfigDir: join(dir, "home", ".danaco"), homeDir: join(dir, "home") }, resolveMemoryConfig({ DANACO_MEMORY_MAX_FILE_BYTES: "5" }));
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
