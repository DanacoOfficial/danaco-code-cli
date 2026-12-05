// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/plan/plan-tools.test.ts
// Responsibility:   Testy narzędzi EnterPlanMode i ExitPlanMode: zlecenie zmiany trybu, lista allowedPrompts, błąd bez sterownika oraz nieudane przejście.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createEnterPlanModeTool, createExitPlanModeTool, parseAllowedPrompts, ENTER_PLAN_MODE, EXIT_PLAN_MODE } from "@danaco-code-cli/engine/tools/plan/plan-tools.ts";
import type { AllowedPrompt, PlanController } from "@danaco-code-cli/engine/tools/plan/plan-tools.ts";
import { toolContext } from "../toolctx.ts";

function controller(): { ctrl: PlanController; exits: AllowedPrompt[][] } {
  const exits: AllowedPrompt[][] = [];
  const ctrl: PlanController = {
    enterPlanMode: async () => ({ ok: true, mode: "planning", message: "entered plan mode" }),
    exitPlanMode: async (allowedPrompts) => {
      exits.push([...allowedPrompts]);
      return { ok: true, mode: "approved", message: "exited plan mode" };
    },
  };
  return { ctrl, exits };
}

test("EnterPlanMode delegates to the controller and reports the new mode", async () => {
  const { ctrl } = controller();
  const result = await createEnterPlanModeTool({ controller: ctrl }).run({}, toolContext());
  expect((result.data as Record<string, unknown>)["mode"]).toBe("planning");
  expect(result.text).toContain("entered plan mode");
});

test("ExitPlanMode passes the validated allowedPrompts to the controller", async () => {
  const { ctrl, exits } = controller();
  const result = await createExitPlanModeTool({ controller: ctrl }).run(
    { allowedPrompts: [{ tool: "Bash", prompt: "bun run typecheck" }] },
    toolContext(),
  );
  expect(exits[0]).toEqual([{ tool: "Bash", prompt: "bun run typecheck" }]);
  expect((result.data as Record<string, unknown>)["mode"]).toBe("approved");
});

test("parseAllowedPrompts rejects non-Bash tools and empty prompts", () => {
  expect(parseAllowedPrompts({})).toEqual([]);
  expect(() => parseAllowedPrompts({ allowedPrompts: [{ tool: "Edit", prompt: "x" }] })).toThrow(/Bash/);
  expect(() => parseAllowedPrompts({ allowedPrompts: [{ tool: "Bash", prompt: "  " }] })).toThrow(/prompt is required/);
});

test("plan tools fail without a controller and surface a failed transition", async () => {
  await expect(createEnterPlanModeTool().run({}, toolContext())).rejects.toThrow(/not available/);
  const failing: PlanController = {
    enterPlanMode: async () => ({ ok: false, message: "already planning" }),
    exitPlanMode: async () => ({ ok: true, message: "ok" }),
  };
  await expect(createEnterPlanModeTool({ controller: failing }).run({}, toolContext())).rejects.toThrow(/already planning/);
});

test("plan tool names and side effects match the contract", () => {
  expect(createEnterPlanModeTool().name).toBe(ENTER_PLAN_MODE);
  expect(createExitPlanModeTool().name).toBe(EXIT_PLAN_MODE);
  expect(createEnterPlanModeTool().sideEffects).toBe("write");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
