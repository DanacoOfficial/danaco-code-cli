// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/placement.test.ts
// Responsibility:   Testy rozmieszczania znaczników w transkrypcie: wybór indeksów, treść użytkownika i asystenta, delta narzędzi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { EMPTY_TEXT_PLACEHOLDER, applyAssistantMarker, applyUserMarker, isStampableBlock, selectMarkerIndices, trimTrailingEmptyText } from "@danaco-code-cli/engine/cache/placement.ts";
import type { PlacementInput, TranscriptEntry } from "@danaco-code-cli/engine/cache/placement.ts";

const user = (text: string, extra: Partial<TranscriptEntry> = {}): TranscriptEntry => ({ type: "user", message: { content: text }, ...extra });
const assistant = (id: string, blocks: TranscriptEntry["message"]["content"], extra: Partial<TranscriptEntry> = {}): TranscriptEntry => ({ type: "assistant", message: { id, content: blocks }, ...extra });
const apiSystem = (text: string, extra: Partial<TranscriptEntry> = {}): TranscriptEntry => ({ type: "api_system", message: { content: text }, ...extra });

const defaults: Omit<PlacementInput, "entries"> = {
  cachingEnabled: true,
  skipCacheWrite: false,
  canMarkApiSystem: true,
  forkCachePin: false,
  whitespaceUnstampable: true,
  requestLevelMarker: false,
  forkPinStepBack: false,
};

test("placement: the last stampable message receives the marker and an unstampable assistant tail is skipped", () => {
  const entries = [user("a", { uuid: "u1" }), assistant("m1", [{ type: "text", text: "ok" }]), assistant("m2", [{ type: "thinking", thinking: "t", signature: "s" }])];
  const result = selectMarkerIndices({ ...defaults, entries });
  expect(result.lastMarkerIndex).toBe(1);
  expect([...result.markerIndices]).toEqual([1]);
});

test("placement: skipping the cache write moves the last marker one stampable message back", () => {
  const entries = [user("a"), assistant("m1", [{ type: "text", text: "ok" }]), user("b")];
  expect(selectMarkerIndices({ ...defaults, entries, skipCacheWrite: true }).lastMarkerIndex).toBe(1);
});

test("placement: a non-empty api_system tail is marked instead of the last message when allowed", () => {
  const entries = [user("a"), assistant("m1", [{ type: "text", text: "ok" }]), apiSystem("reminder")];
  expect(selectMarkerIndices({ ...defaults, entries }).lastMarkerIndex).toBe(2);
  expect(selectMarkerIndices({ ...defaults, entries, canMarkApiSystem: false }).lastMarkerIndex).toBe(1);
  const withEphemeral = [user("a"), assistant("m1", [{ type: "text", text: "ok" }]), user("e", { ephemeral: true }), apiSystem("reminder")];
  expect(selectMarkerIndices({ ...defaults, entries: withEphemeral }).lastMarkerIndex).toBe(1);
});

test("placement: a second marker lands before the diverging assistant reply when that is earlier than the last marker", () => {
  const entries = [user("a"), assistant("m1", [{ type: "text", text: "x" }]), user("b"), assistant("m2", [{ type: "text", text: "y" }]), user("c")];
  const result = selectMarkerIndices({ ...defaults, entries, divergesAtMessageId: "m2" });
  expect([...result.markerIndices].sort()).toEqual([2, 4]);
  expect(selectMarkerIndices({ ...defaults, entries, divergesAtMessageId: "m2", requestLevelMarker: true }).markerIndices.size).toBe(1);
});

test("placement: the parent reply marker is reported as parentPromptEndMarked", () => {
  const entries = [user("a"), assistant("m1", [{ type: "text", text: "x" }]), user("b"), assistant("m2", [{ type: "text", text: "y" }]), user("c")];
  const result = selectMarkerIndices({ ...defaults, entries, parentReplyId: "m2" });
  expect(result.parentPromptEndMarked).toBe(true);
});

test("placement: fork cache pin marks the fork point or the second to last stampable message", () => {
  const entries = [user("a", { uuid: "u1" }), assistant("m1", [{ type: "text", text: "x" }], { uuid: "u2" }), user("b", { uuid: "u3" }), assistant("m2", [{ type: "text", text: "y" }], { uuid: "u4" })];
  const pinned = selectMarkerIndices({ ...defaults, entries, forkCachePin: true, forkPointUuid: "u2" });
  expect(pinned.forkPointPinned).toBe(true);
  expect(pinned.markerIndices.has(1)).toBe(true);
  const noUuid = selectMarkerIndices({ ...defaults, entries, forkCachePin: true });
  expect(noUuid.markerIndices.has(2)).toBe(true);
  expect(selectMarkerIndices({ ...defaults, entries, forkCachePin: true, skipCacheWrite: true }).forkPointPinned).toBe(false);
});

test("placement: user content drops trailing empty text blocks and marks the last remaining block", () => {
  const marked = applyUserMarker([{ type: "text", text: "keep" }, { type: "text", text: "   " }], { type: "ephemeral", ttl: "5m" });
  expect(marked.length).toBe(1);
  expect("cache_control" in marked[0]!).toBe(true);
  expect(trimTrailingEmptyText([{ type: "text", text: " " }])).toEqual([{ type: "text", text: EMPTY_TEXT_PLACEHOLDER }]);
});

test("placement: assistant content is marked only when its last block is stampable", () => {
  const control = { type: "ephemeral" as const };
  expect("cache_control" in applyAssistantMarker([{ type: "text", text: "a" }], control, true)[0]!).toBe(true);
  expect("cache_control" in applyAssistantMarker([{ type: "text", text: " " }], control, true)[0]!).toBe(false);
  expect("cache_control" in applyAssistantMarker([{ type: "text", text: " " }], control, false)[0]!).toBe(true);
  expect(isStampableBlock({ type: "redacted_thinking", data: "d" }, true)).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
