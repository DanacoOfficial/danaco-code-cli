// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/presence.test.ts
// Responsibility:   Testy magazynu obecności operatora: interakcje, fokus, przewijanie, stan pętli i zerowanie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { VirtualClock } from "@danaco-code-cli/engine/core/clock.ts";
import { AppendOnlyJournal } from "@danaco-code-cli/engine/core/journal.ts";
import { EventBus } from "@danaco-code-cli/engine/core/event-bus.ts";
import { SessionKernel } from "@danaco-code-cli/engine/core/session-kernel.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";
import { DEFAULT_IDLE_THRESHOLD_MS, DEFAULT_SCROLL_IDLE_MS, isPersonActive, isScrollDraining, presenceStore } from "@danaco-code-cli/engine/core/presence.ts";
import type { PresenceState, PresenceView } from "@danaco-code-cli/engine/core/presence.ts";

const ID = "presence";

function kernel(startAt = 100000): { k: SessionKernel; clock: VirtualClock } {
  const clock = new VirtualClock("virtual", systemClock, startAt);
  const k = new SessionKernel("session-p", new EventBus(new AppendOnlyJournal(), clock, "block", 100), resolveCoreConfig({}));
  k.register(presenceStore);
  return { k, clock };
}

const state = (k: SessionKernel): PresenceState => k.state<PresenceState>(ID);

test("an immediate interaction updates the time at once while a deferred one waits for flush", () => {
  const { k, clock } = kernel();
  k.dispatch(ID, { type: "presence.interaction", payload: { immediate: true }, actor: "operator" });
  expect(state(k).lastInteractionAt).toBe(100000);
  expect(state(k).interactionEpoch).toBe(1);
  clock.advance(500);
  k.dispatch(ID, { type: "presence.interaction", payload: { immediate: false }, actor: "operator" });
  expect(state(k).lastInteractionAt).toBe(100000);
  expect(state(k).dirty).toBe(true);
  clock.advance(500);
  k.dispatch(ID, { type: "presence.flush", payload: null, actor: "system" });
  expect(state(k).lastInteractionAt).toBe(101000);
  expect(state(k).dirty).toBe(false);
  expect(state(k).interactionEpoch).toBe(2);
  k.dispatch(ID, { type: "presence.flush", payload: null, actor: "system" });
  expect(state(k).interactionEpoch).toBe(2);
});

test("submit and person-wrote timestamps are recorded and invalid monotonic values are rejected", () => {
  const { k, clock } = kernel();
  clock.advance(10);
  k.dispatch(ID, { type: "presence.submit", payload: null, actor: "operator" });
  expect(state(k).lastSubmitAt).toBe(100010);
  k.dispatch(ID, { type: "presence.personWrote", payload: { monotonicAt: 42.5 }, actor: "operator" });
  expect(state(k).personWroteAt).toBe(42.5);
  expect(k.dispatch(ID, { type: "presence.personWrote", payload: { monotonicAt: Number.NaN }, actor: "operator" }).ok).toBe(false);
});

test("terminal focus decides activity when known and the idle threshold decides otherwise", () => {
  const { k } = kernel();
  k.dispatch(ID, { type: "presence.interaction", payload: { immediate: true }, actor: "operator" });
  expect(isPersonActive(state(k), 100000 + DEFAULT_IDLE_THRESHOLD_MS - 1)).toBe(true);
  expect(isPersonActive(state(k), 100000 + DEFAULT_IDLE_THRESHOLD_MS)).toBe(false);
  expect(isPersonActive(state(k), 100000 + 5000, 1000)).toBe(false);
  k.dispatch(ID, { type: "presence.focus", payload: { focused: true }, actor: "system" });
  expect(isPersonActive(state(k), 999999999)).toBe(true);
  k.dispatch(ID, { type: "presence.focus", payload: { focused: false }, actor: "system" });
  expect(isPersonActive(state(k), 100001)).toBe(false);
  k.dispatch(ID, { type: "presence.focus", payload: { focused: undefined }, actor: "system" });
  expect(state(k).terminalFocus).toBeUndefined();
});

test("scroll activity drains after the idle window or when explicitly settled", () => {
  const { k, clock } = kernel();
  expect(isScrollDraining(state(k), clock.now())).toBe(false);
  k.dispatch(ID, { type: "presence.scroll", payload: null, actor: "operator" });
  expect(isScrollDraining(state(k), clock.now())).toBe(true);
  expect(isScrollDraining(state(k), clock.now() + DEFAULT_SCROLL_IDLE_MS - 1)).toBe(true);
  expect(isScrollDraining(state(k), clock.now() + DEFAULT_SCROLL_IDLE_MS)).toBe(false);
  expect(isScrollDraining(state(k), clock.now() + 20, 10)).toBe(false);
  k.dispatch(ID, { type: "presence.scrollSettled", payload: null, actor: "system" });
  expect(k.view<PresenceView>(ID).scrollDraining).toBe(false);
});

test("the main loop status is validated and reflected as busy in the view", () => {
  const { k } = kernel();
  expect(k.view<PresenceView>(ID).loopBusy).toBe(false);
  k.dispatch(ID, { type: "presence.loopStatus", payload: { status: "running" }, actor: "system" });
  expect(k.view<PresenceView>(ID).loopStatus).toBe("running");
  expect(k.view<PresenceView>(ID).loopBusy).toBe(true);
  expect(k.dispatch(ID, { type: "presence.loopStatus", payload: { status: "sleeping" as never }, actor: "system" }).ok).toBe(false);
});

test("reset restores the baseline at the reset time while keeping the loop status and epoch", () => {
  const { k, clock } = kernel();
  k.dispatch(ID, { type: "presence.interaction", payload: { immediate: true }, actor: "operator" });
  k.dispatch(ID, { type: "presence.loopStatus", payload: { status: "busy" }, actor: "system" });
  k.dispatch(ID, { type: "presence.focus", payload: { focused: true }, actor: "system" });
  clock.advance(7000);
  k.dispatch(ID, { type: "presence.reset", payload: null, actor: "system" });
  const s = state(k);
  expect(s.lastInteractionAt).toBe(107000);
  expect(s.terminalFocus).toBeUndefined();
  expect(s.loopStatus).toBe("busy");
  expect(s.interactionEpoch).toBe(1);
  expect(presenceStore.restore(presenceStore.snapshot(s))).toEqual(s);
  expect(presenceStore.invariants(s).ok).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
