// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/workflow/tree.test.ts
// Responsibility:   Testy drzewa workflow: poprawna walidacja oraz wykrycie braku korzenia i brakującego dziecka.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { WorkflowTree } from "@danaco-code-cli/engine/workflow/tree.ts";
import { makeAgent, makePipeline, makeStage } from "@danaco-code-cli/engine/workflow/nodes.ts";

test("validate returns a workflow when a root is set and every child exists", () => {
  const tree = new WorkflowTree();
  const agent = makeAgent("leaf", "executor", "s1", 2, "p");
  const stage = makeStage("stage one", 1, [agent.id]);
  const pipeline = makePipeline("pipeline", [stage.id]);
  tree.add(agent);
  tree.add(stage);
  tree.add(pipeline);
  tree.setRoot(pipeline.id);
  const result = tree.validate();
  expect(result.ok).toBe(true);
  if (result.ok) expect(result.value.root).toBe(pipeline.id);
});

test("validate fails when a node references a child that does not exist", () => {
  const tree = new WorkflowTree();
  const pipeline = makePipeline("pipeline", ["node-missing00000000"]);
  tree.add(pipeline);
  tree.setRoot(pipeline.id);
  const result = tree.validate();
  expect(result.ok).toBe(false);
});

test("validate fails when no root node has been set", () => {
  const tree = new WorkflowTree();
  const agent = makeAgent("leaf", "executor", "s1", 1, "p");
  tree.add(agent);
  const result = tree.validate();
  expect(result.ok).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
