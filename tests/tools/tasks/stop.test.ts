// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia TaskStop: zatrzymanie jednego i wielu zadań, brak identyfikatora i odmowa bramki.

import { afterEach, beforeEach, expect, test } from "bun:test";
import type { ToolContext, ToolRegistry } from "../../../src/tools/tool.ts";
import { TASK_STOP } from "../../../src/tools/tasks/stop.ts";
import { call, cleanup, failure, makeContext, readState, registry, tempDir } from "./support.ts";

let dir: string;
let ctx: ToolContext;
let reg: ToolRegistry;

beforeEach(() => {
  dir = tempDir();
  ctx = makeContext(dir);
  reg = registry();
  reg.register(TASK_STOP);
});

afterEach(() => cleanup(dir));

test("TaskStop cancels a task and records the reason in its history", async () => {
  await call(reg, ctx, "TaskCreate", { subject: "do the thing" });
  const result = await call(reg, ctx, "TaskStop", { taskId: "1", reason: "no longer needed" });
  expect(result.text).toContain("stopped");
  expect(result.isError).not.toBe(true);
  const task = readState(ctx).tasks["1"]!;
  expect(task["status"]).toBe("cancelled");
  const history = task["history"] as Array<{ comment?: string }>;
  expect(history.some((entry) => entry.comment === "no longer needed")).toBe(true);
});

test("TaskStop stops several tasks at once through ids", async () => {
  await call(reg, ctx, "TaskCreate", { subject: "a" });
  await call(reg, ctx, "TaskCreate", { subject: "b" });
  const result = await call(reg, ctx, "TaskStop", { taskId: "1", ids: ["2"] });
  const state = readState(ctx);
  expect(state.tasks["1"]!["status"]).toBe("cancelled");
  expect(state.tasks["2"]!["status"]).toBe("cancelled");
  expect((result.data as { stopped: string[] }).stopped.length).toBe(2);
});

test("TaskStop rejects a call without a task id", async () => {
  const error = await failure(reg, ctx, "TaskStop", {});
  expect(error.code).toBe("invalid_argument");
});

test("TaskStop refuses when the permission gate denies the call", async () => {
  await call(reg, ctx, "TaskCreate", { subject: "x" });
  const denyCtx = makeContext(dir, { permission: async () => ({ behavior: "deny", reason: "blocked" }) });
  const error = await failure(reg, denyCtx, "TaskStop", { taskId: "1" });
  expect(error.code).toBe("permission_denied");
  expect(readState(ctx).tasks["1"]!["status"]).not.toBe("cancelled");
});
