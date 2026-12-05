// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/daemon-verbs.test.ts
// Responsibility:   Moduł daemon-verbs.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import {
  DAEMON_VERBS,
  DEFAULT_VERB_LIMITS,
  STOP_SIGNALS,
  executeVerbRequest,
  normalizeVerbRequest,
} from "@danaco-code-cli/engine/agents/daemon-verbs.ts";
import type { VerbBackend, VerbTarget } from "@danaco-code-cli/engine/agents/daemon-verbs.ts";
import { AgentStore, readAgentsSettings } from "@danaco-code-cli/engine/tools/agents/index.ts";
import { FILES } from "@danaco-code-cli/engine/tools/agents/store.ts";
import type { AgentRecord } from "@danaco-code-cli/engine/tools/agents/index.ts";
import { agentControlTool, agentVerbBackend, controlView, killGroup, runControl, tailFile, targetOf } from "@danaco-code-cli/engine/tools/agents/control.ts";
import type { ControlDeps } from "@danaco-code-cli/engine/tools/agents/control.ts";
import type { AgentsRuntime } from "@danaco-code-cli/engine/tools/agents/common.ts";
import type { ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";

function target(overrides: Partial<VerbTarget>): VerbTarget {
  return { token: "1", name: "agent-1", number: 1, running: false, final: true, ...overrides };
}

function fakeBackend(overrides: Partial<VerbBackend> = {}): VerbBackend {
  return {
    resolve: (token) => (token === "9" ? undefined : target({ token, number: Number.parseInt(token, 10) })),
    logs: async () => ["line-a", "line-b"],
    attach: async () => "state=working",
    stop: async () => {},
    kill: async () => {},
    respawn: async () => "respawned as pid 10",
    rm: async () => {},
    ...overrides,
  };
}

test("the verb set and signal set match the protocol", () => {
  expect([...DAEMON_VERBS]).toEqual(["logs", "attach", "stop", "kill", "respawn", "rm"]);
  expect([...STOP_SIGNALS]).toEqual(["TERM", "INT", "HUP", "KILL"]);
});

test("normalize rejects an unknown verb, empty targets and reserved names", () => {
  expect(normalizeVerbRequest({ verb: "burn", targets: [1] }).ok).toBe(false);
  expect(normalizeVerbRequest({ verb: "stop", targets: [] }).ok).toBe(false);
  const reserved = normalizeVerbRequest({ verb: "kill", targets: ["MAIN"] });
  expect(reserved.ok).toBe(false);
  if (!reserved.ok) expect(reserved.error.code).toBe("reserved_name");
});

test("normalize dedupes targets, bounds their count and fills the tail default", () => {
  const ok = normalizeVerbRequest({ verb: "logs", targets: [1, 1, "2"] });
  expect(ok.ok).toBe(true);
  if (ok.ok) {
    expect(ok.value.targets).toEqual(["1", "2"]);
    expect(ok.value.tailLines).toBe(DEFAULT_VERB_LIMITS.defaultTailLines);
  }
  const many = Array.from({ length: DEFAULT_VERB_LIMITS.maxTargets + 1 }, (_, index) => index + 1);
  const tooMany = normalizeVerbRequest({ verb: "stop", targets: many });
  expect(tooMany.ok).toBe(false);
});

test("normalize validates the tail and the signal", () => {
  expect(normalizeVerbRequest({ verb: "logs", targets: [1], tailLines: 0 }).ok).toBe(false);
  expect(normalizeVerbRequest({ verb: "logs", targets: [1], tailLines: 99999 }).ok).toBe(false);
  expect(normalizeVerbRequest({ verb: "stop", targets: [1], signal: "BOOM" }).ok).toBe(false);
  const withSignal = normalizeVerbRequest({ verb: "stop", targets: [1], signal: "KILL" });
  expect(withSignal.ok).toBe(true);
  if (withSignal.ok) expect(withSignal.value.signal).toBe("KILL");
});

test("logs and attach carry their lines back", async () => {
  const logs = await executeVerbRequest({ verb: "logs", targets: ["1"], tailLines: 5 }, fakeBackend());
  expect(logs.executions[0]?.lines).toEqual(["line-a", "line-b"]);
  expect(logs.results[0]?.detail).toBe("2 log line(s)");
  const attach = await executeVerbRequest({ verb: "attach", targets: ["1"] }, fakeBackend());
  expect(attach.executions[0]?.detail).toBe("state=working");
});

test("kill on a stopped agent is a no-op and kill on a running agent runs the backend", async () => {
  let killed = 0;
  const idle = await executeVerbRequest({ verb: "kill", targets: ["1"] }, fakeBackend({ kill: async () => { killed += 1; } }));
  expect(idle.results[0]?.detail).toBe("not running");
  expect(killed).toBe(0);
  const live = await executeVerbRequest(
    { verb: "kill", targets: ["1"] },
    fakeBackend({ resolve: (token) => target({ token, running: true, final: false }), kill: async () => { killed += 1; } }),
  );
  expect(live.results[0]?.ok).toBe(true);
  expect(killed).toBe(1);
});

test("respawn and rm refuse a running agent", async () => {
  const running = fakeBackend({ resolve: (token) => target({ token, running: true, final: false }) });
  const respawn = await executeVerbRequest({ verb: "respawn", targets: ["1"] }, running);
  expect(respawn.results[0]?.ok).toBe(false);
  const rm = await executeVerbRequest({ verb: "rm", targets: ["1"] }, running);
  expect(rm.results[0]?.detail).toContain("stop or kill");
});

test("a missing target and a throwing backend become failed results", async () => {
  const batch = await executeVerbRequest(
    { verb: "stop", targets: ["1", "9"] },
    fakeBackend({ stop: async () => { throw new Error("socket closed"); } }),
  );
  expect(batch.okCount).toBe(0);
  expect(batch.failCount).toBe(2);
  expect(batch.results.find((item) => item.target === "9")?.detail).toContain("not found");
  expect(batch.results.find((item) => item.target === "1")?.detail).toBe("socket closed");
});

test("a batch counts successes and failures over many targets", async () => {
  const batch = await executeVerbRequest({ verb: "rm", targets: ["1", "2", "9"] }, fakeBackend());
  expect(batch.okCount).toBe(2);
  expect(batch.failCount).toBe(1);
  expect(batch.results.map((item) => item.target)).toEqual(["1", "2", "9"]);
});

// Ta sekcja dotyczy tematu „Narzędzie AgentControl: backend oparty na magazynie w katalogu tymczasowym”.

let dir: string;
let runtime: AgentsRuntime;

function fullRecord(overrides: Partial<AgentRecord>): AgentRecord {
  return {
    number: 1, id: "a1", session: "s1", type: "ogolny", model: "s1", description: "goal", task: "do it",
    state: "stopped", startedAt: "2026-01-01T00:00:00Z", endedAt: "2026-01-01T00:01:00Z", systemAccount: "tester",
    modelAccount: null, workingDirectory: dir, lastStep: "wrote a file", result: "", error: "", turns: 2,
    runnerPid: null, processPid: null, role: "executor", roleName: "Executor", effort: "medium", maxTurns: 10,
    budgetUsd: 0, writeScope: [], worktree: false, totalCostUsd: 0.5, notify: "finish", resumes: 0,
    cliSession: "cli", cliSessionCreated: true, channelKey: "k", lastRequest: null, ...overrides,
  };
}

function controlContext(permit: "allow" | "deny" = "allow"): ToolContext {
  return {
    config: {} as ToolContext["config"],
    env: { DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: dir, USER: "tester" },
    clock: systemClock,
    signal: new AbortController().signal,
    cwd: dir,
    session: { dir, id: "s1" },
    emit: () => {},
    permission: async () => ({ behavior: permit }),
  } as ToolContext;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "daemon-verbs-"));
  const settings = readAgentsSettings({ DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: dir });
  const store = new AgentStore(settings, "s1", "tester");
  store.save(fullRecord({ number: 1 }));
  writeFileSync(join(store.agentDir(1), FILES.runnerLog), "l1\nl2\nl3\n", "utf8");
  runtime = { settings, store, env: { DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: dir, USER: "tester" } };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("targetOf resolves a stored number and rejects malformed tokens", () => {
  const resolved = targetOf(runtime, "1", Date.now());
  expect(resolved?.number).toBe(1);
  expect(resolved?.running).toBe(false);
  expect(resolved?.final).toBe(true);
  expect(targetOf(runtime, "abc", Date.now())).toBeUndefined();
  expect(targetOf(runtime, "01", Date.now())).toBeUndefined();
  expect(targetOf(runtime, "7", Date.now())).toBeUndefined();
});

test("tailFile returns the trailing lines and an empty list for a missing file", () => {
  const path = join(runtime.store.agentDir(1), FILES.runnerLog);
  expect(tailFile(path, 2)).toEqual(["l2", "l3"]);
  expect(tailFile(join(dir, "nope.log"), 5)).toEqual([]);
});

test("the backend reads logs, kills a running target and removes a finished one", async () => {
  const calls: { killed: number[]; launched: string[] } = { killed: [], launched: [] };
  const deps: ControlDeps = {
    launch: (directory) => { calls.launched.push(directory); return 4242; },
    killGroup: (pid) => { calls.killed.push(pid); },
    stop: async () => {},
  };
  const backend = agentVerbBackend(runtime, systemClock, deps);
  expect(await backend.logs(target({}), 2)).toEqual(["l2", "l3"]);
  await backend.kill(target({ running: true }), "KILL");
  expect(calls.killed).toEqual([0]);
  expect(runtime.store.load(1, Date.now()).state).toBe("stopped");
  const detail = await backend.respawn(target({}));
  expect(detail).toBe("respawned as pid 4242");
  expect(runtime.store.peek(1)?.state).toBe("working");
  expect(runtime.store.peek(1)?.runnerPid).toBe(4242);
  expect(calls.launched[0]).toBe(runtime.store.agentDir(1));
  await backend.rm(target({}));
  expect(runtime.store.peek(1)).toBeNull();
});

test("the backend attach snapshot shows the state and the result flag", async () => {
  const backend = agentVerbBackend(runtime, systemClock);
  const snapshot = await backend.attach(target({}));
  expect(snapshot).toContain("state=stopped");
  expect(snapshot).toContain("result file: no");
});

test("runControl stops an agent under an allowing gate", async () => {
  const result = await runControl({ verb: "stop", targets: [1] }, controlContext());
  expect(result.isError).toBeUndefined();
  const data = result.data as { batch: { okCount: number } };
  expect(data.batch.okCount).toBe(1);
  expect(runtime.store.hasMarker(1, FILES.stopMarker)).toBe(true);
});

test("runControl refuses a denied gate and a malformed request", async () => {
  await expect(runControl({ verb: "stop", targets: [1] }, controlContext("deny"))).rejects.toThrow();
  await expect(runControl({ verb: "burn", targets: [1] }, controlContext())).rejects.toThrow();
});

test("controlView renders one card per execution and killGroup ignores a dead pid", () => {
  const view = controlView("logs", [{ target: "1", ok: true, detail: "2 log line(s)", lines: ["a", "b"] }, { target: "2", ok: false, detail: "boom" }]);
  expect(view.version).toBe(1);
  expect(view.root.kind).toBe("cards");
  expect(() => killGroup(0, "TERM")).not.toThrow();
});

test("the tool definition carries the verb enum and a write side effect", () => {
  const settings = readAgentsSettings({ DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: dir });
  const tool = agentControlTool(settings);
  expect(tool.name).toBe("AgentControl");
  expect(tool.sideEffects).toBe("write");
  expect(tool.inputSchema.properties.verb?.enum).toEqual([...DAEMON_VERBS]);
});

test("the tool schema descriptions state the limits from DEFAULT_VERB_LIMITS", () => {
  const settings = readAgentsSettings({ DANACO_CODE_CLI_TOOLS_AGENTS_BASE_DIR_TEMPLATE: dir });
  const properties = agentControlTool(settings).inputSchema.properties;
  const targets = properties.targets?.description ?? "";
  expect(DEFAULT_VERB_LIMITS.maxTargets).toBe(50);
  expect(targets).toContain("at most " + String(DEFAULT_VERB_LIMITS.maxTargets) + ".");
  expect(targets).not.toContain("300");
  const tailLines = properties.tailLines;
  expect(tailLines?.description).toContain("Default: " + String(DEFAULT_VERB_LIMITS.defaultTailLines) + ".");
  expect(tailLines?.maximum).toBe(DEFAULT_VERB_LIMITS.maxTailLines);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
