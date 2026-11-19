// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy powiązania zadań z agentem, rolą i zespołem oraz domknięcia zależności po TaskCompleted.

import { expect, test } from "bun:test";
import {
  LINK_KEY,
  agentForTask,
  assigneeFor,
  compactLink,
  completionUnblocks,
  linkMetadata,
  readLink,
  tasksForAgent,
  tasksForRole,
  tasksForTeam,
  validateLink,
} from "../../../src/tools/tasks/agent-link.ts";
import type { TaskMap, TaskRecord } from "../../../src/tools/tasks/graph.ts";

/** Minimalny rekord zadania z opcjonalnymi nadpisaniami. */
function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    subject: "task " + id,
    description: "",
    status: "pending",
    priority: "normal",
    tags: [],
    blockedBy: [],
    created_at: "2026-11-18T10:00:00Z",
    updated_at: "2026-11-18T10:00:00Z",
    rev: 1,
    grev: "pending",
    history: [],
    ...overrides,
  };
}

test("validateLink rejects empty or impossible assignments", () => {
  expect(() => validateLink({ taskId: "1" })).toThrow("at least an agent");
  expect(() => validateLink({ taskId: "1", agentNumber: 0 })).toThrow("positive integer");
  expect(() => validateLink({ taskId: "1", agentNumber: 1.5 })).toThrow("positive integer");
  expect(() => validateLink({ taskId: "1", role: "" })).toThrow("role");
  expect(() => validateLink({ taskId: "1", teamName: "" })).toThrow("teamName");
  expect(validateLink({ taskId: "1", agentNumber: 3 })).toBeUndefined();
});

test("compactLink keeps only present fields and carries the task id", () => {
  expect(compactLink("5", { taskId: "ignored", agentNumber: 3 })).toEqual({ taskId: "5", agentNumber: 3 });
  expect(compactLink("5", { taskId: "5", role: "executor", teamName: "review" })).toEqual({ taskId: "5", role: "executor", teamName: "review" });
});

test("linkMetadata merges into existing metadata and readLink restores the link", () => {
  const base = task("5", { metadata: { note: "keep" } });
  const meta = linkMetadata(base, { taskId: "5", agentNumber: 3, role: "executor" });
  expect(meta["note"]).toBe("keep");
  expect(meta[LINK_KEY]).toEqual({ taskId: "5", agentNumber: 3, role: "executor" });
  const withMeta = task("5", { metadata: meta });
  expect(readLink(withMeta)).toEqual({ taskId: "5", agentNumber: 3, role: "executor" });
  expect(readLink(task("6"))).toBeUndefined();
  expect(readLink(task("6", { metadata: { [LINK_KEY]: "bad" } }))).toBeUndefined();
});

test("assigneeFor prefers the agent, then the role, then the team", () => {
  expect(assigneeFor({ taskId: "1", agentNumber: 3, role: "executor" })).toBe("agent #3");
  expect(assigneeFor({ taskId: "1", role: "executor" })).toBe("executor");
  expect(assigneeFor({ taskId: "1", teamName: "review" })).toBe("review");
});

test("task lookups find work by agent, role and team sorted by number", () => {
  const tasks: TaskMap = {
    "2": task("2", { metadata: { [LINK_KEY]: { taskId: "2", role: "executor", teamName: "review" } } }),
    "10": task("10", { metadata: { [LINK_KEY]: { taskId: "10", agentNumber: 3 } } }),
    "3": task("3", { metadata: { [LINK_KEY]: { taskId: "3", agentNumber: 3, role: "executor" } } }),
    "4": task("4"),
  };
  expect(tasksForAgent(tasks, 3)).toEqual(["3", "10"]);
  expect(tasksForRole(tasks, "executor")).toEqual(["2", "3"]);
  expect(tasksForTeam(tasks, "review")).toEqual(["2"]);
  expect(agentForTask(tasks, "3")).toBe(3);
  expect(agentForTask(tasks, "2")).toBeUndefined();
  expect(agentForTask(tasks, "missing")).toBeUndefined();
});

test("completionUnblocks returns tasks whose only unfinished blocker just completed", () => {
  const tasks: TaskMap = {
    "1": task("1", { status: "completed" }),
    "2": task("2", { blockedBy: ["1"] }),
    "3": task("3", { blockedBy: ["1", "9"] }),
    "4": task("4", { blockedBy: ["1", "5"] }),
    "5": task("5", { status: "pending" }),
  };
  expect(completionUnblocks(tasks, "1").sort()).toEqual(["2", "3"]);
  expect(completionUnblocks(tasks, "5")).toEqual([]);
});
