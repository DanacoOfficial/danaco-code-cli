// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/planner-select.test.ts
// Responsibility:   Testy wyboru planisty znaczników: planista zgodny z pierwowzorem i allocator w budżecie znaczników pierwowzoru.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createMarkerSelector, plannerName } from "@danaco-code-cli/engine/cache/planner-select.ts";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { selectMarkerIndices } from "@danaco-code-cli/engine/cache/placement.ts";
import type { PlacementInput, TranscriptEntry } from "@danaco-code-cli/engine/cache/placement.ts";

const keys = resolveCacheKeys({});

const user = (text: string, uuid?: string): TranscriptEntry => ({ type: "user", message: { content: text }, ...(uuid === undefined ? {} : { uuid }) });
const assistant = (text: string): TranscriptEntry => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
const thinking = (): TranscriptEntry => ({ type: "assistant", message: { content: [{ type: "thinking", thinking: "t", signature: "s" }] } });

const defaults: Omit<PlacementInput, "entries"> = {
  cachingEnabled: true,
  skipCacheWrite: false,
  canMarkApiSystem: false,
  forkCachePin: false,
  whitespaceUnstampable: true,
  requestLevelMarker: false,
  forkPinStepBack: false,
};

/** Długa, stara część rozmowy i krótki ogon ostatnich tur. */
function conversation(): TranscriptEntry[] {
  const old = [user("o".repeat(40000), "u0"), assistant("a".repeat(40000)), user("p".repeat(40000), "u1"), assistant("b".repeat(40000))];
  const recent = [user("q".repeat(200), "u2"), assistant("c".repeat(200)), user("r".repeat(200), "u3"), assistant("d".repeat(200)), user("s".repeat(200), "u4")];
  return [...old, ...recent];
}

/** Selektor allocatora z prognozą odstępów zasiloną dwoma żądaniami co sekundę. */
function warmedAllocator() {
  let clock = 0;
  const selector = createMarkerSelector("allocator", keys, () => (clock += 1000));
  selector.select({ ...defaults, entries: [user("x")] });
  selector.select({ ...defaults, entries: [user("x")] });
  return selector;
}

test("planner-select: DANACO_CODE_CLI_CACHE_PLANNER chooses the allocator, other values keep the prototype planner", () => {
  expect(plannerName({})).toBe("prototype");
  expect(plannerName({ DANACO_CODE_CLI_CACHE_PLANNER: "allocator" })).toBe("allocator");
  expect(plannerName({ DANACO_CODE_CLI_CACHE_PLANNER: "dp" })).toBe("prototype");
});

test("planner-select: the prototype planner is the placement rule of the original", () => {
  const selector = createMarkerSelector("prototype", keys);
  const input = { ...defaults, entries: conversation() };
  expect(selector.name).toBe("prototype");
  expect(selector.select(input)).toEqual(selectMarkerIndices(input));
});

test("planner-select: the allocator keeps the marker budget and may place the marker before an unstable tail", () => {
  const input = { ...defaults, entries: conversation() };
  const prototype = selectMarkerIndices(input);
  const placed = warmedAllocator().select(input);
  expect(placed.markerIndices.size).toBeLessThanOrEqual(prototype.markerIndices.size);
  expect(prototype.lastMarkerIndex).toBe(8);
  expect(placed.lastMarkerIndex).toBe(3);
  expect([...placed.markerIndices]).toEqual([3]);
});

test("planner-select: the allocator never marks an unstampable entry and respects skipCacheWrite", () => {
  const entries = [...conversation(), thinking()];
  const placed = warmedAllocator().select({ ...defaults, entries, skipCacheWrite: true });
  const prototype = selectMarkerIndices({ ...defaults, entries, skipCacheWrite: true });
  for (const index of placed.markerIndices) {
    expect(index).toBeLessThanOrEqual(prototype.lastMarkerIndex);
    expect(entries[index]?.message.content).not.toEqual([{ type: "thinking", thinking: "t", signature: "s" }]);
  }
});

test("planner-select: the fork point pinned by the prototype rule stays among the allocator markers", () => {
  const input = { ...defaults, entries: conversation(), forkCachePin: true, forkPointUuid: "u1" };
  const prototype = selectMarkerIndices(input);
  expect(prototype.forkPointPinned).toBe(true);
  const placed = warmedAllocator().select(input);
  expect(placed.markerIndices.has(2)).toBe(true);
  expect(placed.forkPointPinned).toBe(true);
});

test("planner-select: without request history the allocator expects one read and writes no message marker", () => {
  const placed = createMarkerSelector("allocator", keys, () => 0).select({ ...defaults, entries: conversation() });
  expect(placed.markerIndices.size).toBe(0);
  expect(placed.lastMarkerIndex).toBe(-1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
