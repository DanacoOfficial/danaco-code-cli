// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/tools.test.ts
// Responsibility:   Testy zaplecza agentów w tle: uruchomienie, wynik, zatrzymanie, limity oraz środowisko procesu w tle przekazywane z kontekstu wywołania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ToolResult } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";
import { runResultTool } from "@danaco-code-cli/engine/tools/agents/result.ts";
import { runStart } from "@danaco-code-cli/engine/tools/agents/start.ts";
import { runStop } from "@danaco-code-cli/engine/tools/agents/stop.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/index.ts";
import { eventDescription, runnerEnvironment } from "@danaco-code-cli/engine/tools/agents/runner.ts";
import { TASK, applyEnv, makeContext, makeTestEnv, removeEnv, sessionStore, waitUntil } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

/** Środowisko bieżącego testu. */
let env: AgentsTestEnv;
/** Sesja zlecająca testów. */
const SESSION = "session-a";

beforeEach(() => {
  env = makeTestEnv();
});
afterEach(async () => {
  const store = sessionStore(SESSION);
  for (const record of store.all(Date.now())) if (record.state === "working" || record.state === "starting") await call("AgentStop", { number: record.number });
  env.cleanup();
});

/** Wykonanie dawnego narzędzia według nazwy. */
const RUNS = { AgentStart: runStart, AgentResult: runResultTool, AgentStop: runStop };

/** Wywołuje wykonanie i zwraca wynik albo rzuca błąd narzędzia. */
async function call(name: keyof typeof RUNS, input: Record<string, unknown>, options: Parameters<typeof makeContext>[1] = {}): Promise<ToolResult> {
  return RUNS[name](input, makeContext(SESSION, options));
}

/** Oczekuje błędu narzędzia o podanym kodzie. */
async function expectError(promise: Promise<unknown>, code: string): Promise<ToolError> {
  try {
    await promise;
  } catch (failure) {
    expect(failure).toBeInstanceOf(ToolError);
    expect((failure as ToolError).code).toBe(code);
    return failure as ToolError;
  }
  throw new Error("expected error " + code);
}

/** Czeka, aż agent osiągnie jeden ze stanów. */
async function waitForState(number: number, states: string[]): Promise<AgentRecord> {
  const store = sessionStore(SESSION);
  await waitUntil(() => states.includes(store.load(number, Date.now()).state), 15000);
  return store.load(number, Date.now());
}

test("AgentStart rejects a task shorter than 20 characters, bad write_scope, unknown type, effort, notify and model", async () => {
  await expectError(call("AgentStart", { task: "too short" }), "invalid_argument");
  await expectError(call("AgentStart", { task: TASK, write_scope: "not-a-list" }), "invalid_argument");
  await expectError(call("AgentStart", { task: TASK, write_scope: ["/tmp"] }), "invalid_argument");
  await expectError(call("AgentStart", { task: TASK, write_scope: Array.from({ length: 11 }, (_, index) => "/a/b/" + String(index)) }), "invalid_argument");
  await expectError(call("AgentStart", { task: TASK, type: "unknown" }), "invalid_argument");
  await expectError(call("AgentStart", { task: TASK, effort: "ultra" }), "invalid_argument");
  await expectError(call("AgentStart", { task: TASK, notify: "always" }), "invalid_argument");
  await expectError(call("AgentStart", { task: TASK, max_turns: 1001 }), "invalid_argument");
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_MODELS: "alpha,beta" });
  const error = await expectError(call("AgentStart", { task: TASK, model: "gamma" }), "invalid_argument");
  expect(error.message).toContain("alpha, beta");
  expect(readdirSync(env.root)).not.toContain("state");
});

test("AgentStart honours the permission gate: deny and ask without consent raise permission and nothing is created", async () => {
  await expectError(call("AgentStart", { task: TASK }, { decision: { behavior: "deny", reason: "policy" } }), "permission");
  const asked = await expectError(call("AgentStart", { task: TASK }, { decision: { behavior: "ask" } }), "permission");
  expect(asked.message).toContain("operator confirmation is required");
  expect(existsSync(join(env.root, "state"))).toBe(false);
});

test("AgentStart refuses to start from inside a background agent (depth 1)", async () => {
  applyEnv({ DANACO_SUBAGENT: "1" });
  const error = await expectError(call("AgentStart", { task: TASK }), "permission");
  expect(error.message).toContain("allowed depth: 1");
  removeEnv("DANACO_SUBAGENT");
});

test("AgentStart creates agent #1 with record, mailbox task and runner, then AgentResult returns the finished turn and its file", async () => {
  const emitted: ViewModel[] = [];
  const started = await call("AgentStart", { task: TASK, description: "Report on tests", notify: "error" }, { emitted });
  expect(started.text).toContain("goal: Report on tests");
  expect(started.text).toContain("subagent: #1 | type: ogolny | state: ");
  expect(started.text).toContain("task: " + TASK);
  expect(started.view.root.kind).toBe("cards");
  const data = started.data as { agent: AgentRecord; links: { uri: string }[] };
  expect(data.agent.number).toBe(1);
  expect(data.agent.notify).toBe("error");
  expect(data.links.map((link) => link.uri)[0]).toBe("danaco://agent/1/status");
  const store = sessionStore(SESSION);
  expect(existsSync(join(store.agentDir(1), "agent.json"))).toBe(true);
  expect(existsSync(join(store.agentDir(1), "runner.log"))).toBe(true);
  const mailbox = readdirSync(join(store.agentDir(1), "skrzynka"));
  expect(mailbox.length).toBe(1);
  const record = await waitForState(1, ["ready", "finished", "error"]);
  expect(record.state).toBe("ready");
  expect(record.turns).toBe(1);
  expect(record.cliSessionCreated).toBe(true);
  expect(record.modelAccount).toBe("gateway");
  expect(record.lastStep).toContain("writes: working on: " + TASK.slice(0, 20));
  expect(readdirSync(join(store.agentDir(1), "skrzynka"))).toEqual(["0001.odebrane"]);
  const result = await call("AgentResult", { number: 1, wait_s: 3 }, { emitted });
  expect(result.text).toContain("\nresult:\nResult: " + TASK);
  expect(result.text).toContain("Full result in file: " + store.resultPath(1) + ".");
  const resultData = result.data as { state: string; number: number; resultPath: string | null; costUsd: number; message: string; model: string; links: { uri: string }[] };
  expect(resultData.state).toBe("ready");
  expect(resultData.number).toBe(1);
  expect(resultData.resultPath).toBe(store.resultPath(1));
  expect(resultData.costUsd).toBeCloseTo(0.01);
  expect(resultData.message).toBe(result.text!);
  expect(resultData.model).toBe("Danaco Agent [danaco-agent-5-0]");
  expect(resultData.links.map((link) => link.uri)).toEqual(["danaco://agent/1/result", "danaco://agent/1/status"]);
  expect(readFileSync(store.resultPath(1), "utf8")).toBe("Result: " + TASK);
  expect(result.view.root.children?.[0]?.kind).toBe("timeline");
  const stream = readFileSync(join(store.agentDir(1), "przebieg.jsonl"), "utf8");
  expect(stream).toContain('"zrodlo":"skrzynka"');
});

test("AgentResult reports not_found for an unknown number and emits progress while waiting", async () => {
  const error = await expectError(call("AgentResult", { number: 9 }), "not_found");
  expect(error.hint).toContain("AgentList");
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS: "--mode=slow" });
  await call("AgentStart", { task: TASK });
  const emitted: ViewModel[] = [];
  const begin = Date.now();
  const result = await call("AgentResult", { number: 1, wait_s: 3 }, { emitted });
  const elapsed = Date.now() - begin;
  expect(elapsed).toBeGreaterThanOrEqual(2500);
  expect(elapsed).toBeLessThan(6000);
  expect((result.data as { state: string }).state).toBe("working");
  expect(result.text).toContain("Work in progress; result: AgentResult with wait_s or a notification at the nearest step.");
  expect(emitted.length).toBeGreaterThan(0);
  const progress = emitted[0]!.root as { kind: string; props: { label?: string; total?: number } };
  expect(progress.kind).toBe("progress");
  expect(progress.props.total).toBe(3);
  expect(progress.props.label).toMatch(/^agent 1 \(ogolny\) · (working|starting) · \d{2}:\d{2}:\d{2} · last step: /);
});

test("AgentStop stops a working agent within the wait window, is idempotent and leaves a finished agent unchanged", async () => {
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS: "--mode=slow" });
  await call("AgentStart", { task: TASK });
  await waitForState(1, ["working"]);
  await expectError(call("AgentStop", { number: 1 }, { decision: { behavior: "deny" } }), "permission");
  await expectError(call("AgentStop", { number: 5 }), "not_found");
  const stopped = await call("AgentStop", { number: 1 });
  expect(stopped.text).toContain("state: stopped");
  expect(stopped.text).not.toContain("result:");
  const data = stopped.data as { agent: AgentRecord; links: { uri: string }[] };
  expect(data.agent.state).toBe("stopped");
  expect(data.links.map((link) => link.uri)).toEqual(["danaco://agent/1/status"]);
  const store = sessionStore(SESSION);
  expect(existsSync(join(store.agentDir(1), "zatrzymaj"))).toBe(true);
  const again = await call("AgentStop", { number: 1 });
  expect((again.data as { agent: AgentRecord }).agent.state).toBe("stopped");
  expect((again.data as { agent: AgentRecord }).agent.endedAt).toBe(data.agent.endedAt);
});

test("the session running limit and overlapping write scopes refuse a second start with the limit code", async () => {
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS: "--mode=slow", DANACO_CODE_CLI_TOOLS_AGENTS_RUNNING_LIMIT: "1" });
  await call("AgentStart", { task: TASK, write_scope: [join(env.root, "project", "src")] });
  await waitForState(1, ["working"]);
  const limit = await expectError(call("AgentStart", { task: TASK }), "limit");
  expect(limit.message).toBe("Limit of 1 concurrently working agents in this session.");
  expect(limit.hint).toContain("AgentResult");
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_RUNNING_LIMIT: "5" });
  const collision = await expectError(call("AgentStart", { task: TASK, write_scope: [join(env.root, "project")] }), "limit");
  expect(collision.message).toContain("overlaps " + join(env.root, "project", "src") + " of agent #1 (ogolny)");
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_TOTAL_LIMIT: "1" });
  const total = await expectError(call("AgentStart", { task: TASK }), "limit");
  expect(total.message).toContain("total limit 1");
});

test("a second agent gets number 2, role defaults set worktree, description is cut to 120 characters and scope is normalised", async () => {
  await call("AgentStart", { task: TASK });
  await expectError(call("AgentStart", { task: TASK, description: "d".repeat(121) }), "invalid_argument");
  const longTask = TASK + " " + "Additional detail about the scope and expected outcome of this work. ".repeat(3);
  const second = await call("AgentStart", { task: longTask, role: "executor", effort: "high", budget_usd: 1.234, write_scope: [join(env.root, "project", "a"), join(env.root, "project", "a")], directory: env.root });
  const agent = (second.data as { agent: AgentRecord }).agent;
  expect(agent.number).toBe(2);
  expect(agent.worktree).toBe(true);
  expect(agent.roleName).toBe("executor");
  expect(agent.budgetUsd).toBe(1.23);
  expect(agent.description.length).toBe(120);
  expect(agent.description.endsWith("…")).toBe(true);
  expect(agent.writeScope).toEqual([join(env.root, "project", "a")]);
  expect(agent.workingDirectory).toBe(env.root);
  expect(second.text).toMatch(/role: executor, effort: high, max turns: -, cost: 0\.0\d of 1\.23 USD/);
  const third = await call("AgentStart", { task: TASK, role: "executor", worktree: false });
  expect((third.data as { agent: AgentRecord }).agent.worktree).toBe(false);
  await waitForState(3, ["ready"]);
});

test("FOLLOW mode keeps AgentStart open until the turn ends and appends the agent result to the start text", async () => {
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_FOLLOW: "1", DANACO_CODE_CLI_TOOLS_AGENTS_FOLLOW_STEP_S: "1" });
  const started = await call("AgentStart", { task: TASK });
  expect(started.text).toContain("--- result of agent #1 ---");
  expect(started.text).toContain("Result: " + TASK);
});

test("FOLLOW mode stops the agent when the call is cancelled", async () => {
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_FOLLOW: "1", DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS: "--mode=slow", DANACO_CODE_CLI_TOOLS_AGENTS_START_WAIT_S: "0" });
  const controller = new AbortController();
  controller.abort();
  const started = await call("AgentStart", { task: TASK }, { signal: controller.signal });
  expect(started.text!.endsWith("Call cancelled: agent #1 stopped.")).toBe(true);
  expect((await waitForState(1, ["stopped"])).state).toBe("stopped");
});

test("an erroring turn marks the agent as error and the result links include the agent directory", async () => {
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS: "--mode=error" });
  await call("AgentStart", { task: TASK });
  const record = await waitForState(1, ["error"]);
  expect(record.error).toBe("Result: " + TASK);
  const result = await call("AgentResult", { number: 1 });
  expect(result.text).toContain("state: error");
  expect(result.text).toContain("error: Result: " + TASK);
  const links = (result.data as { links: { uri: string }[] }).links.map((link) => link.uri);
  expect(links[links.length - 1]!.startsWith("file://")).toBe(true);
  expect(result.view.root.severity).toBeUndefined();
});

test("a CLI that exits without a turn result leaves the agent in error with the exit code in the message", async () => {
  applyEnv({ DANACO_CODE_CLI_TOOLS_AGENTS_CLI_ARGS: "--mode=crash" });
  await call("AgentStart", { task: TASK });
  const record = await waitForState(1, ["error"]);
  expect(record.error).toContain("Code CLI exited with code 3 without a turn result");
});

test("the runner environment keeps only the allowed variables plus TOOLS_AGENTS settings and marks the subagent", () => {
  const out = runnerEnvironment({ PATH: "/bin", HOME: "/h", USER: "u", SECRET_TOKEN: "x", DANACO_CODE_CLI_TOOLS_AGENTS_WAIT_MAX_S: "3", LANG: "pl" });
  expect(out).toEqual({ PATH: "/bin", HOME: "/h", USER: "u", DANACO_CODE_CLI_TOOLS_AGENTS_WAIT_MAX_S: "3", LANG: "pl", DANACO_SUBAGENT: "1" });
});

test("eventDescription summarises assistant text, tool use and turn results and ignores other events", () => {
  expect(eventDescription({ type: "assistant", message: { content: [{ type: "text", text: "hello" }, { type: "tool_use", name: "Bash", input: { command: "ls" } }] } }, 50)).toBe("writes: hello; tool Bash: ls");
  expect(eventDescription({ type: "result", subtype: "success", result: "done" }, 50)).toBe("end of turn (success): done");
  expect(eventDescription({ type: "system", subtype: "init" }, 50)).toBeNull();
  expect(eventDescription({ type: "assistant", message: { content: [] } }, 50)).toBeNull();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
