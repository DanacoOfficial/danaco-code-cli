// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/environment.test.ts
// Responsibility:   Testy środowiska agentów w tle: konto systemowe, katalog domowy i zmienne procesu w tle pochodzą wyłącznie ze środowiska kontekstu wywołania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolResult } from "@danaco-code-cli/engine/tools/tool.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/index.ts";
import { readRunnerEnvironment, runnerEnvironment } from "@danaco-code-cli/engine/tools/agents/runner.ts";
import { expandHome, normalizeScope, runStart, withAgentTtl } from "@danaco-code-cli/engine/tools/agents/start.ts";
import { runStop } from "@danaco-code-cli/engine/tools/agents/stop.ts";
import { systemAccount } from "@danaco-code-cli/engine/tools/agents/store.ts";
import { TASK, applyEnv, makeContext, makeTestEnv, sessionStore, waitUntil } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

/** Środowisko bieżącego testu. */
let env: AgentsTestEnv;
/** Sesja zlecająca testów. */
const SESSION = "session-env";

beforeEach(() => {
  env = makeTestEnv();
});
afterEach(async () => {
  for (const record of sessionStore(SESSION).all(Date.now())) if (record.state === "working" || record.state === "starting") await call("AgentStop", { number: record.number });
  env.cleanup();
});

/** Wykonuje uruchomienie albo zatrzymanie agenta w kontekście środowiska testu. */
async function call(name: "AgentStart" | "AgentStop", input: Record<string, unknown>): Promise<ToolResult> {
  return (name === "AgentStart" ? runStart : runStop)(input, makeContext(SESSION));
}

test("systemAccount prefers USER from the injected environment and falls back to the passwd entry of the process uid", () => {
  expect(systemAccount({ USER: "alice" })).toBe("alice");
  const fallback = systemAccount({});
  expect(fallback.length).toBeGreaterThan(0);
  expect(systemAccount({ USER: "" })).toBe(fallback);
});

test("expandHome and normalizeScope resolve the tilde with HOME from the injected environment only", () => {
  expect(expandHome("~/work/a", { HOME: "/work/home" })).toBe("/work/home/work/a");
  expect(expandHome("~", { HOME: "/work/home" })).toBe("/work/home");
  expect(expandHome("/abs/~/x", { HOME: "/work/home" })).toBe("/abs/~/x");
  expect(normalizeScope(["~/project/src"], "/tmp", env.settings, { HOME: "/work/home" })).toEqual(["/work/home/project/src"]);
});

test("runnerEnvironment passes only the allow-list, the TOOLS_AGENTS group and the account, never other variables", () => {
  const out = runnerEnvironment({ PATH: "/bin", TMPDIR: "/t", USER: "alice", API_TOKEN: "secret", DANACO_CODE_CLI_TOOLS_AGENTS: "1", DANACO_CODE_CLI_TOOLS_AGENTS_FOLLOW: "1", DANACO_TOOLS_OTHER_X: "1" });
  expect(out).toEqual({ PATH: "/bin", TMPDIR: "/t", USER: "alice", DANACO_CODE_CLI_TOOLS_AGENTS: "1", DANACO_CODE_CLI_TOOLS_AGENTS_FOLLOW: "1", DANACO_SUBAGENT: "1" });
});

test("runnerEnvironment passes the prompt cache variables except the query source, and the agent ttl replaces the inherited one", () => {
  const parent = { USER: "alice", DANACO_CODE_CLI_CACHE_TTL_SUBAGENT: "1h", DANACO_CODE_CLI_CACHE_SUBAGENT_EVICT: "1", DANACO_CODE_CLI_CACHE_QUERY_SOURCE: "sdk", DANACO_CODE_CLI_CACHE_AGENT_TTL: "5m" };
  expect(runnerEnvironment(withAgentTtl(parent, "1h"))).toEqual({ USER: "alice", DANACO_CODE_CLI_CACHE_TTL_SUBAGENT: "1h", DANACO_CODE_CLI_CACHE_SUBAGENT_EVICT: "1", DANACO_CODE_CLI_CACHE_AGENT_TTL: "1h", DANACO_SUBAGENT: "1" });
  expect(runnerEnvironment(withAgentTtl(parent, undefined))["DANACO_CODE_CLI_CACHE_AGENT_TTL"]).toBeUndefined();
});

test("AgentStart stores the background process environment built from the context environment in the agent directory", async () => {
  applyEnv({ API_TOKEN: "secret", LANG: "pl_PL.UTF-8" });
  const started = await call("AgentStart", { task: TASK });
  const agent = (started.data as { agent: AgentRecord }).agent;
  expect(agent.systemAccount).toBe("tester");
  const store = sessionStore(SESSION);
  expect(store.agentDir(1)).toBe(join(env.root, "state", "tester", SESSION, "001"));
  const stored = readRunnerEnvironment(store.agentDir(1));
  expect(stored).toEqual(runnerEnvironment(env.env));
  expect(stored?.["API_TOKEN"]).toBeUndefined();
  expect(stored?.["LANG"]).toBe("pl_PL.UTF-8");
  expect(stored?.["DANACO_SUBAGENT"]).toBe("1");
  expect(readFileSync(join(store.agentDir(1), "srodowisko.json"), "utf8")).toContain('"USER": "tester"');
  await waitUntil(() => store.load(1, Date.now()).state === "ready", 15000);
  expect(store.load(1, Date.now()).turns).toBe(1);
});

test("readRunnerEnvironment returns null for a directory without a stored environment", () => {
  expect(readRunnerEnvironment(join(env.root, "missing"))).toBeNull();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
