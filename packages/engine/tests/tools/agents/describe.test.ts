// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/describe.test.ts
// Responsibility:   Testy opisu tekstowego agenta: nagłówek, odsyłacz do pliku, skracanie wyniku, wykaz, etykiety stanów oraz karta i oś czasu widoku.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { LIST_FILTERS, STATE_LABELS, agentDescription, fileReference, listRender, resultClock, selectAgents, truncateResult } from "@danaco-code-cli/engine/tools/agents/describe.ts";
import { AgentStore } from "@danaco-code-cli/engine/tools/agents/store.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/store.ts";
import { agentCard, agentTimeline, resultView } from "@danaco-code-cli/engine/tools/agents/views.ts";
import { makeTestEnv } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

/** Środowisko bieżącego testu. */
let env: AgentsTestEnv;
/** Magazyn agentów bieżącego testu. */
let store: AgentStore;
/** Stały czas odniesienia opisów. */
const NOW = Date.parse("2026-11-18T10:05:07Z");
beforeEach(() => { env = makeTestEnv(); store = new AgentStore(env.settings, "s1", "tester"); });
afterEach(() => env.cleanup());

/** Wpis przykładowy agenta gotowego z wynikiem. */
function sample(overrides: Partial<AgentRecord> = {}): AgentRecord {
  const record: AgentRecord = {
    number: 4, id: "id", session: "s1", type: "rozpoznanie", model: "model-x", description: "Check tests", task: "Check the tests in /repo and report.",
    state: "ready", startedAt: "2026-11-18T10:00:00Z", endedAt: "2026-11-18T10:03:00Z", systemAccount: "user", modelAccount: "gateway",
    workingDirectory: "/repo", lastStep: "writes: done", result: "line one\nline two", error: "", turns: 1, runnerPid: 11, processPid: 22,
    role: "", roleName: "", effort: "", maxTurns: 0, budgetUsd: 0, writeScope: [], worktree: false, totalCostUsd: 0.5, notify: "finish",
    resumes: 0, cliSession: "cli", cliSessionCreated: true, channelKey: "k", lastRequest: null, ...overrides,
  };
  store.save(record);
  return record;
}

test("the description renders goal, task, agent, account, process and last step lines in the original layout", () => {
  const text = agentDescription(sample(), store, env.settings, NOW, { withResult: false, withTask: true });
  const lines = text.split("\n");
  expect(lines[0]).toBe("goal: Check tests");
  expect(lines[1]).toBe("task: Check the tests in /repo and report.");
  expect(lines[2]).toBe("subagent: #4 | type: rozpoznanie | state: ready (waiting for a message)");
  expect(lines[3]).toBe("account: gateway | model: Danaco Agent [danaco-agent-5-0] | system account: user");
  expect(lines[4]).toBe("process: background 11, Code CLI 22 | time: 3:00 | turns: 1");
  expect(lines[5]).toBe("last step: writes: done");
  expect(text).not.toContain("result");
});

test("the description shows the task as a file path when the task is a short reference to one file", () => {
  const text = agentDescription(sample({ task: "Wykonaj zadanie z pliku /repo/docs/task.md" }), store, env.settings, NOW, { withResult: false, withTask: true });
  expect(text.split("\n")[1]).toBe("task: /repo/docs/task.md");
  expect(fileReference("Zobacz /a/b.md", env.settings)).toBe("/a/b.md");
  expect(fileReference("Compare /a/b.md with /c/d.md", env.settings)).toBeNull();
  expect(fileReference("Do something unusual with /a/b.md now please", env.settings)).toBeNull();
  expect(fileReference("line\n/a/b.md", env.settings)).toBeNull();
});

test("the shortened result keeps 40 lines and 4000 characters, points to the file and offers full=true", () => {
  const long = Array.from({ length: 60 }, (_, index) => "line " + String(index + 1) + " " + "x".repeat(100)).join("\n");
  const [shortened, cut] = truncateResult(long, env.settings);
  expect(cut).toBe(true);
  expect(shortened.split("\n").length).toBeLessThanOrEqual(40);
  expect(shortened.length).toBe(4000);
  const manyShort = Array.from({ length: 60 }, (_, index) => "line " + String(index + 1)).join("\n");
  expect(truncateResult(manyShort, env.settings)[0].split("\n").length).toBe(40);
  expect(truncateResult("short\n", env.settings)).toEqual(["short", false]);
  const text = agentDescription(sample({ result: long }), store, env.settings, NOW, { withResult: true });
  expect(text).toContain("result (truncated to 40 lines / 4000 characters):");
  expect(text).toContain("Full result in file: " + store.resultPath(4) + " (or AgentResult with full=true).");
  expect(readFileSync(store.resultPath(4), "utf8")).toBe(long);
  const plain = agentDescription(sample({ result: "ok" }), store, env.settings, NOW, { withResult: true });
  expect(plain).toContain("\nresult:\nok\nFull result in file: " + store.resultPath(4) + ".");
});

test("the full result is capped at 10000 characters with a note about the file and shows the model level", () => {
  const huge = "y".repeat(12000);
  const text = agentDescription(sample({ result: huge }), store, env.settings, NOW, { withResult: true, full: true });
  expect(text).toContain("[shown 10000 of 12000 characters; full content in file: " + store.resultPath(4) + "]");
  expect(text).toContain("| level: model-x |");
  expect(text).not.toContain("truncated");
});

test("role, scope, worktree, request, error and running lines appear only when their data is present", () => {
  const rich = sample({ role: "executor", roleName: "executor", effort: "high", maxTurns: 10, budgetUsd: 2, totalCostUsd: 0.5, writeScope: ["/repo/src"], worktree: true, lastRequest: { at: "2026-11-18T10:02:00Z", text: "Which variant?" }, error: "boom" });
  const text = agentDescription(rich, store, env.settings, NOW, { withResult: false });
  expect(text).toContain("role: executor, effort: high, max turns: 10, cost: 0.50 of 2 USD");
  expect(text).toContain("write scope: /repo/src");
  expect(text).toContain("worktree: separate working tree");
  expect(text).toContain("request to the main agent (2026-11-18T10:02:00Z): Which variant?");
  expect(text).toContain("error: boom");
  const working = agentDescription(sample({ state: "working", result: "", runnerPid: process.pid }), store, env.settings, NOW, { withResult: true });
  expect(working).toContain("Work in progress; result: AgentResult with wait_s or a notification at the nearest step.");
  expect(working).not.toContain("role:");
});

test("a sent message is rendered with sender and UTC clock in the description", () => {
  const text = agentDescription(sample(), store, env.settings, NOW, { withResult: false, message: "Use variant B" });
  expect(text).toContain("message (from main agent, 10:05 UTC): Use variant B");
});

test("state labels and list filters match the original tables", () => {
  expect(STATE_LABELS).toEqual({ queued: "queued (waiting for a remote slot)", starting: "starting", working: "working", ready: "ready (waiting for a message)", finished: "finished", error: "error", stopped: "stopped" });
  const records = [sample({ number: 1, state: "working", runnerPid: process.pid }), sample({ number: 2, state: "finished" }), sample({ number: 3, state: "error" }), sample({ number: 4, state: "stopped" }), sample({ number: 5, state: "ready" })];
  expect(selectAgents(records, "all").length).toBe(5);
  expect(selectAgents(records, "working").map((record) => record.number)).toEqual([1]);
  expect(selectAgents(records, "finished").map((record) => record.number)).toEqual([2, 5]);
  expect(selectAgents(records, "failed").map((record) => record.number)).toEqual([3]);
  expect(selectAgents(records, "error").map((record) => record.number)).toEqual([3]);
  expect(selectAgents(records, "stopped").map((record) => record.number)).toEqual([4]);
  expect(selectAgents(records, "ready").map((record) => record.number)).toEqual([5]);
  expect(Object.keys(LIST_FILTERS)).toEqual(["all", "working", "finished", "failed", "stopped", "error", "starting", "ready"]);
});

test("the list text has the original header and per-agent line with the result path when the file exists", () => {
  expect(listRender("all", [], store, env.settings, NOW)).toBe("Agents of this session: none. AgentStart starts an agent.");
  expect(listRender("working", [], store, env.settings, NOW)).toBe("Agents of this session in state working: none.");
  const record = sample();
  store.writeResultFile(4, "r");
  const text = listRender("all", [record], store, env.settings, NOW);
  expect(text.split("\n")[0]).toBe("Agents of this session (1, filter all); agent result: AgentResult.");
  expect(text.split("\n")[1]).toBe("- #4 ready: Check tests | type rozpoznanie | model Danaco Agent [danaco-agent-5-0] | time 3:00 | cost 0.50 USD | result: " + store.resultPath(4));
});

test("resultClock normalises M:SS and H:MM:SS to hh:mm:ss and dashes other formats", () => {
  expect(resultClock("5:07")).toBe("00:05:07");
  expect(resultClock("1:02:03")).toBe("01:02:03");
  expect(resultClock("-")).toBe("-");
  expect(resultClock("1:2:3:4")).toBe("-");
});

test("the agent card and timeline carry state, cost and start/end events for the result view", () => {
  const record = sample({ error: "" });
  const card = agentCard(record, env.settings, NOW, "/x/wynik.txt");
  expect(card.title).toBe("agent #4: Check tests");
  expect(card.severity).toBe("success");
  expect(card.fields?.map((field) => field.key)).toEqual(["state", "type", "model", "duration", "cost", "turns", "last step", "result file"]);
  const entries = agentTimeline(record, NOW);
  expect(entries.map((entry) => entry.label)).toEqual(["started", "last step", "ready (waiting for a message)"]);
  const view = resultView(record, env.settings, NOW, null);
  expect(view.root.kind).toBe("cards");
  expect(view.root.children?.[0]?.kind).toBe("timeline");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
