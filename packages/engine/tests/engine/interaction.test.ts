// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/interaction.test.ts
// Responsibility:   Porty interakcji sesji: pytania AskUserQuestion w terminalu i u klienta usługi, tryb planu w stanie uprawnień sesji oraz rejestracja narzędzi interakcji w sesji wyłącznie z portem hosta.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import { clientAsk, planController, terminalAsk } from "@danaco-code-cli/engine/engine/interaction.ts";
import { createPermissionRuntime } from "@danaco-code-cli/engine/permissions/context.ts";
import { runBuiltinTool, createToolContext } from "@danaco-code-cli/engine/tools/registry.ts";
import type { AskQuestion } from "@danaco-code-cli/engine/tools/interaction/index.ts";
import type { EngineHooks } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";
import { openSandbox } from "../session/cli-runner.ts";
import type { SessionSandbox } from "../session/cli-runner.ts";

const QUESTIONS: AskQuestion[] = [
  { question: "Which variant?", header: "Variant", multiSelect: false, options: [{ label: "A" }, { label: "B", description: "second" }] },
  { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "lint" }, { label: "tests" }, { label: "types" }] },
];

let sandbox: SessionSandbox;

beforeEach(() => {
  sandbox = openSandbox();
});

afterEach(() => {
  sandbox.close();
});

function quietHooks(): EngineHooks {
  const hooks = {
    delivered: async () => [],
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (text: string) => ({ blocked: false, content: text }),
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

test("the terminal asks every question in turn and maps option numbers to labels, keeping a typed answer as it is", async () => {
  const asked: string[] = [];
  const replies = ["2", "1, 3"];
  const reply = await terminalAsk(async (question) => {
    asked.push(question);
    return replies.shift() ?? "";
  })(QUESTIONS, {} as never);
  expect(reply.answers).toEqual([
    { header: "Variant", selected: ["B"] },
    { header: "Checks", selected: ["lint", "types"] },
  ]);
  expect(asked[0]).toContain("Variant: Which variant?\n  1. A\n  2. B — second\nNumber, or your own answer:");
  const typed = await terminalAsk(async () => "none of them")([QUESTIONS[0]!], {} as never);
  expect(typed.answers).toEqual([{ header: "Variant", selected: ["none of them"] }]);
});

test("the service client answers by question text and a refusal gives no answers", async () => {
  const answered = await clientAsk(async () => ({ "Which variant?": "A", "Which checks?": "lint, tests" }))(QUESTIONS, {} as never);
  expect(answered.answers).toEqual([
    { header: "Variant", selected: ["A"] },
    { header: "Checks", selected: ["lint", "tests"] },
  ]);
  expect(await clientAsk(async () => undefined)(QUESTIONS, {} as never)).toEqual({ answers: [], response: "The user declined to answer the questions." });
});

test("plan mode enters through the permission state and leaves only with the operator approval", async () => {
  const runtime = createPermissionRuntime({}, { cwd: sandbox.cwd, home: sandbox.home });
  const recorded: string[] = [];
  let approve = false;
  const prompts: string[] = [];
  const plan = planController(runtime, async (text) => {
    prompts.push(text);
    return approve;
  }, (mode) => void recorded.push(mode));
  expect(await plan.enterPlanMode({} as never)).toMatchObject({ ok: true, mode: "plan" });
  expect(runtime.mode()).toBe("plan");
  expect(await plan.exitPlanMode([{ tool: "Bash", prompt: "run the tests" }], {} as never)).toMatchObject({ ok: false });
  expect(runtime.mode()).toBe("plan");
  expect(prompts[0]).toContain("  - run the tests");
  approve = true;
  expect(await plan.exitPlanMode([], {} as never)).toMatchObject({ ok: true, mode: "default" });
  expect(runtime.mode()).toBe("default");
  expect(recorded).toEqual(["plan", "default"]);
});

test("a session offers AskUserQuestion, EnterPlanMode and ExitPlanMode only with host ports, and ExitPlanMode runs through the session registry", async () => {
  const bare = await createEngine({ env: sandbox.env, cwd: sandbox.cwd, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
  for (const name of ["AskUserQuestion", "EnterPlanMode", "ExitPlanMode"]) expect(bare.toolNames).not.toContain(name);
  expect(bare.toolNames).toContain("ToolSearch");
  await bare.close("test finished");

  const runtime = createPermissionRuntime({}, { cwd: sandbox.cwd, home: sandbox.home });
  const plan = planController(runtime, async () => true, () => {});
  const engine = await createEngine({
    env: sandbox.env,
    cwd: sandbox.cwd,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
    ask: async () => ({ answers: [{ header: "Variant", selected: ["A"] }] }),
    plan,
  });
  try {
    for (const name of ["AskUserQuestion", "EnterPlanMode", "ExitPlanMode"]) expect(engine.toolNames).toContain(name);
    const context = createToolContext({ env: sandbox.env, cwd: sandbox.cwd, signal: new AbortController().signal, session: engine.session, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
    expect((await runBuiltinTool(engine.tools, "EnterPlanMode", {}, context)).ok).toBe(true);
    expect(runtime.mode()).toBe("plan");
    const left = await runBuiltinTool(engine.tools, "ExitPlanMode", {}, context);
    expect(left.ok && left.value.text).toContain("permission mode is default");
    const answered = await runBuiltinTool(engine.tools, "AskUserQuestion", { questions: [QUESTIONS[0]] }, context);
    expect(answered.ok && answered.value.text).toBe("Variant: A");
  } finally {
    await engine.close("test finished");
  }
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
