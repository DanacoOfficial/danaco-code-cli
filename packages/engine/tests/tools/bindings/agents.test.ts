// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/bindings/agents.test.ts
// Responsibility:   Testy połączenia „agents”: księga zużycia dla SessionCost oraz agenci Code CLI na pulpicie Status.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentStore, readAgentsSettings } from "@danaco-code-cli/engine/tools/agents/index.ts";
import { fromDisk } from "@danaco-code-cli/engine/tools/agents/store.ts";
import { agentsBinding } from "@danaco-code-cli/engine/tools/bindings/agents.ts";
import { childEntries } from "@danaco-code-cli/engine/tools/bindings/agents/children.ts";
import { usageRecords } from "@danaco-code-cli/engine/tools/bindings/agents/usage.ts";
import { composeBindings } from "@danaco-code-cli/engine/tools/bindings/index.ts";
import { SESSION_ID, openTestSession } from "./support.ts";
import type { TestSession } from "./support.ts";

let session: TestSession;

function usageEvent(seq: number, requestId: string): string {
  const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 5000, cache_creation_input_tokens: 300 };
  const payload = { requestId, model: "test-model", modelCode: "test-model", attempt: 1, usage };
  return JSON.stringify({ seq, logicalTs: seq, wallTs: 1_763_590_000_000 + seq, sessionId: SESSION_ID, type: "usage.settled", requestId, actor: "model", payload });
}

function saveChild(number: number, state: string, costUsd: number): void {
  const store = new AgentStore(readAgentsSettings(session.env), SESSION_ID, "tester");
  store.save(fromDisk({ nr: number, id: "child-" + String(number), stan: state, opis: "przegląd testów", model: "child-model", typ: "ogolny", pid_runnera: process.pid, koszt_laczny_usd: costUsd, start: "2026-11-19T10:00:00Z" }));
}

beforeEach(() => {
  session = openTestSession((dir) => ({ DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: join(dir, "state", "{user}") }));
});

afterEach(async () => {
  await session.close();
});

test("the usage records come from the session journal priced by the cost ledger, one record per model request", async () => {
  writeFileSync(join(session.dir, "events.jsonl"), usageEvent(1, "request-1") + "\n" + usageEvent(2, "request-2") + "\n");
  const records = await usageRecords(session.env, session.dir, []);
  expect(records.length).toBe(2);
  expect(records[0]).toMatchObject({ model: "test-model", agent: "main", input_tokens: 1000, output_tokens: 200, cache_read_tokens: 5000, cache_write_tokens: 300 });
  expect(records[0]?.at).toBe(1_763_590_000_001);
});

test("a session without a journal has no usage records and agents without cost are left out", async () => {
  const records = await usageRecords(session.env, session.dir, [{ label: "agent-1", model: "", costUsd: 0, at: 1 }, { label: "agent-2", model: "", costUsd: 0.5, at: 2 }]);
  expect(records).toEqual([{ at: 2, model: "nieznany", agent: "agent-2", input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0.5 }]);
});

test("SessionCost reports the main agent from the journal and a child of the Agent primitive from the Code CLI store", async () => {
  writeFileSync(join(session.dir, "events.jsonl"), usageEvent(1, "request-1") + "\n");
  saveChild(1, "pracuje", 0.25);
  const cost = await session.run("SessionCost", {});
  expect(cost.text).toContain("wejście 1000");
  expect(cost.text).toContain("test-model");
  expect(cost.text).toContain("sub-1 $0.2500");
  expect(cost.text).toContain("main $");
});

test("Status lists a working child of the Agent primitive with a prefixed number", async () => {
  saveChild(1, "pracuje", 0);
  saveChild(2, "gotowy", 0);
  const status = await session.run("Status", { sections: ["agents"], verbosity: "verbose" });
  expect(status.text).toContain("agents: working 1");
  expect(status.text).toContain("#sub-1 running ogolny child-model przegląd testów");
});

test("the children of the Agent primitive are read without changing the Code CLI store", () => {
  saveChild(3, "pracuje", 0);
  const entries = childEntries(session.env, SESSION_ID, Date.now());
  expect(entries.map((entry) => entry.number)).toEqual(["sub-3"]);
  expect(new AgentStore(readAgentsSettings(session.env), SESSION_ID, "tester").peek(3)?.state).toBe("working");
});

test("AgentList shows the agents of the Code CLI store next to the native ones, AgentWait steers only native agents", async () => {
  saveChild(1, "pracuje", 0);
  const list = await session.run("AgentList", {});
  expect(list.text).toContain("sub-1 · running · ogolny · child-model · przegląd testów");
  const waiting = await session.run("AgentWait", {});
  expect(waiting.text).toContain("no_agents");
});

test("AgentResult with a sub-N number reads the child of the Agent primitive from the Code CLI store at once", async () => {
  saveChild(2, "gotowy", 0);
  const result = await session.call("AgentResult", { number: "sub-2" });
  expect(result.isError).not.toBe(true);
  expect(result.text).toContain("subagent: #2 | type: ogolny");
  const missing = await session.call("AgentResult", { number: "sub-9" }).catch((failure: unknown) => failure);
  expect(missing instanceof Error || (missing as { isError?: boolean }).isError === true).toBe(true);
});

test("the agents binding provides the agents and usage interfaces exactly once in the composed bindings", () => {
  const context = { env: session.env, cwd: session.dir, session: { dir: session.dir, id: SESSION_ID }, permission: async () => ({ behavior: "allow" as const }), emit: () => {} };
  expect(Object.keys(agentsBinding.services?.(context) ?? {}).sort()).toEqual(["agents", "usage"]);
  const composed = composeBindings(context);
  expect(composed.services["agents"]).toBeDefined();
  expect(composed.services["usage"]).toBeDefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
