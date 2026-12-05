// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/coordinator.test.ts
// Responsibility:   Moduł coordinator.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  COORDINATOR_ROLE,
  DEFAULT_COORDINATOR_CONFIG,
  buildCoordinatorContext,
  coordinatorMemory,
  resolveCoordinatorModel,
  resolveCoordinatorTools,
  roleResolverFrom,
} from "@danaco-code-cli/engine/agents/coordinator.ts";
import { RoleLibrary } from "@danaco-code-cli/engine/agents/roles.ts";
import type { CoordinatorConfig } from "@danaco-code-cli/engine/agents/shared-types.ts";

const ON: CoordinatorConfig = { enabled: true, extraTools: ["SendMessage", "TeamStatus"], inheritModel: true, nestedMemory: true };

test("the role resolver adapter exposes RoleLibrary entries and names", () => {
  const library = new RoleLibrary();
  library.add({ name: "auditor", description: "Audits results." });
  const resolver = roleResolverFrom(library);
  expect(resolver.get("auditor")?.description).toBe("Audits results.");
  expect(resolver.get("absent")).toBeUndefined();
  expect(resolver.names()).toContain(COORDINATOR_ROLE);
  expect(resolver.names()).toContain("auditor");
});

test("disabled coordinator only dedupes the base tools", () => {
  const plan = resolveCoordinatorTools(["Read", "Read", "Edit"], DEFAULT_COORDINATOR_CONFIG);
  expect(plan.tools).toEqual(["Read", "Edit"]);
  expect(plan.added).toEqual([]);
});

test("enabled coordinator adds its extra tools on top of the base", () => {
  const plan = resolveCoordinatorTools(["Read"], ON);
  expect(plan.tools).toEqual(["Read", "SendMessage", "TeamStatus"]);
  expect(plan.added).toEqual(["SendMessage", "TeamStatus"]);
});

test("the clamp only narrows: a disallowed tool drops from base and extras alike", () => {
  const plan = resolveCoordinatorTools(["Read", "Bash"], ON, { disallowedTools: ["Bash", "TeamStatus"] });
  expect(plan.tools).toEqual(["Read", "SendMessage"]);
  expect(plan.added).toEqual(["SendMessage"]);
});

test("model resolution prefers an explicit model, then inherits the parent", () => {
  expect(resolveCoordinatorModel("opus", "sonnet", ON)).toBe("sonnet");
  expect(resolveCoordinatorModel("opus", "inherit", ON)).toBe("opus");
  expect(resolveCoordinatorModel("opus", undefined, ON)).toBe("opus");
  expect(resolveCoordinatorModel("opus", "inherit", { ...ON, inheritModel: false })).toBe("inherit");
  expect(resolveCoordinatorModel("opus", "sonnet", DEFAULT_COORDINATOR_CONFIG)).toBe("sonnet");
});

test("nested memory applies only when enabled and keeps the base memory when present", () => {
  expect(coordinatorMemory(DEFAULT_COORDINATOR_CONFIG)).toBeUndefined();
  expect(coordinatorMemory({ ...ON, nestedMemory: false })).toBeUndefined();
  expect(coordinatorMemory(ON)).toEqual({ store: COORDINATOR_ROLE, path: "agent-memory/" + COORDINATOR_ROLE });
  expect(coordinatorMemory(ON, { store: "parent", path: "p" })).toEqual({ store: "parent", path: "p" });
});

test("the full context combines tools, model and memory in one call", () => {
  const context = buildCoordinatorContext({ config: ON, baseTools: ["Read"], parentModel: "opus", clamp: { disallowedTools: ["TeamStatus"] } });
  expect(context.enabled).toBe(true);
  expect(context.tools).toEqual(["Read", "SendMessage"]);
  expect(context.addedTools).toEqual(["SendMessage"]);
  expect(context.model).toBe("opus");
  expect(context.memory).toEqual({ store: COORDINATOR_ROLE, path: "agent-memory/" + COORDINATOR_ROLE });
});

test("the default context has no coordinator tools, keeps the requested model and no memory", () => {
  const context = buildCoordinatorContext({ baseTools: ["Read"], parentModel: "opus", requestedModel: "haiku" });
  expect(context.enabled).toBe(false);
  expect(context.addedTools).toEqual([]);
  expect(context.model).toBe("haiku");
  expect(context.memory).toBeUndefined();
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
