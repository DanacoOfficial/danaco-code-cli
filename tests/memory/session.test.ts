// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy portu pamięci: ładowanie instrukcji, zdarzenia, limity treści, ponowne ładowanie przy
// zmianie cwd, zgodność loadera synchronicznego oraz komendy magazynu pamięci automatycznej.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { systemClock } from "../../src/shared/index.ts";
import { AppendOnlyJournal, EventBus, SessionKernel, VirtualClock, resolveCoreConfig } from "../../src/core/index.ts";
import { resolveMemoryConfig } from "../../src/memory/keys.ts";
import { loadInstructions, loadInstructionsSync } from "../../src/memory/instructions.ts";
import type { EntryKind, InstructionFsSync } from "../../src/memory/instructions.ts";
import { createMemorySession } from "../../src/memory/session.ts";
import type { MemoryView } from "../../src/memory/memory-store.ts";

async function tempTree(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "memsess-"));
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, content);
  }
  return root;
}

function fakeFsSync(files: Record<string, string>): InstructionFsSync {
  const dirs = new Set<string>();
  for (const path of Object.keys(files)) {
    let dir = path;
    while (dir.includes("/") && dir !== "/") {
      dir = dir.slice(0, dir.lastIndexOf("/")) || "/";
      dirs.add(dir);
    }
  }
  return {
    info(path) {
      if (path in files) return { kind: "file", bytes: Buffer.byteLength(files[path] ?? ""), symlink: false, realPath: path, links: 1 };
      if (dirs.has(path)) return { kind: "directory", bytes: 0, symlink: false, realPath: path, links: 1 };
      return { kind: "absent", bytes: 0, symlink: false, realPath: path, links: 0 };
    },
    read(path) {
      const text = files[path];
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
    list(path) {
      const prefix = path.endsWith("/") ? path : path + "/";
      const names = new Set<string>();
      const out: { name: string; kind: EntryKind }[] = [];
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

test("the memory session exposes loaded files, instructions-loaded events, content limits and a hash", async () => {
  const root = await tempTree({ "DANACO.md": "project rules", "sub/DANACO.md": "nested rules" });
  const home = join(root, "home");
  try {
    const session = await createMemorySession({ cwd: root, home, projectRoot: root, sessionId: "s1" });
    expect(session.files().some((file) => file.path === join(root, "DANACO.md"))).toBe(true);
    expect(session.files().some((file) => file.path === join(root, "sub/DANACO.md"))).toBe(false);
    const events = session.loadedEvents("session_start");
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]?.type).toBe("memory.instructions_loaded");
    expect(events[0]?.sessionId).toBe("s1");
    expect(events[0]?.payload.loadReason).toBe("session_start");
    expect(session.instructionsHash().length).toBeGreaterThan(0);
    const limits = session.contentLimits(200000);
    expect(limits.limitChars).toBeGreaterThan(0);
    expect(limits.totalOverLimit).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reloadForCwd reports a change only when the instruction set changes", async () => {
  const root = await tempTree({ "DANACO.md": "project rules", "sub/DANACO.md": "nested rules" });
  const home = join(root, "home");
  const sub = join(root, "sub");
  try {
    const session = await createMemorySession({ cwd: root, home, projectRoot: root });
    const first = session.instructionsHash();
    expect(session.reloadForCwd(sub)).toBe(true);
    expect(session.files().some((file) => file.path === join(sub, "DANACO.md"))).toBe(true);
    expect(session.instructionsHash()).not.toBe(first);
    expect(session.reloadForCwd(sub)).toBe(false);
    expect(session.reloadForCwd(root)).toBe(true);
    expect(session.instructionsHash()).toBe(first);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the synchronous loader matches the asynchronous loader for the same tree", async () => {
  const files = {
    "/home/u/.danaco/DANACO.md": "user rules",
    "/repo/DANACO.md": "root @docs/a.md",
    "/repo/docs/a.md": "imported a",
    "/repo/.danaco/rules/style.md": "always rule",
    "/repo/DANACO.local.md": "local override",
  };
  const config = resolveMemoryConfig({});
  const sources = { cwd: "/repo", projectRoot: "/repo", homeDir: "/home/u", userConfigDir: "/home/u/.danaco" };
  const sfs = fakeFsSync(files);
  const syncResult = loadInstructionsSync(sources, config, sfs);
  const asyncResult = await loadInstructions(sources, config, {
    async info(path) {
      return sfs.info(path);
    },
    async read(path) {
      return sfs.read(path);
    },
    async list(path) {
      return sfs.list(path);
    },
  });
  expect(syncResult.loaded.length).toBeGreaterThan(0);
  expect(syncResult.loaded.map((file) => [file.path, file.type, file.content])).toEqual(asyncResult.loaded.map((file) => [file.path, file.type, file.content]));
});

test("automatic-memory command builders drive the store through the kernel and honour modes", async () => {
  const root = await tempTree({ "DANACO.md": "rules" });
  const home = join(root, "home");
  try {
    const session = await createMemorySession({ cwd: root, home, projectRoot: root, sessionId: "s2" });
    const kernel = new SessionKernel("s2", new EventBus(new AppendOnlyJournal(), new VirtualClock("virtual", systemClock), "block", 100), resolveCoreConfig({}));
    kernel.register(session.store);
    const added = kernel.dispatch("memory", session.autoExtraction([{ id: "a", scope: "project", kind: "project", text: "fact", tags: [] }]));
    expect(added.ok).toBe(true);
    const view = kernel.view<MemoryView>("memory");
    expect(view.total).toBe(1);
    expect(view.autoExtractions).toBe(1);
    expect(view.entries[0]?.source).toBe("auto");
    kernel.dispatch("memory", session.setMode("paused"));
    expect(kernel.dispatch("memory", session.autoExtraction([{ id: "b", scope: "user", kind: "user", text: "x", tags: [] }])).ok).toBe(false);
    kernel.dispatch("memory", session.setMode("on"));
    expect(kernel.dispatch("memory", session.autoExtraction([{ id: "b", scope: "user", kind: "user", text: "ok", tags: [] }])).ok).toBe(true);
    expect(kernel.view<MemoryView>("memory").total).toBe(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
