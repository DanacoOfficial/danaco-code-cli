// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/permissions.test.ts
// Responsibility:   Testy kontroli uprawnień trybu usługi: decyzja sektora uprawnień, pytanie do klienta z sugestiami, aktualizacje z odpowiedzi klienta, odmowy w wyniku tury i odmowa wynikająca z trybu plan.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { createPermissionGate, parsePermissionResult, sectorPort, PERMISSION_FAILED, PLAN_REASON } from "@danaco-code-cli/engine/service/permissions.ts";
import type { SectorPort } from "@danaco-code-cli/engine/service/permissions.ts";
import type { ControlRequests } from "@danaco-code-cli/engine/service/requests.ts";
import { createSessionState } from "@danaco-code-cli/engine/service/state.ts";
import type { GatedDecision } from "@danaco-code-cli/engine/tools/permission-adapter.ts";
import { createWorkspace, runtimeIn } from "../permissions/gate-fixture.ts";

const workspace = createWorkspace();
afterAll(() => workspace.cleanup());

const REQUEST = { tool: "Bash", sideEffects: "exec" as const, input: { command: "npm test" } };

interface Harness {
  state: ReturnType<typeof createSessionState>;
  sent: Record<string, unknown>[];
  applied: unknown[];
  recorded: boolean[];
  errors: string[];
  gate: ReturnType<typeof createPermissionGate>;
}

function harness(decision: GatedDecision | Error, answer: unknown = { behavior: "allow" }, failure?: string): Harness {
  const state = createSessionState("s1", "default");
  const sent: Record<string, unknown>[] = [];
  const applied: unknown[] = [];
  const recorded: boolean[] = [];
  const errors: string[] = [];
  const requests = {
    send: async (body: Record<string, unknown>, options: { parse(value: unknown): unknown }) => {
      sent.push(body);
      if (answer instanceof Error) throw answer;
      return options.parse(answer);
    },
  } as unknown as ControlRequests;
  const sector: SectorPort = {
    evaluate: async () => {
      if (decision instanceof Error) throw decision;
      return decision;
    },
    applyOperatorUpdates: (raw) => {
      applied.push(raw);
      return failure;
    },
    recordOperatorDecision: (approved) => void recorded.push(approved),
  };
  const gate = createPermissionGate({ state, requests, currentToolUseId: () => "tu1", signal: () => undefined, sector, logError: (text) => errors.push(text) });
  return { state, sent, applied, recorded, errors, gate };
}

test("an allowance of the sector is returned without asking the client", async () => {
  const plain = harness({ behavior: "allow", reason: "rule" });
  expect(await plain.gate(REQUEST)).toEqual({ behavior: "allow" });
  expect(plain.sent).toEqual([]);
  const changed = harness({ behavior: "allow", reason: "hook", updatedInput: { command: "ls" } });
  expect(await changed.gate(REQUEST)).toEqual({ behavior: "allow", updatedInput: { command: "ls" } });
});

test("a denial of the sector is recorded for the turn result", async () => {
  const denied = harness({ behavior: "deny", reason: "denied by a permission rule", reasonType: "rule" });
  expect(await denied.gate(REQUEST)).toEqual({ behavior: "deny", reason: "denied by a permission rule" });
  expect(denied.state.denials).toEqual([{ tool_name: "Bash", tool_use_id: "tu1", tool_input: { command: "npm test" } }]);
  const silent = harness({ behavior: "deny" });
  expect(await silent.gate(REQUEST)).toEqual({ behavior: "deny" });
});

test("a denial caused by plan mode carries the plan reason and no client question", async () => {
  const floor = harness({ behavior: "ask", reason: "Cannot call Bash while in plan mode", reasonType: "mode", mode: "plan", firm: true });
  expect(await floor.gate(REQUEST)).toEqual({ behavior: "deny", reason: PLAN_REASON });
  expect(floor.sent).toEqual([]);
  expect(floor.state.denials.length).toBe(1);
});

test("a question goes to the client with suggestions, the blocked path and the reason", async () => {
  const suggestion = { type: "addDirectories" as const, directories: ["/data"], destination: "session" as const };
  const asked = harness({ behavior: "ask", reason: "path is outside", reasonType: "scope", permissionSuggestions: [suggestion], blockedPath: "/data/a.txt" }, { behavior: "allow", updatedInput: { command: "ls" }, updatedPermissions: [{ type: "x" }] });
  expect(await asked.gate(REQUEST)).toEqual({ behavior: "allow", updatedInput: { command: "ls" } });
  expect(asked.sent).toEqual([
    {
      subtype: "can_use_tool",
      tool_name: "Bash",
      input: { command: "npm test" },
      tool_use_id: "tu1",
      permission_suggestions: [{ type: "addDirectories", directories: ["/data"], destination: "session" }],
      blocked_path: "/data/a.txt",
      decision_reason: "path is outside",
    },
  ]);
  expect(asked.applied).toEqual([[{ type: "x" }]]);
  expect(asked.recorded).toEqual([true]);
  expect(asked.errors).toEqual([]);
  const bare = harness({ behavior: "ask" });
  expect(await bare.gate(REQUEST)).toEqual({ behavior: "allow" });
  expect(bare.sent[0]).toEqual({ subtype: "can_use_tool", tool_name: "Bash", input: { command: "npm test" }, tool_use_id: "tu1" });
});

test("updates that cannot be applied are reported and the approved call still runs", async () => {
  const failing = harness({ behavior: "ask", reason: "default" }, { behavior: "allow", updatedPermissions: [] }, "mode is not available");
  expect(await failing.gate(REQUEST)).toEqual({ behavior: "allow" });
  expect(failing.errors).toEqual(["[service] permission updates were not applied: mode is not available\n"]);
});

test("a client denial, a failed question and a failing sector end with a recorded denial", async () => {
  const refused = harness({ behavior: "ask", reason: "default" }, { behavior: "deny", message: "no" });
  expect(await refused.gate(REQUEST)).toEqual({ behavior: "deny", reason: "no" });
  expect(refused.recorded).toEqual([false]);
  expect(refused.applied).toEqual([]);
  const broken = harness({ behavior: "ask", reason: "default" }, new Error("input closed"));
  expect(await broken.gate(REQUEST)).toEqual({ behavior: "deny", reason: `${PERMISSION_FAILED}: Error: input closed` });
  const malformed = harness({ behavior: "ask", reason: "default" }, { behavior: "maybe" });
  expect((await malformed.gate(REQUEST)).behavior).toBe("deny");
  const crashed = harness(new Error("sector failure"));
  expect((await crashed.gate(REQUEST)).reason).toBe(`${PERMISSION_FAILED}: Error: sector failure`);
  for (const run of [refused, broken, malformed, crashed]) expect(run.state.denials.length).toBe(1);
});

test("parsePermissionResult accepts allow and deny with a message only", () => {
  expect(parsePermissionResult({ behavior: "allow" })).toEqual({ behavior: "allow" });
  expect(parsePermissionResult({ behavior: "deny", message: "no" })).toEqual({ behavior: "deny", message: "no" });
  for (const value of [null, "allow", { behavior: "deny" }, { behavior: "ask" }]) expect(() => parsePermissionResult(value)).toThrow("Invalid permission response");
});

test("the sector port evaluates through the session state and applies client updates as the operator", async () => {
  const runtime = runtimeIn(workspace);
  const port = sectorPort(runtime);
  const target = join(workspace.cwd, "a.txt");
  expect((await port.evaluate({ tool: "Read", sideEffects: "read", input: { file_path: target } })).behavior).toBe("allow");
  expect(port.applyOperatorUpdates(undefined)).toBeUndefined();
  expect(port.applyOperatorUpdates(null)).toBeUndefined();
  expect(port.applyOperatorUpdates([{ type: "addRules", rules: [{ toolName: "Read" }], behavior: "deny", destination: "session" }])).toBeUndefined();
  expect((await port.evaluate({ tool: "Read", sideEffects: "read", input: { file_path: target } })).behavior).toBe("deny");
  expect(port.applyOperatorUpdates([{ type: "setMode", mode: "bubble", destination: "session" }])).toContain("internal");
  expect(port.applyOperatorUpdates([{ type: "setMode", mode: "bypassPermissions", destination: "session" }])).toContain("bypassPermissions");
  expect(port.applyOperatorUpdates("nonsense")).toBeDefined();
  port.recordOperatorDecision(true);
  expect(runtime.context.autoMode.denials()).toEqual({ consecutive: 0, total: 0 });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
