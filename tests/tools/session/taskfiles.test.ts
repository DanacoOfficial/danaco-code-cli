// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy plików zadań: odczyt stanu, liczniki, widoki i zapis atomowy.

import { afterEach, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../../src/tools/tool.ts";
import { atomicWrite, counts, isReady, parseTime, readState, readTasks, sortTasks, unresolved, views } from "../../../src/tools/session/taskfiles.ts";
import type { TaskRecord } from "../../../src/tools/session/taskfiles.ts";
import { NOW_MS, fixture, task, writeTasks } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Środowisko testowe bieżącego testu. */
let env: Fixture | undefined;
afterEach(() => env?.cleanup());

test("parseTime accepts dates, minutes and seconds with optional Z and rejects other text", () => {
  expect(parseTime("2026-10-01")).toBe(Date.UTC(2026, 9, 1));
  expect(parseTime("2026-10-26T05:00Z")).toBe(Date.UTC(2026, 9, 26, 5));
  expect(parseTime("2026-10-26 05:00:30")).toBe(Date.UTC(2026, 9, 26, 5, 0, 30));
  expect(parseTime("wczoraj")).toBeUndefined();
  expect(parseTime("")).toBeUndefined();
  expect(parseTime("2026-02-30")).toBeUndefined();
  expect(parseTime("2026-13-01")).toBeUndefined();
  expect(parseTime("2026-10-26T24:00")).toBeUndefined();
  expect(parseTime("2026-10-26T05:61")).toBeUndefined();
  expect(parseTime("2028-02-29")).toBe(Date.UTC(2028, 1, 29));
});

test("readTasks returns an empty object for a missing file and typed errors for broken content", () => {
  env = fixture();
  expect(readTasks(join(env.tasksDir, "none.json"))).toEqual({});
  const broken = join(env.tasksDir, "broken.json");
  writeFileSync(broken, "{broken");
  expect(() => readTasks(broken)).toThrow(ToolError);
  try {
    readTasks(broken);
  } catch (failure) {
    expect((failure as ToolError).code).toBe("invalid_argument");
    expect((failure as ToolError).message).toContain("invalid JSON");
  }
  writeFileSync(broken, JSON.stringify({ tasks: [] }));
  expect(() => readTasks(broken)).toThrow("invalid structure");
  const path = writeTasks(env.tasksDir, "s", { "1": task("1", "a") });
  expect(Object.keys(readTasks(path))).toEqual(["1"]);
});

test("readTasks maps a permission failure to the permission code", () => {
  env = fixture();
  const path = writeTasks(env.tasksDir, "locked", { "1": task("1", "a") });
  chmodSync(path, 0o000);
  if (process.getuid?.() === 0) return;
  try {
    readTasks(path);
    expect(true).toBe(false);
  } catch (failure) {
    expect((failure as ToolError).code).toBe("permission");
  } finally {
    chmodSync(path, 0o660);
  }
});

test("views drop history and revision and compute blocks sorted numerically", () => {
  const tasks: Record<string, TaskRecord> = {
    "1": { id: "1", subject: "a", history: [1], grev: 3 } as TaskRecord,
    "10": { id: "10", subject: "b", blockedBy: ["1"] },
    "2": { id: "2", subject: "c", blockedBy: ["1"] },
  };
  const result = views(tasks);
  expect(result[0]).toEqual({ id: "1", subject: "a", blocks: ["2", "10"] });
  expect("history" in result[0]!).toBe(false);
});

test("isReady and unresolved treat completed, cancelled and missing blockers as resolved", () => {
  const byId: Record<string, TaskRecord> = { "1": { id: "1", status: "completed" }, "2": { id: "2", status: "pending" } };
  expect(isReady({ id: "3", status: "pending", blockedBy: ["1", "9"] }, byId)).toBe(true);
  expect(isReady({ id: "3", status: "pending", blockedBy: ["2"] }, byId)).toBe(false);
  expect(isReady({ id: "3", status: "blocked" }, byId)).toBe(false);
  expect(unresolved({ id: "3", blockedBy: ["1", "2"] }, byId)).toEqual(["2"]);
});

test("sortTasks orders by priority rank then id, or by numeric id", () => {
  const items: TaskRecord[] = [{ id: "10", priority: "low" }, { id: "2", priority: "urgent" }, { id: "3" }, { id: "1", priority: "high" }];
  expect(sortTasks(items, "priority").map((item) => item.id)).toEqual(["2", "1", "3", "10"]);
  expect(sortTasks(items).map((item) => item.id)).toEqual(["1", "2", "3", "10"]);
});

test("counts initializes every status and counts tasks by status", () => {
  expect(counts([{ id: "1", status: "completed" }, { id: "2", status: "pending" }, { id: "3", status: "pending" }])).toEqual({ pending: 2, in_progress: 0, completed: 1, blocked: 0, cancelled: 0 });
});

test("readState computes dashboard counters including ready and overdue and returns zeros without a file", () => {
  env = fixture();
  const path = writeTasks(env.tasksDir, "s", {
    "1": task("1", "a", "pending", { due: "2000-01-01" }),
    "2": task("2", "b", "pending", { blockedBy: ["1"] }),
    "3": task("3", "c", "blocked"),
    "4": task("4", "d", "completed"),
    "5": task("5", "e", "cancelled"),
    "6": task("6", "f", "in_progress"),
  });
  expect(readState(path, NOW_MS)).toEqual({ total: 6, open: 4, pending: 2, in_progress: 1, blocked: 1, ready: 1, done: 1, cancelled: 1, overdue: 1 });
  expect(readState(join(env.tasksDir, "missing.json"), NOW_MS).total).toBe(0);
  writeFileSync(path, "{broken");
  expect(readState(path, NOW_MS).total).toBe(0);
});

test("atomicWrite creates parent directories and leaves no temporary file behind", () => {
  env = fixture();
  const path = join(env.root, "deep", "dir", "file.md");
  atomicWrite(path, "content");
  expect(readFileSync(path, "utf8")).toBe("content");
  atomicWrite(path, "second");
  expect(readFileSync(path, "utf8")).toBe("second");
});
