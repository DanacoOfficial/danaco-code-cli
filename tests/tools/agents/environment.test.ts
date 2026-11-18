// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy środowiska agentów w tle: konto systemowe, katalog domowy i zmienne procesu w tle
// pochodzą wyłącznie ze środowiska kontekstu wywołania.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolRegistry } from "../../../src/tools/tool.ts";
import type { ToolResult } from "../../../src/tools/tool.ts";
import { agentsToolsFromEnv } from "../../../src/tools/agents/index.ts";
import type { AgentRecord } from "../../../src/tools/agents/index.ts";
import { readRunnerEnvironment, runnerEnvironment } from "../../../src/tools/agents/runner.ts";
import { expandHome, normalizeScope } from "../../../src/tools/agents/start.ts";
import { systemAccount } from "../../../src/tools/agents/store.ts";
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

/** Wywołuje narzędzie z rejestru zbudowanego ze środowiska testu. */
async function call(name: string, input: Record<string, unknown>): Promise<ToolResult> {
  const registry = new ToolRegistry();
  for (const tool of agentsToolsFromEnv(env.env)) registry.register(tool);
  const outcome = await registry.call(name, input, makeContext(SESSION));
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

test("systemAccount prefers USER from the injected environment and falls back to the passwd entry of the process uid", () => {
  expect(systemAccount({ USER: "alice" })).toBe("alice");
  const fallback = systemAccount({});
  expect(fallback.length).toBeGreaterThan(0);
  expect(systemAccount({ USER: "" })).toBe(fallback);
});

test("expandHome and normalizeScope resolve the tilde with HOME from the injected environment only", () => {
  expect(expandHome("~/work/a", { HOME: "/srv/home" })).toBe("/srv/home/work/a");
  expect(expandHome("~", { HOME: "/srv/home" })).toBe("/srv/home");
  expect(expandHome("/abs/~/x", { HOME: "/srv/home" })).toBe("/abs/~/x");
  expect(normalizeScope(["~/project/src"], "/tmp", env.settings, { HOME: "/srv/home" })).toEqual(["/srv/home/project/src"]);
});

test("runnerEnvironment passes only the allow-list, the TOOLS_AGENTS group and the account, never other variables", () => {
  const out = runnerEnvironment({ PATH: "/bin", TMPDIR: "/t", USER: "alice", API_TOKEN: "secret", DANACO_CODE_CLI_TOOLS_AGENTS: "1", DANACO_TOOLS_AGENTS_FOLLOW: "1", DANACO_TOOLS_OTHER_X: "1" });
  expect(out).toEqual({ PATH: "/bin", TMPDIR: "/t", USER: "alice", DANACO_CODE_CLI_TOOLS_AGENTS: "1", DANACO_TOOLS_AGENTS_FOLLOW: "1", DANACO_SUBAGENT: "1" });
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
