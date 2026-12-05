// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/handback.test.ts
// Responsibility:   Testy narzędzia SubagentHandback: walidacja raportu, ocena włączenia, widok wyniku, wykonanie narzędzia (zwrot przyjęty, odrzucony, odmowa uprawnień) oraz schemat wejścia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  evaluateHandback,
  handbackView,
  readHandbackReport,
  runHandback,
  stringArrayArgument,
  subagentHandbackTool,
} from "@danaco-code-cli/engine/tools/agents/handback.ts";
import { applyEnv, currentSettings, makeContext, makeTestEnv } from "./helpers.ts";
import type { AgentsTestEnv } from "./helpers.ts";

let active: AgentsTestEnv;

beforeEach(() => {
  active = makeTestEnv();
});

afterEach(() => {
  active.cleanup();
});

test("string array argument validates items and shape", () => {
  const settings = currentSettings();
  expect(stringArrayArgument({ a: ["x", "y"] }, "a", 5, 100)).toEqual(["x", "y"]);
  expect(stringArrayArgument({}, "a", 5, 100)).toBeUndefined();
  expect(() => stringArrayArgument({ a: ["x", 2] }, "a", 5, 100)).toThrow();
  expect(() => stringArrayArgument({ a: ["x"] }, "a", 0, 100)).toThrow();
  expect(settings.MAX_SCOPE_DIRS).toBeGreaterThan(0);
});

test("report reads optional fields only when present", () => {
  const settings = currentSettings();
  const minimal = readHandbackReport({ summary: "done" }, settings);
  expect(minimal).toEqual({ summary: "done" });
  const full = readHandbackReport({ summary: "done", details: "more", artifacts: ["/a"], next_steps: ["review"] }, settings);
  expect(full.details).toBe("more");
  expect(full.artifacts).toEqual(["/a"]);
  expect(full.nextSteps).toEqual(["review"]);
});

test("evaluate reflects the enable switch", () => {
  const report = { summary: "done" };
  expect(evaluateHandback(report, true)).toEqual({ accepted: true, report });
  const rejected = evaluateHandback(report, false);
  expect(rejected.accepted).toBe(false);
});

test("view differs for accepted and rejected outcomes", () => {
  const accepted = handbackView({ accepted: true, report: { summary: "ok" } });
  expect(JSON.stringify(accepted)).toContain("accepted");
  const rejected = handbackView({ accepted: false, reason: "off" });
  expect(JSON.stringify(rejected)).toContain("reason");
});

test("run accepts the handback by default", async () => {
  const context = makeContext("handback-ok");
  const result = await runHandback({ summary: "finished the module" }, context);
  const data = result.data as { outcome: { accepted: boolean } };
  expect(data.outcome.accepted).toBe(true);
  expect(result.isError).toBe(false);
});

test("run rejects when handback is disabled", async () => {
  applyEnv({ DANACO_CODE_CLI_AGENT_HANDBACK_ENABLE: "false" });
  const context = makeContext("handback-off");
  const result = await runHandback({ summary: "finished" }, context);
  expect(result.isError).toBe(true);
});

test("run refuses without permission", async () => {
  const context = makeContext("handback-deny", { decision: { behavior: "deny", reason: "blocked" } });
  await expect(runHandback({ summary: "finished" }, context)).rejects.toThrow();
});

test("tool definition exposes the handback schema", () => {
  const tool = subagentHandbackTool(currentSettings());
  expect(tool.name).toBe("SubagentHandback");
  expect(tool.sideEffects).toBe("read");
  expect(tool.inputSchema.required).toEqual(["summary"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
