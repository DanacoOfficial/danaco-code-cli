// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/workflow/orchestrator.test.ts
// Responsibility:   Testy orkiestratora: sekwencyjne wykonanie pipeline oraz równoległe wykonanie grupy agentów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { WorkflowTree } from "@danaco-code-cli/engine/workflow/tree.ts";
import { makeAgent, makeGroup, makePipeline } from "@danaco-code-cli/engine/workflow/nodes.ts";
import { Orchestrator } from "@danaco-code-cli/engine/workflow/orchestrator.ts";
import type { ExecutorPort } from "@danaco-code-cli/engine/workflow/orchestrator.ts";

const echo: ExecutorPort = { runAgent: async (node) => node.label };

test("a pipeline runs its agent steps in order and collects their results", async () => {
  const tree = new WorkflowTree();
  const first = makeAgent("first", "executor", "s1", 1, "p1");
  const second = makeAgent("second", "executor", "s1", 1, "p2");
  const pipeline = makePipeline("pipeline", [first.id, second.id]);
  tree.add(first);
  tree.add(second);
  tree.add(pipeline);
  tree.setRoot(pipeline.id);
  const workflow = tree.validate();
  expect(workflow.ok).toBe(true);
  if (!workflow.ok) return;
  const results = await new Orchestrator({ executor: echo }).run(workflow.value);
  expect(results.map((r) => r.value)).toEqual(["first", "second"]);
});

test("a parallel group runs every member agent and collects all results", async () => {
  const tree = new WorkflowTree();
  const a = makeAgent("a", "executor", "s1", 1, "pa");
  const b = makeAgent("b", "executor", "s1", 1, "pb");
  const group = makeGroup("group", [a.id, b.id], "parallel");
  tree.add(a);
  tree.add(b);
  tree.add(group);
  tree.setRoot(group.id);
  const workflow = tree.validate();
  expect(workflow.ok).toBe(true);
  if (!workflow.ok) return;
  const results = await new Orchestrator({ executor: echo }).run(workflow.value);
  expect(results.map((r) => r.value).sort()).toEqual(["a", "b"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
