// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/request-journal.test.ts
// Responsibility:   Testy dziennika żądań wątku głównego: prompty, TTL pamięci podręcznej, odnowienia, wznowienie i kompaktacja.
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
import { cacheWarmUntil, isAskLive, renewedAt, requestJournalStore } from "@danaco-code-cli/engine/core/request-journal.ts";
import type { RequestJournalState, RequestJournalView } from "@danaco-code-cli/engine/core/request-journal.ts";

const ID = "request-journal";

function kernel(startAt = 100000): { k: SessionKernel; clock: VirtualClock } {
  const clock = new VirtualClock("virtual", systemClock, startAt);
  const k = new SessionKernel("session-rj", new EventBus(new AppendOnlyJournal(), clock, "block", 100), resolveCoreConfig({}));
  k.register(requestJournalStore);
  return { k, clock };
}

function state(k: SessionKernel): RequestJournalState {
  return k.state<RequestJournalState>(ID);
}

test("prompt bookkeeping tracks prompt id, index, last person prompt and cancelled message", () => {
  const { k } = kernel();
  k.dispatch(ID, { type: "request.startPrompt", payload: { promptId: "p-1" }, actor: "system" });
  k.dispatch(ID, { type: "request.incrementPromptIndex", payload: null, actor: "system" });
  k.dispatch(ID, { type: "request.incrementPromptIndex", payload: null, actor: "system" });
  k.dispatch(ID, { type: "request.setPersonPrompt", payload: { text: "hello" }, actor: "operator" });
  k.dispatch(ID, { type: "request.setCancelled", payload: { messageId: "msg-9" }, actor: "system" });
  expect(state(k).promptId).toBe("p-1");
  expect(state(k).promptIndex).toBe(2);
  expect(state(k).lastPersonPrompt).toBe("hello");
  expect(state(k).lastCancelledMessageId).toBe("msg-9");
  expect(k.dispatch(ID, { type: "request.setPromptIndex", payload: { index: -1 }, actor: "system" }).ok).toBe(false);
  k.dispatch(ID, { type: "request.setPromptIndex", payload: { index: 0 }, actor: "system" });
  expect(state(k).promptIndex).toBe(0);
});

test("clearing the main request id increments the chain release counter while replacing it does not", () => {
  const { k } = kernel();
  k.dispatch(ID, { type: "request.replaceMain", payload: { requestId: "req-1", responseId: "resp-1" }, actor: "system" });
  expect(state(k).lastMainRequestId).toBe("req-1");
  expect(state(k).lastMainResponseId).toBe("resp-1");
  expect(state(k).mainChainReleaseCount).toBe(0);
  k.dispatch(ID, { type: "request.replaceMain", payload: { requestId: undefined }, actor: "system" });
  expect(state(k).mainChainReleaseCount).toBe(1);
  k.dispatch(ID, { type: "request.reset", payload: null, actor: "system" });
  expect(state(k).mainChainReleaseCount).toBe(2);
  expect(state(k).lastMainRequestId).toBeUndefined();
});

test("a sent main request records ttl, request time and a live ask bound to the same model and ttl", () => {
  const { k, clock } = kernel();
  k.dispatch(ID, { type: "request.recordMainSent", payload: { ttlMs: 300000, model: "m" }, actor: "system" });
  const s1 = state(k);
  expect(s1.lastMainThreadRequestAt).toBe(100000);
  expect(s1.lastLiveMainThreadRequestAt).toBe(100000);
  expect(s1.mainThreadRequestedInProcess).toBe(true);
  expect(isAskLive(s1, 300000, "m", clock.now() + 299999)).toBe(true);
  expect(isAskLive(s1, 300000, "m", clock.now() + 300000)).toBe(false);
  expect(isAskLive(s1, 3600000, "m", clock.now())).toBe(false);
  expect(isAskLive(s1, 300000, "other", clock.now())).toBe(false);
  clock.advance(1000);
  k.dispatch(ID, { type: "request.recordMainSent", payload: { ttlMs: 300000, model: "m", keepAskedAt: true }, actor: "system" });
  expect(state(k).lastAsk?.askedAt).toBe(100000);
  expect(state(k).lastAsk?.requestAt).toBe(101000);
  expect(k.dispatch(ID, { type: "request.recordMainSent", payload: { ttlMs: 0, model: "m" }, actor: "system" }).ok).toBe(false);
});

test("cache renewal keeps the latest renewal time for the current request and is discarded after a new request", () => {
  const { k } = kernel();
  expect(k.dispatch(ID, { type: "request.recordCacheRenewal", payload: { at: 5 }, actor: "system" }).ok).toBe(false);
  k.dispatch(ID, { type: "request.recordMainSent", payload: { ttlMs: 300000, model: "m" }, actor: "system" });
  k.dispatch(ID, { type: "request.recordCacheRenewal", payload: { at: 150000 }, actor: "system" });
  k.dispatch(ID, { type: "request.recordCacheRenewal", payload: { at: 120000 }, actor: "system" });
  expect(renewedAt(state(k))).toBe(150000);
  expect(cacheWarmUntil(state(k))).toBe(450000);
  k.dispatch(ID, { type: "request.adjustTtl", payload: { ttlMs: 3600000 }, actor: "system" });
  expect(cacheWarmUntil(state(k))).toBe(3750000);
  k.dispatch(ID, { type: "request.clearMain", payload: {}, actor: "system" });
  expect(renewedAt(state(k))).toBeNull();
  expect(cacheWarmUntil(state(k))).toBeNull();
});

test("a resume seed is applied immediately for the current session and staged for a different one", () => {
  const { k } = kernel();
  const seed = { sessionId: "session-rj", ttlMs: 3600000, requestAt: 90000, contextTokens: 4321, ask: { ttlMs: 3600000, model: "m" } };
  k.dispatch(ID, { type: "request.seedResume", payload: { seed, currentSessionId: "session-rj" }, actor: "system" });
  const applied = state(k);
  expect(applied.stagedResumeSeed).toBeNull();
  expect(applied.lastMainThreadCacheTtlMs).toBe(3600000);
  expect(applied.lastMainThreadRequestAt).toBe(90000);
  expect(applied.lastMainThreadContextTokens).toBe(4321);
  expect(applied.lastAsk?.askedAt).toBe(90000);
  const other = { ...seed, sessionId: "session-other", requestAt: 95000 };
  k.dispatch(ID, { type: "request.seedResume", payload: { seed: other, currentSessionId: "session-rj" }, actor: "system" });
  expect(state(k).stagedResumeSeed?.sessionId).toBe("session-other");
  k.dispatch(ID, { type: "request.clearMain", payload: { sessionId: "session-other" }, actor: "system" });
  expect(state(k).stagedResumeSeed).toBeNull();
  expect(state(k).lastMainThreadRequestAt).toBe(95000);
  k.dispatch(ID, { type: "request.clearMain", payload: { sessionId: "nobody" }, actor: "system" });
  expect(state(k).lastMainThreadRequestAt).toBeNull();
});

test("a future-dated seed does not produce a live ask", () => {
  const { k } = kernel(1000);
  const seed = { sessionId: "session-rj", ttlMs: 300000, requestAt: 999999, contextTokens: null, ask: { ttlMs: 300000, model: "m" } };
  k.dispatch(ID, { type: "request.seedResume", payload: { seed, currentSessionId: "session-rj" }, actor: "system" });
  expect(state(k).lastAsk).toBeNull();
});

test("post-compaction marking records context tokens and drops the cached prefix unless asked to keep it", () => {
  const { k } = kernel();
  k.dispatch(ID, { type: "request.recordMainSent", payload: { ttlMs: 300000, model: "m" }, actor: "system" });
  k.dispatch(ID, { type: "request.markPostCompaction", payload: { contextTokens: 777, keepsCachedPrefix: true }, actor: "system" });
  expect(state(k).pendingPostCompaction).toBe(true);
  expect(state(k).lastMainThreadContextTokens).toBe(777);
  expect(state(k).lastMainThreadRequestAt).toBe(100000);
  k.dispatch(ID, { type: "request.markPostCompaction", payload: { contextTokens: 100 }, actor: "system" });
  expect(state(k).lastMainThreadRequestAt).toBeNull();
  expect(state(k).lastMainThreadCacheTtlMs).toBeNull();
  k.dispatch(ID, { type: "request.consumePostCompaction", payload: null, actor: "system" });
  expect(state(k).pendingPostCompaction).toBe(false);
  expect(k.dispatch(ID, { type: "request.setContextTokens", payload: { contextTokens: -5 }, actor: "system" }).ok).toBe(false);
});

test("the view exposes the warm-until time and api completion is recorded", () => {
  const { k } = kernel();
  k.dispatch(ID, { type: "request.recordMainSent", payload: { ttlMs: 300000, model: "m" }, actor: "system" });
  k.dispatch(ID, { type: "request.recordApiCompletion", payload: { at: 123456 }, actor: "system" });
  k.dispatch(ID, { type: "request.markTurnStarted", payload: null, actor: "system" });
  const view = k.view<RequestJournalView>(ID);
  expect(view.cacheWarmUntil).toBe(400000);
  expect(view.cacheTtlMs).toBe(300000);
  expect(view.inProcess).toBe(true);
  expect(state(k).lastApiCompletionAt).toBe(123456);
  expect(requestJournalStore.restore(requestJournalStore.snapshot(state(k)))).toEqual(state(k));
  expect(requestJournalStore.invariants(state(k)).ok).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
