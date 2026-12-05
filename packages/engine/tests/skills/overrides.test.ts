// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/overrides.test.ts
// Responsibility:   Moduł overrides.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  disabledSkillMessage,
  modelInvocationBlockedMessage,
  normalizeMode,
  overrideFor,
  resolveInvocation,
  resolveOverrides,
} from "@danaco-code-cli/engine/skills/overrides.ts";
import { skillTool } from "@danaco-code-cli/engine/skills/tool.ts";
import type { Skill } from "@danaco-code-cli/engine/skills/loader.ts";

function skill(name: string, extra: Partial<Skill> = {}): Skill {
  return { name, description: name, directory: "/d/" + name, body: "body", allowedTools: [], ...extra };
}

test("only known modes survive normalization", () => {
  expect(normalizeMode("off")).toBe("off");
  expect(normalizeMode("name-only")).toBe("name-only");
  expect(normalizeMode("bogus")).toBeUndefined();
});

test("settings and the disabled shortcut merge, with the shortcut forcing off", () => {
  const overrides = resolveOverrides({ a: "name-only", b: "weird", c: "on" }, ["c", ""]);
  expect(overrides.get("a")).toBe("name-only");
  expect(overrides.has("b")).toBe(false);
  expect(overrides.get("c")).toBe("off");
  expect(overrideFor("missing", overrides)).toBe("on");
  expect(overrideFor("x", undefined)).toBe("on");
});

test("each mode resolves invocation together with the author flags", () => {
  expect(resolveInvocation({}, "off")).toEqual({ override: "off", enabled: false, listed: false, modelInvocable: false, userInvocable: false });
  expect(resolveInvocation({}, "on")).toEqual({ override: "on", enabled: true, listed: true, modelInvocable: true, userInvocable: true });
  expect(resolveInvocation({ disableModelInvocation: true }, "on")).toEqual({ override: "on", enabled: true, listed: false, modelInvocable: false, userInvocable: true });
  expect(resolveInvocation({ userInvocable: false }, "on").userInvocable).toBe(false);
  expect(resolveInvocation({}, "name-only")).toEqual({ override: "name-only", enabled: true, listed: true, modelInvocable: false, userInvocable: true });
  expect(resolveInvocation({}, "user-invocable-only")).toEqual({ override: "user-invocable-only", enabled: true, listed: false, modelInvocable: false, userInvocable: true });
});

test("the messages name the skill and its command", () => {
  expect(disabledSkillMessage("coding")).toContain('Skill "coding" is disabled via skillOverrides');
  expect(modelInvocationBlockedMessage("coding")).toContain("/coding");
});

test("the Skill tool blocks a disabled skill and a model-only-blocked skill", async () => {
  const skills = [skill("open"), skill("locked", { disableModelInvocation: true }), skill("hidden")];
  const tool = skillTool(skills, { overrides: resolveOverrides({ hidden: "off" }, []) });
  expect(tool.description).toContain("- open: open");
  expect(tool.description).not.toContain("- locked");
  expect(tool.description).not.toContain("- hidden");

  const blocked = await tool.run({ skill: "locked" }, {} as never);
  expect(blocked.isError).toBe(true);
  expect(blocked.text).toContain("can only be invoked by the user");

  const disabled = await tool.run({ skill: "hidden" }, {} as never);
  expect(disabled.isError).toBe(true);
  expect(disabled.text).toContain("disabled via skillOverrides");

  const unknown = await tool.run({ skill: "nope" }, {} as never);
  expect(unknown.isError).toBe(true);
});

test("the DANACO_SKILL_DIR token is substituted with the skill directory", async () => {
  const skills = [skill("run", { body: "Read ${DANACO_SKILL_DIR}/look.md with $ARGUMENTS." })];
  const tool = skillTool(skills);
  const result = await tool.run({ skill: "run", args: "x" }, {} as never);
  expect(result.text).toBe("Base directory for this skill: /d/run\n\nRead /d/run/look.md with x.");
  expect(result.data).toEqual({ skill: "run", allowedTools: [] });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
