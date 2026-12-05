// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/tail-audit.test.ts
// Responsibility:   Testy audytu ogona: powody tokenów wysyłanych po ostatnim znaczniku.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { auditTail } from "@danaco-code-cli/engine/cache/tail-audit.ts";
import type { TranscriptEntry } from "@danaco-code-cli/engine/cache/placement.ts";

const estimate = (text: string): number => text.length;
const terms = { proxyDemoted: false, experimentalBetasDisabled: false, simulateProxyUsage: false, skipMessageCacheMarkers: false };
const user = (text: string, ephemeral = false): TranscriptEntry => ({ type: "user", message: { content: text }, ...(ephemeral ? { ephemeral } : {}) });
const assistant = (text: string): TranscriptEntry => ({ type: "assistant", message: { id: "m", content: [{ type: "text", text }] } });
const base = { cachingOn: true, skipCacheWrite: false, canMarkApiSystem: true, terms, whitespaceUnstampable: true, oversizedTokens: 256, estimate };

test("tail-audit: with caching off the whole transcript counts as the tail and the reason names the switch", () => {
  const result = auditTail({ ...base, entries: [user("abc")], firstTailIndex: 0, cachingOn: false });
  expect(result.reason).toBe("caching_off");
  expect(result.messagesAfterMarker).toBe(1);
  expect(auditTail({ ...base, entries: [user("abc")], firstTailIndex: 0, cachingOn: false, terms: { ...terms, skipMessageCacheMarkers: true } }).reason).toBe("no_message_markers");
});

test("tail-audit: an unmarked trailing user message is unexcused resent tail", () => {
  const result = auditTail({ ...base, entries: [user("aaaa"), assistant("bb"), user("cccc")], firstTailIndex: 2 });
  expect(result.reason).toBe("unexcused");
  expect(result.resentTailTokensEst).toBe(4);
  expect(result.unexcusedTailTokensEst).toBe(4);
});

test("tail-audit: ephemeral user messages are sent once and rank as request scoped", () => {
  const result = auditTail({ ...base, entries: [user("aaaa"), user("eeee", true)], firstTailIndex: 1 });
  expect(result.reason).toBe("request_scoped_user");
  expect(result.sentOnceTailTokensEst).toBe(4);
  expect(result.unexcusedTailTokensEst).toBe(0);
});

test("tail-audit: skipping the cache write forces the fork tail reason for every counted token", () => {
  const result = auditTail({ ...base, entries: [user("aaaa"), user("bbbb")], firstTailIndex: 1, skipCacheWrite: true });
  expect(result.reason).toBe("fork_tail_skip_cache_write");
});

test("tail-audit: an oversized ephemeral suffix outranks plain sent once text", () => {
  const big = "x".repeat(300);
  const entries: TranscriptEntry[] = [{ type: "api_system", message: { content: "sys" }, ephemeralSuffix: big }, user("aaaa")];
  const result = auditTail({ ...base, entries, firstTailIndex: 1 });
  expect(result.sentOnceTailTokensEst).toBe(300);
  expect(result.reason).toBe("unexcused");
  const onlySuffix = auditTail({ ...base, entries: [{ type: "api_system", message: { content: "sys" }, ephemeralSuffix: big }, user("eeee", true)], firstTailIndex: 1 });
  expect(onlySuffix.reason).toBe("sent_once_oversized");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
