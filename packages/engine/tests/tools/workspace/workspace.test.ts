// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/workspace/workspace.test.ts
// Responsibility:   Testy narzędzi obszaru roboczego: TaskStop, EnterWorktree i ExitWorktree na tymczasowym repozytorium git, narzędzia pamięci oraz zatrzymanie pracy HostWorks.
// Dependencies:     bun:test; moduły tools/workspace, engine/host-work; pomocnik toolctx.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { createHostWorks } from "@danaco-code-cli/engine/engine/host-work.ts";
import type { DeliveryEvent } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import { autoMemoryPort, memoryTools, readWorktree, workspaceTools } from "@danaco-code-cli/engine/tools/workspace/index.ts";
import type { MemoryItem, MemoryPort, WorkspacePorts } from "@danaco-code-cli/engine/tools/workspace/index.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { toolContext } from "../toolctx.ts";
import type { TestContext } from "../toolctx.ts";

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temporary(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(processEnvironment()["TMPDIR"] ?? tmpdir(), prefix)));
  directories.push(dir);
  return dir;
}

function context(cwd: string): TestContext {
  return toolContext({ behavior: "allow" }, { cwd, session: { dir: temporary("danaco-ws-session-"), id: "abc-123" } });
}

function tool(list: ToolDefinition[], name: string): ToolDefinition {
  const found = list.find((item) => item.name === name);
  if (found === undefined) throw new Error("missing " + name);
  return found;
}

const GIT_ENV = { ...processEnvironment(), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", "-C", cwd, ...args], { env: GIT_ENV, encoding: "utf8" }).trim();
}

function repository(): string {
  const dir = temporary("danaco-ws-repo-");
  git(dir, "init", "-q");
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(dir, "add", "a.txt");
  git(dir, "commit", "-q", "-m", "init");
  return dir;
}

test("TaskStop zatrzymuje prace, podaje wykaz w toku i odrzuca błędne identyfikatory", async () => {
  const stopped: string[] = [];
  const ports: WorkspacePorts = {
    tasks: {
      list: () => [{ id: "host-1", tool: "WrapUp", state: "running" }],
      stop: (id) => {
        stopped.push(id);
        return id === "host-1" ? { found: true, state: "stopped" } : { found: false, state: null };
      },
    },
  };
  const stop = tool(workspaceTools(ports), "TaskStop");
  const ctx = context("/tmp");
  const listed = await stop.run({}, ctx);
  expect(listed.text).toContain("host-1 · WrapUp");
  const result = await stop.run({ task_id: "host-1", task_ids: ["work-9", "host-1"] }, ctx);
  expect(stopped).toEqual(["host-1", "work-9"]);
  expect(result.text).toBe("host-1: stopped\nwork-9: not_found");
  expect(result.isError).toBeUndefined();
  const missing = await stop.run({ task_id: "sub-4" }, ctx);
  expect(missing.isError).toBe(true);
  await expect(stop.run({ task_id: "rm -rf" }, ctx)).rejects.toThrow(/must look like/);
  await expect(tool(workspaceTools(), "TaskStop").run({}, ctx)).rejects.toThrow(/not available/);
  const denied = toolContext({ behavior: "deny", reason: "nie" });
  await expect(stop.run({ task_id: "host-1" }, denied)).rejects.toThrow(/nie/);
});

test("EnterWorktree tworzy drzewo i gałąź, przełącza katalog; ExitWorktree keep zachowuje drzewo", async () => {
  const repo = repository();
  const cwds: string[] = [];
  const list = workspaceTools({ setCwd: (path) => void cwds.push(path) });
  const ctx = context(repo);
  const entered = await tool(list, "EnterWorktree").run({ name: "fix-login" }, ctx);
  const path = join(repo, ".danaco", "worktrees", "fix-login");
  expect((entered.data as { path: string }).path).toBe(path);
  expect(existsSync(join(path, "a.txt"))).toBe(true);
  expect(git(path, "rev-parse", "--abbrev-ref", "HEAD")).toBe("worktree/fix-login");
  expect(cwds).toEqual([path]);
  await expect(tool(list, "EnterWorktree").run({ name: "drugi" }, ctx)).rejects.toThrow(/already works in worktree/);
  const kept = await tool(list, "ExitWorktree").run({ action: "keep" }, ctx);
  expect(kept.text).toContain("zachowane");
  expect(existsSync(path)).toBe(true);
  expect(cwds).toEqual([path, repo]);
  expect(readWorktree(ctx)).toBeNull();
  await expect(tool(list, "ExitWorktree").run({ action: "keep" }, ctx)).rejects.toThrow(/does not work in a worktree/);
  await expect(tool(list, "EnterWorktree").run({ name: "fix-login" }, ctx)).rejects.toThrow(/already exists/);
});

test("ExitWorktree remove chroni pracę i usuwa drzewo po zgodzie na porzucenie", async () => {
  const repo = repository();
  const list = workspaceTools();
  const ctx = context(repo);
  await tool(list, "EnterWorktree").run({}, ctx);
  const state = readWorktree(ctx);
  expect(state?.name).toBe("session-abc123");
  const path = state?.path ?? "";
  writeFileSync(join(path, "b.txt"), "b\n");
  git(path, "add", "b.txt");
  git(path, "commit", "-q", "-m", "praca");
  writeFileSync(join(path, "c.txt"), "c\n");
  await expect(tool(list, "ExitWorktree").run({ action: "remove" }, ctx)).rejects.toThrow(/1 changed files and 1 new commits/);
  const removed = await tool(list, "ExitWorktree").run({ action: "remove", discard_changes: true }, ctx);
  expect((removed.data as { discardedCommits: number }).discardedCommits).toBe(1);
  expect(existsSync(path)).toBe(false);
  expect(git(repo, "branch", "--list", "worktree/*")).toBe("");
});

test("ExitWorktree remove czystego drzewa nie wymaga zgody na porzucenie", async () => {
  const repo = repository();
  const list = workspaceTools();
  const ctx = context(repo);
  await tool(list, "EnterWorktree").run({ name: "czyste" }, ctx);
  const removed = await tool(list, "ExitWorktree").run({ action: "remove" }, ctx);
  expect(removed.text).not.toContain("porzucone");
  await expect(tool(list, "EnterWorktree").run({ name: "../x" }, ctx)).rejects.toThrow(/name must match/);
  await expect(tool(list, "EnterWorktree").run({ base: "--help" }, ctx)).rejects.toThrow(/revision/);
  await expect(tool(list, "EnterWorktree").run({}, context(temporary("danaco-ws-plain-")))).rejects.toThrow(/not inside a git repository/);
});

function fakeMemory(mode = "on"): MemoryPort & { items: MemoryItem[] } {
  const items: MemoryItem[] = [{ id: "project/testy.md", scope: "project", kind: "feedback", text: "Testy: bun test packages/engine\nszczegóły", pinned: false }];
  return {
    items,
    mode: () => mode,
    entries: () => items,
    add: async (scope, text, type) => {
      items.push({ id: scope + "/nowy-" + String(items.length) + ".md", scope, kind: type ?? scope, text, pinned: false });
      return "Zapisano wpis.";
    },
    forget: async (id) => {
      const index = items.findIndex((item) => item.id === id);
      if (index >= 0) items.splice(index, 1);
      return "Usunięto wpis.";
    },
    directories: () => ({ project: "/p", user: "/u" }),
  };
}

test("narzędzia pamięci: wykaz z filtrem, odczyt, zapis, usunięcie i tryb wyłączony", async () => {
  const memory = fakeMemory();
  const list = memoryTools({ memory });
  const ctx = context("/tmp");
  const listed = await tool(list, "MemoryList").run({ query: "bun TESTY" }, ctx);
  expect(listed.text).toContain("project/testy.md [feedback] — Testy: bun test packages/engine");
  expect((await tool(list, "MemoryList").run({ scope: "user" }, ctx)).text).toContain("Brak wpisów.");
  const read = await tool(list, "MemoryRead").run({ id: "project/testy.md" }, ctx);
  expect(read.text).toContain("szczegóły");
  await expect(tool(list, "MemoryRead").run({ id: "x" }, ctx)).rejects.toThrow(/No memory entry/);
  const written = await tool(list, "MemoryWrite").run({ text: "Preferuje krótkie raporty.", scope: "user", type: "user" }, ctx);
  expect((written.data as MemoryItem).id).toBe("user/nowy-1.md");
  const forgotten = await tool(list, "MemoryForget").run({ id: "user/nowy-1.md" }, ctx);
  expect((forgotten.data as { removed: boolean }).removed).toBe(true);
  await expect(tool(memoryTools({ memory: fakeMemory("off") }), "MemoryWrite").run({ text: "x" }, ctx)).rejects.toThrow(/Memory mode is off/);
  await expect(tool(memoryTools(), "MemoryList").run({}, ctx)).rejects.toThrow(/not available/);
});

test("autoMemoryPort przekłada działania na polecenia pamięci automatycznej", async () => {
  const actions: unknown[] = [];
  const port = autoMemoryPort({
    mode: () => "on",
    view: () => ({ entries: [{ id: "user/a.md", scope: "user", kind: "user", text: "A", pinned: true, tags: [], source: "model", createdSeq: 1, updatedSeq: 1 }] }) as never,
    run: async (action) => {
      actions.push(action);
      return "ok";
    },
    directory: "/proj",
    userDirectory: "/user",
  });
  expect(port.entries()).toEqual([{ id: "user/a.md", scope: "user", kind: "user", text: "A", pinned: true }]);
  await port.add("project", "B");
  await port.add("user", "C", "feedback");
  await port.forget("user/a.md");
  expect(actions).toEqual([{ kind: "add", scope: "project", text: "B" }, { kind: "add", scope: "user", text: "C", type: "feedback" }, { kind: "forget", id: "user/a.md" }]);
  expect(port.directories()).toEqual({ project: "/proj", user: "/user" });
});

test("HostWorks.stop kończy pracę ze stanem stopped i pomija jej późniejszy wynik", async () => {
  const events: DeliveryEvent[] = [];
  const dir = temporary("danaco-ws-host-");
  const works = createHostWorks({ directory: () => dir, settings: () => ({ resultLimit: 10000, timerThresholdMs: 60000, timerIntervalMs: 60000 }), deliver: (event) => void events.push(event), now: () => Date.now() });
  let release: () => void = () => {};
  const id = works.submit("Wolne", () => new Promise((resolve) => (release = () => resolve({ text: "późny wynik", isError: false }))));
  await Promise.resolve();
  expect(works.list().map((work) => work.id)).toEqual([id]);
  expect(works.stop(id)).toBe(true);
  expect(works.stop(id)).toBe(false);
  release();
  await new Promise((resolve) => setTimeout(resolve, 5));
  const results = events.filter((event) => event.type === "result");
  expect(results).toHaveLength(1);
  expect((results[0] as { state: string }).state).toBe("stopped");
  expect(works.active()).toBe(0);
  works.close();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
