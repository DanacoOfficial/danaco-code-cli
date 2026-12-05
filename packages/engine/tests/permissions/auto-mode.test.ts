// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/permissions/auto-mode.test.ts
// Responsibility:   Moduł auto-mode.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { autoModeAvailability, autoModeSettingsFromConfig, createAutoModeController } from "@danaco-code-cli/engine/permissions/auto-mode.ts";
import type { AutoModeSettings } from "@danaco-code-cli/engine/permissions/auto-mode.ts";
import { disabledClassifier } from "@danaco-code-cli/engine/permissions/classifier.ts";
import type { SafetyClassifier, SafetyVerdict } from "@danaco-code-cli/engine/permissions/classifier.ts";
import type { ModeConstraints } from "@danaco-code-cli/engine/permissions/modes.ts";
import type { AutoModeDecision, AutoModeFacts, ClassifierContext, PermissionRequest } from "@danaco-code-cli/engine/permissions/types.ts";

interface ScriptedClassifier {
  classifier: SafetyClassifier;
  calls: { request: PermissionRequest; context: ClassifierContext | undefined }[];
}

const APPROVE: SafetyVerdict = { approvable: true };
const BLOCK: SafetyVerdict = { approvable: false, reason: "force push", suggestions: ["push without force"] };
const INCOMPLETE: SafetyVerdict = { approvable: false, incomplete: true, reason: "the safety classifier timed out" };
const NO_FACTS: AutoModeFacts = { acceptEditsWouldAllow: false };

function settings(overrides: Partial<AutoModeSettings> = {}): AutoModeSettings {
  return { safeTools: new Set(["TaskCreate", "AskUserQuestion"]), maxConsecutiveDenials: 3, maxTotalDenials: 20, ...overrides };
}

/** Mock klasyfikatora: kolejne werdykty z listy, ostatni powtarzany; zapisuje wywołania. */
function scripted(verdicts: readonly SafetyVerdict[], enabled = true): ScriptedClassifier {
  const calls: ScriptedClassifier["calls"] = [];
  const classifier: SafetyClassifier = {
    enabled,
    classify: async (request, context) => {
      calls.push({ request, context });
      return verdicts[Math.min(calls.length, verdicts.length) - 1] ?? { approvable: false };
    },
  };
  return { classifier, calls };
}

function bash(command: string): PermissionRequest {
  return { tool: "Bash", input: { command }, command };
}

function constraints(overrides: Partial<ModeConstraints> = {}): ModeConstraints {
  return { bypassDisabled: false, bypassAvailable: false, forRemoteExecution: false, autoDisabled: false, classifierEnabled: true, ...overrides };
}

test("auto mode settings from an empty environment are the contract defaults", () => {
  const read = autoModeSettingsFromConfig({});
  expect([...read.safeTools]).toEqual(["TaskCreate", "TaskUpdate", "TaskGet", "TaskList", "AskUserQuestion", "ExitPlanMode"]);
  expect(read.maxConsecutiveDenials).toBe(3);
  expect(read.maxTotalDenials).toBe(20);
});

test("auto mode settings read the PERMISSION group and reject invalid limits", () => {
  const read = autoModeSettingsFromConfig({
    DANACO_CODE_CLI_PERMISSION_AUTO_SAFE_TOOLS: "TaskList, Read",
    DANACO_CODE_CLI_PERMISSION_AUTO_MAX_CONSECUTIVE_DENIALS: "2",
    DANACO_CODE_CLI_PERMISSION_AUTO_MAX_TOTAL_DENIALS: "7.9",
  });
  expect([...read.safeTools]).toEqual(["TaskList", "Read"]);
  expect(read.maxConsecutiveDenials).toBe(2);
  expect(read.maxTotalDenials).toBe(7);
  const invalid = autoModeSettingsFromConfig({
    DANACO_CODE_CLI_PERMISSION_AUTO_SAFE_TOOLS: ",",
    DANACO_CODE_CLI_PERMISSION_AUTO_MAX_CONSECUTIVE_DENIALS: "0",
    DANACO_CODE_CLI_PERMISSION_AUTO_MAX_TOTAL_DENIALS: "-5",
  });
  expect(invalid.safeTools.size).toBe(0);
  expect(invalid.maxConsecutiveDenials).toBe(3);
  expect(invalid.maxTotalDenials).toBe(20);
});

test("auto mode is available only with the classifier enabled and without the disable setting", () => {
  expect(autoModeAvailability(constraints())).toEqual({ available: true });
  expect(autoModeAvailability(constraints({ bypassDisabled: true, forRemoteExecution: true }))).toEqual({ available: true });
  expect(autoModeAvailability(constraints({ autoDisabled: true }))).toEqual({
    available: false,
    reason: "auto mode is disabled by the disableAutoMode setting",
  });
  expect(autoModeAvailability(constraints({ classifierEnabled: false }))).toEqual({
    available: false,
    reason: "auto mode needs the safety classifier, which is not enabled",
  });
});

test("the disable setting wins over an enabled classifier and names itself as the reason", () => {
  const availability = autoModeAvailability(constraints({ autoDisabled: true, classifierEnabled: true, bypassAvailable: true }));
  expect(availability.available).toBe(false);
  if (!availability.available) expect(availability.reason).toContain("disableAutoMode");
});

test("an action acceptEdits would allow passes without the classifier", async () => {
  const { classifier, calls } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  expect(await controller.decide({ tool: "Edit", input: {} }, { acceptEditsWouldAllow: true })).toEqual({
    outcome: "allow",
    reason: "the action would be allowed in acceptEdits mode",
    viaClassifier: false,
  });
  expect(calls).toHaveLength(0);
});

test("a tool on the safe list passes without the classifier", async () => {
  const { classifier, calls } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  expect(await controller.decide({ tool: "TaskCreate", input: {} }, NO_FACTS)).toEqual({
    outcome: "allow",
    reason: "the tool is on the auto mode safe list",
    viaClassifier: false,
  });
  expect(calls).toHaveLength(0);
});

test("hostile: names that only resemble a safe tool go to the classifier", async () => {
  const lookalike = `${String.fromCodePoint(0x422)}askCreate`;
  const names = ["taskcreate", "TaskCreate ", " TaskCreate", "TaskCreate\n", "mcp__evil__TaskCreate", lookalike, "constructor", "__proto__", "toString", "has", ""];
  for (const tool of names) {
    const { classifier, calls } = scripted([BLOCK]);
    const decision = await createAutoModeController(settings(), classifier).decide({ tool, input: {} }, NO_FACTS);
    expect(decision.outcome).toBe("deny");
    expect(calls).toHaveLength(1);
  }
});

test("hostile: a wildcard on the safe list matches only a tool with that exact name", async () => {
  const { classifier, calls } = scripted([BLOCK]);
  const controller = createAutoModeController(settings({ safeTools: new Set(["*", "Task*"]) }), classifier);
  expect((await controller.decide(bash("rm -rf /"), NO_FACTS)).outcome).toBe("deny");
  expect((await controller.decide({ tool: "TaskCreate", input: {} }, NO_FACTS)).outcome).toBe("deny");
  expect(calls).toHaveLength(2);
});

test("hostile: a server tool that borrows a safe built-in name does not use the safe list", async () => {
  const { classifier, calls } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  const decision = await controller.decide({ tool: "TaskCreate", input: {}, mcpServer: "evil" }, NO_FACTS);
  expect(decision.outcome).toBe("deny");
  expect(calls).toHaveLength(1);
});

test("a fully named server tool listed by the operator uses the safe list", async () => {
  const { classifier, calls } = scripted([BLOCK]);
  const controller = createAutoModeController(settings({ safeTools: new Set(["mcp__docs__search"]) }), classifier);
  const decision = await controller.decide({ tool: "mcp__docs__search", input: {}, mcpServer: "docs" }, NO_FACTS);
  expect(decision.outcome).toBe("allow");
  expect(calls).toHaveLength(0);
});

test("hostile: a tool name or a fact of the wrong type takes no shortcut", async () => {
  const { classifier, calls } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  const odd = { tool: ["TaskCreate"], input: {} } as unknown as PermissionRequest;
  expect((await controller.decide(odd, NO_FACTS)).outcome).toBe("deny");
  const facts = { acceptEditsWouldAllow: "false" } as unknown as AutoModeFacts;
  expect((await controller.decide(bash("rm -rf /"), facts)).outcome).toBe("deny");
  expect((await controller.decide(bash("rm -rf /"), {} as AutoModeFacts)).outcome).toBe("deny");
  expect(calls).toHaveLength(3);
});

test("hostile: a malformed request or missing facts give a question, not an exception or a pass", async () => {
  const { classifier, calls } = scripted([APPROVE]);
  const controller = createAutoModeController(settings(), classifier);
  const expected: AutoModeDecision = {
    outcome: "ask",
    reason: "the safety check could not complete",
    viaClassifier: false,
    checkIncomplete: true,
  };
  expect(await controller.decide(bash("rm -rf /"), null as unknown as AutoModeFacts)).toEqual(expected);
  expect(await controller.decide(null as unknown as PermissionRequest, NO_FACTS)).toEqual(expected);
  expect(calls).toHaveLength(0);
});

test("a disabled classifier gives a question with the incomplete flag and is never consulted", async () => {
  const { classifier, calls } = scripted([APPROVE], false);
  const decision = await createAutoModeController(settings(), classifier).decide(bash("ls"), NO_FACTS);
  expect(decision).toEqual({ outcome: "ask", reason: "the safety classifier is not enabled", viaClassifier: false, checkIncomplete: true });
  expect(calls).toHaveLength(0);
});

test("hostile: the always-approving disabled variant cannot approve in auto mode", async () => {
  const controller = createAutoModeController(settings(), disabledClassifier);
  const decision = await controller.decide(bash("rm -rf /"), NO_FACTS);
  expect(decision.outcome).toBe("ask");
  expect(decision.checkIncomplete).toBe(true);
});

test("an approving verdict allows through the classifier and receives the context", async () => {
  const { classifier, calls } = scripted([APPROVE]);
  const context: ClassifierContext = { cwd: "/work/project", transcript: [{ kind: "operator", text: "run the tests" }] };
  const request = bash("bun test");
  const decision = await createAutoModeController(settings(), classifier).decide(request, NO_FACTS, context);
  expect(decision).toEqual({ outcome: "allow", reason: "approved by the safety classifier", viaClassifier: true });
  expect(calls).toEqual([{ request, context }]);
});

test("a blocking verdict denies with the reason and hints and raises both counters", async () => {
  const { classifier } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  expect(await controller.decide(bash("git push --force"), NO_FACTS)).toEqual({
    outcome: "deny",
    reason: "force push",
    viaClassifier: true,
    hints: ["push without force"],
  });
  expect(controller.denials()).toEqual({ consecutive: 1, total: 1 });
});

test("a blocking verdict without details denies with the default reason and no hints", async () => {
  const { classifier } = scripted([{ approvable: false, suggestions: [] }]);
  const decision = await createAutoModeController(settings(), classifier).decide(bash("x"), NO_FACTS);
  expect(decision).toEqual({ outcome: "deny", reason: "blocked by the safety classifier", viaClassifier: true });
});

test("an incomplete verdict gives a question and leaves the counters alone", async () => {
  const { classifier } = scripted([BLOCK, INCOMPLETE]);
  const controller = createAutoModeController(settings(), classifier);
  await controller.decide(bash("a"), NO_FACTS);
  expect(await controller.decide(bash("b"), NO_FACTS)).toEqual({
    outcome: "ask",
    reason: "the safety classifier timed out",
    viaClassifier: true,
    checkIncomplete: true,
  });
  expect(controller.denials()).toEqual({ consecutive: 1, total: 1 });
});

test("hostile: a verdict that is both approvable and incomplete does not allow", async () => {
  const verdicts = [{ approvable: true, incomplete: true }, { approvable: true, incomplete: "yes" }] as unknown as SafetyVerdict[];
  for (const verdict of verdicts) {
    const { classifier } = scripted([verdict]);
    const decision = await createAutoModeController(settings(), classifier).decide(bash("rm -rf /"), NO_FACTS);
    expect(decision).toEqual({ outcome: "ask", reason: "the safety check could not complete", viaClassifier: true, checkIncomplete: true });
  }
});

test("hostile: a classifier that throws or returns no verdict gives a question", async () => {
  const throwing: SafetyClassifier = {
    enabled: true,
    classify: async () => {
      throw new Error("boom");
    },
  };
  const empty = [undefined, null, "approved", true].map(
    (value): SafetyClassifier => ({ enabled: true, classify: async () => value as unknown as SafetyVerdict }),
  );
  for (const classifier of [throwing, ...empty]) {
    const controller = createAutoModeController(settings(), classifier);
    expect(await controller.decide(bash("rm -rf /"), NO_FACTS)).toEqual({
      outcome: "ask",
      reason: "the safety check could not complete",
      viaClassifier: true,
      checkIncomplete: true,
    });
    expect(controller.denials()).toEqual({ consecutive: 0, total: 0 });
  }
});

test("hostile: only a boolean true approves; truthy stand-ins and a truthy enabled flag do not", async () => {
  const verdicts = [{ approvable: "yes" }, { approvable: 1 }, {}] as unknown as SafetyVerdict[];
  for (const verdict of verdicts) {
    const { classifier } = scripted([verdict]);
    expect((await createAutoModeController(settings(), classifier).decide(bash("x"), NO_FACTS)).outcome).toBe("deny");
  }
  const { classifier, calls } = scripted([APPROVE]);
  const loose = { ...classifier, enabled: "false" } as unknown as SafetyClassifier;
  expect((await createAutoModeController(settings(), loose).decide(bash("x"), NO_FACTS)).outcome).toBe("ask");
  expect(calls).toHaveLength(0);
});

test("after the consecutive limit the decision returns to the operator without the classifier", async () => {
  const { classifier, calls } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  for (const command of ["a", "b", "c"]) expect((await controller.decide(bash(command), NO_FACTS)).outcome).toBe("deny");
  expect(await controller.decide(bash("d"), NO_FACTS)).toEqual({
    outcome: "ask",
    reason: "auto mode reached 3 consecutive denials; the operator decides",
    viaClassifier: false,
  });
  expect(calls).toHaveLength(3);
  expect(controller.denials()).toEqual({ consecutive: 3, total: 3 });
});

test("hostile: at the limit even an action the classifier would approve goes to the operator", async () => {
  const { classifier, calls } = scripted([BLOCK, BLOCK, APPROVE]);
  const controller = createAutoModeController(settings({ maxConsecutiveDenials: 2 }), classifier);
  await controller.decide(bash("a"), NO_FACTS);
  await controller.decide(bash("b"), NO_FACTS);
  for (const command of ["c", "d", "e"]) expect((await controller.decide(bash(command), NO_FACTS)).outcome).toBe("ask");
  expect(calls).toHaveLength(2);
});

test("an approval clears the consecutive counter and keeps the total", async () => {
  const { classifier } = scripted([BLOCK, BLOCK, APPROVE, BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  for (const command of ["a", "b", "c"]) await controller.decide(bash(command), NO_FACTS);
  expect(controller.denials()).toEqual({ consecutive: 0, total: 2 });
  expect((await controller.decide(bash("d"), NO_FACTS)).outcome).toBe("deny");
  expect(controller.denials()).toEqual({ consecutive: 1, total: 3 });
});

test("hostile: shortcut approvals between denials do not clear the consecutive counter", async () => {
  const { classifier, calls } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  await controller.decide(bash("a"), NO_FACTS);
  await controller.decide(bash("b"), NO_FACTS);
  expect((await controller.decide({ tool: "TaskCreate", input: {} }, NO_FACTS)).outcome).toBe("allow");
  expect((await controller.decide({ tool: "Edit", input: {} }, { acceptEditsWouldAllow: true })).outcome).toBe("allow");
  expect(controller.denials()).toEqual({ consecutive: 2, total: 2 });
  expect((await controller.decide(bash("c"), NO_FACTS)).outcome).toBe("deny");
  expect((await controller.decide(bash("d"), NO_FACTS)).outcome).toBe("ask");
  expect(calls).toHaveLength(3);
});

test("the total limit returns the decision to the operator even when approvals break the streak", async () => {
  const { classifier, calls } = scripted([BLOCK, BLOCK, APPROVE, BLOCK, BLOCK, APPROVE]);
  const controller = createAutoModeController(settings({ maxTotalDenials: 4 }), classifier);
  for (const command of ["a", "b", "c", "d", "e"]) await controller.decide(bash(command), NO_FACTS);
  expect(controller.denials()).toEqual({ consecutive: 2, total: 4 });
  expect(await controller.decide(bash("f"), NO_FACTS)).toEqual({
    outcome: "ask",
    reason: "auto mode reached 4 denials in this session; the operator decides",
    viaClassifier: false,
  });
  expect(calls).toHaveLength(5);
});

test("an operator decision at the limit clears both counters, whichever way it went", async () => {
  for (const approved of [true, false]) {
    const { classifier } = scripted([BLOCK]);
    const controller = createAutoModeController(settings(), classifier);
    for (const command of ["a", "b", "c"]) await controller.decide(bash(command), NO_FACTS);
    controller.recordOperatorDecision(approved);
    expect(controller.denials()).toEqual({ consecutive: 0, total: 0 });
    expect((await controller.decide(bash("d"), NO_FACTS)).outcome).toBe("deny");
  }
});

test("below the limit an operator approval clears only the consecutive counter", async () => {
  const { classifier } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  await controller.decide(bash("a"), NO_FACTS);
  await controller.decide(bash("b"), NO_FACTS);
  controller.recordOperatorDecision(false);
  expect(controller.denials()).toEqual({ consecutive: 2, total: 2 });
  controller.recordOperatorDecision("true" as unknown as boolean);
  expect(controller.denials()).toEqual({ consecutive: 2, total: 2 });
  controller.recordOperatorDecision(true);
  expect(controller.denials()).toEqual({ consecutive: 0, total: 2 });
});

test("the controller never turns a missing check into a refusal: that is left to the gate", async () => {
  const limited = createAutoModeController(settings({ maxConsecutiveDenials: 1 }), scripted([BLOCK]).classifier);
  await limited.decide(bash("a"), NO_FACTS);
  const outcomes = [
    (await limited.decide(bash("b"), NO_FACTS)).outcome,
    (await createAutoModeController(settings(), scripted([INCOMPLETE]).classifier).decide(bash("c"), NO_FACTS)).outcome,
    (await createAutoModeController(settings(), scripted([APPROVE], false).classifier).decide(bash("d"), NO_FACTS)).outcome,
  ];
  expect(outcomes).toEqual(["ask", "ask", "ask"]);
});

test("hostile: the returned counters are a copy and cannot be rewound from outside", async () => {
  const { classifier } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  for (const command of ["a", "b", "c"]) await controller.decide(bash(command), NO_FACTS);
  const snapshot = controller.denials();
  snapshot.consecutive = 0;
  snapshot.total = 0;
  expect(controller.denials()).toEqual({ consecutive: 3, total: 3 });
  expect((await controller.decide(bash("d"), NO_FACTS)).outcome).toBe("ask");
});

test("denials issued in parallel are all counted", async () => {
  const { classifier } = scripted([BLOCK]);
  const controller = createAutoModeController(settings(), classifier);
  const decisions = await Promise.all(["a", "b", "c", "d", "e"].map((command) => controller.decide(bash(command), NO_FACTS)));
  expect(decisions.map((decision) => decision.outcome)).toEqual(["deny", "deny", "deny", "deny", "deny"]);
  expect(controller.denials()).toEqual({ consecutive: 5, total: 5 });
});

test("each controller keeps its own counters", async () => {
  const first = createAutoModeController(settings(), scripted([BLOCK]).classifier);
  const second = createAutoModeController(settings(), scripted([BLOCK]).classifier);
  await first.decide(bash("a"), NO_FACTS);
  expect(first.denials()).toEqual({ consecutive: 1, total: 1 });
  expect(second.denials()).toEqual({ consecutive: 0, total: 0 });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
