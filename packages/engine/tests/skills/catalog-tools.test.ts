// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/catalog-tools.test.ts
// Responsibility:   Moduł catalog-tools.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  catalogTools,
  enabledSkills,
  listSkillsTool,
  proposeSkillsTool,
  searchSkillsTool,
  suggestSkillsTool,
  summarize,
} from "@danaco-code-cli/engine/skills/catalog-tools.ts";
import { resolveOverrides } from "@danaco-code-cli/engine/skills/overrides.ts";
import type { Skill } from "@danaco-code-cli/engine/skills/loader.ts";

function skill(name: string, extra: Partial<Skill> = {}): Skill {
  return { name, description: name, directory: "/d/" + name, body: "b", allowedTools: [], ...extra };
}

const skills = [
  skill("coding", { description: "write code", whenToUse: "coding tasks", argumentHint: "<path>" }),
  skill("review", { description: "review changes" }),
  skill("hidden", { description: "secret" }),
];
const overrides = resolveOverrides({ hidden: "off" }, []);

function names(result: { data?: unknown }): string[] {
  const data = result.data as { skills?: Array<{ name: string }> };
  return (data.skills ?? []).map((item) => item.name);
}

test("catalogTools exposes the four model tools", () => {
  expect(catalogTools(skills).map((tool) => tool.name)).toEqual(["ListSkills", "SearchSkills", "SuggestSkills", "ProposeSkills"]);
});

test("ListSkills returns enabled skills with their metadata and hides disabled ones", async () => {
  const result = await listSkillsTool(skills, overrides).run({}, {} as never);
  expect(names(result)).toEqual(["coding", "review"]);
  const data = result.data as { skills: Array<{ name: string; whenToUse?: string; modelInvocable: boolean }> };
  expect(data.skills[0]).toMatchObject({ name: "coding", whenToUse: "coding tasks", modelInvocable: true });
});

test("SearchSkills matches name, description and when_to_use, and an empty query finds nothing", async () => {
  const tool = searchSkillsTool(skills, overrides);
  expect(names(await tool.run({ query: "review" }, {} as never))).toEqual(["review"]);
  expect(names(await tool.run({ query: "code" }, {} as never))).toEqual(["coding"]);
  expect(names(await tool.run({ query: "" }, {} as never))).toEqual([]);
  expect(names(await tool.run({ query: "secret" }, {} as never))).toEqual([]);
});

test("SuggestSkills ranks by term overlap and ignores short terms", async () => {
  const tool = suggestSkillsTool(skills, overrides);
  expect(names(await tool.run({ task: "help me write code now" }, {} as never))).toEqual(["coding"]);
  expect(names(await tool.run({ task: "no overlap at all zz" }, {} as never))).toEqual([]);
});

test("SuggestSkills keeps words with diacritics intact when matching terms", async () => {
  const polish = [skill("deploy", { description: "zażółć gęślą jaźń" }), skill("other", { description: "unrelated" })];
  const tool = suggestSkillsTool(polish, undefined);
  expect(names(await tool.run({ task: "Gęślą" }, {} as never))).toEqual(["deploy"]);
});

test("ProposeSkills derives a slug and echoes the context", async () => {
  const tool = proposeSkillsTool();
  const made = await tool.run({ context: "Deploy the app to production" }, {} as never);
  const proposal = (made.data as { proposal: { name: string; description: string } }).proposal;
  expect(proposal.name).toBe("deploy-the-app-to");
  expect(proposal.description).toBe("Deploy the app to production");
  const empty = await tool.run({}, {} as never);
  expect((empty.data as { proposal: { name: string } }).proposal.name).toBe("new-skill");
});

test("summarize and enabledSkills reflect the override state", () => {
  expect(enabledSkills(skills, overrides).map((item) => item.name)).toEqual(["coding", "review"]);
  expect(summarize(skills[1] as Skill, overrides)).toEqual({
    name: "review",
    description: "review changes",
    allowedTools: [],
    userInvocable: true,
    modelInvocable: true,
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
