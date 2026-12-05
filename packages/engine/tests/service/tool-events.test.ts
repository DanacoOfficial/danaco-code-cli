// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/tool-events.test.ts
// Responsibility:   Testy wiersza `tool_delivery` protokołu usługi dla każdego rodzaju zdarzenia doręczenia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { toolDeliveryRow } from "@danaco-code-cli/engine/service/tool-events.ts";
import { toDelivered } from "@danaco-code-cli/engine/tools/bridge/contract.ts";
import type { DeliveryEvent } from "@danaco-code-cli/engine/tools/native/core/index.ts";

const BASE = { id: "work-4", tool: "Edit", command: "apply", at: 42 };

const IDS = { uuid: "u-1", sessionId: "s-1" };

const EVENTS: DeliveryEvent[] = [
  { ...BASE, type: "result", text: "ALARM", state: "error", isError: true, chars: 5, omitted: 0, resultPath: "/s/native/results/work-4.txt", durationMs: 9, data: { status: "blocked" } },
  { ...BASE, type: "timer", text: "t", elapsedMs: 61000, intervalMs: 60000 },
  { ...BASE, type: "status", text: "s", state: "running", elapsedMs: 100, note: "" },
  { ...BASE, type: "notice", text: "n", topic: "match", chars: 1, omitted: 0, noticePath: "" },
  { ...BASE, type: "operator", text: "o", chars: 1, messagePath: "" },
  { ...BASE, type: "definition", text: "d", plugin: "files-write", reason: "first_call", chars: 1, omitted: 0, definitionPath: "/s/d.md", skill: false },
];

test("every delivery event becomes a tool_delivery row with the work, the event kind and its view", () => {
  const rows = EVENTS.map((event) => toolDeliveryRow(toDelivered(event), IDS));
  expect(rows.map((row) => [row.event, row.view_kind])).toEqual([
    ["result", "alarm"],
    ["timer", "timer"],
    ["status", "status"],
    ["notice", "notice"],
    ["operator", "operator"],
    ["definition", "definition"],
  ]);
  for (const row of rows) {
    expect(row).toMatchObject({ type: "system", subtype: "tool_delivery", work_id: "work-4", tool: "Edit", command: "apply", in_context: true, at: 42, uuid: "u-1", session_id: "s-1" });
    expect(row.view.meta?.source).toBe("native");
  }
});

test("a result row carries state, error flag and the result file; a status row carries the state only", () => {
  const result = toolDeliveryRow(toDelivered(EVENTS[0] as DeliveryEvent), IDS);
  expect([result.state, result.is_error, result.result_path]).toEqual(["error", true, "/s/native/results/work-4.txt"]);
  const status = toolDeliveryRow(toDelivered(EVENTS[2] as DeliveryEvent), IDS);
  expect([status.state, status.is_error, status.result_path]).toEqual(["running", undefined, undefined]);
  const timer = toolDeliveryRow(toDelivered(EVENTS[1] as DeliveryEvent), IDS);
  expect(timer.state).toBeUndefined();
});

test("an event of an Operator work is marked as kept out of the agent context", () => {
  expect(toolDeliveryRow(toDelivered(EVENTS[0] as DeliveryEvent), { ...IDS, inContext: false }).in_context).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
