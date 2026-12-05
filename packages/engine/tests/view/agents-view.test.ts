// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/view/agents-view.test.ts
// Responsibility:   Moduł agents-view.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  AGENT_VIEW_RELAUNCH_ENV_KEY,
  DEFAULT_RELAUNCH_TOOL,
  agentsViewModel,
  consumeRelaunchMarker,
  toAgentsViewRows,
} from "@danaco-code-cli/engine/view/agents-view.ts";
import type { AgentViewSource } from "@danaco-code-cli/engine/view/agents-view.ts";
import type { CardsNode } from "@danaco-code-cli/engine/view/view-model.ts";

function source(overrides: Partial<AgentViewSource>): AgentViewSource {
  return { number: 1, name: "first", state: "finished", costUsd: 0.5, running: false, final: true, ...overrides };
}

test("rows mark a finished agent as relaunchable and a running one as not", () => {
  const rows = toAgentsViewRows([source({ number: 1 }), source({ number: 2, state: "working", running: true, final: false })]);
  expect(rows[0]?.relaunchable).toBe(true);
  expect(rows[1]?.relaunchable).toBe(false);
  expect(rows[0]).toMatchObject({ number: 1, name: "first", state: "finished", costUsd: 0.5 });
});

test("a stopped agent whose process still lingers is not relaunchable", () => {
  const rows = toAgentsViewRows([source({ state: "stopped", final: true, running: true })]);
  expect(rows[0]?.relaunchable).toBe(false);
});

test("the relaunch marker is read back and malformed values give nothing", () => {
  expect(consumeRelaunchMarker({ [AGENT_VIEW_RELAUNCH_ENV_KEY]: "7" })).toBe(7);
  expect(consumeRelaunchMarker({})).toBeUndefined();
  expect(consumeRelaunchMarker({ [AGENT_VIEW_RELAUNCH_ENV_KEY]: "abc" })).toBeUndefined();
  expect(consumeRelaunchMarker({ [AGENT_VIEW_RELAUNCH_ENV_KEY]: "0" })).toBeUndefined();
});

test("the view model carries a relaunch action only for relaunchable agents", () => {
  const model = agentsViewModel([source({ number: 1 }), source({ number: 2, state: "working", running: true, final: false })]);
  expect(model.version).toBe(1);
  const node = model.root as CardsNode;
  expect(node.kind).toBe("cards");
  const [finished, working] = node.props.cards;
  expect(finished?.actions?.[0]).toMatchObject({ label: "relaunch", tool: DEFAULT_RELAUNCH_TOOL, args: { verb: "respawn", targets: [1] } });
  expect(working?.actions).toBeUndefined();
  expect(finished?.fields?.some((field) => field.key === "cost")).toBe(true);
});

test("the simple view drops the cost field and honours a custom relaunch tool", () => {
  const model = agentsViewModel([source({ number: 3 })], { simple: true, relaunchTool: "AgentStart" });
  const node = model.root as CardsNode;
  const [card] = node.props.cards;
  expect(card?.fields?.some((field) => field.key === "cost")).toBe(false);
  expect(card?.actions?.[0]?.tool).toBe("AgentStart");
});

test("state severity distinguishes error, stopped, running and done agents", () => {
  const model = agentsViewModel([
    source({ number: 1, state: "error" }),
    source({ number: 2, state: "stopped" }),
    source({ number: 3, state: "working", running: true, final: false }),
    source({ number: 4, state: "finished" }),
  ]);
  const node = model.root as CardsNode;
  expect(node.props.cards.map((card) => card.severity)).toEqual(["error", "warning", "info", "success"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
