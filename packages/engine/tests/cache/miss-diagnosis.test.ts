// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/miss-diagnosis.test.ts
// Responsibility:   Testy diagnozy chybień cache: odcisk żądania, porównanie, zerwanie cache i przyczyny.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { createHasher } from "@danaco-code-cli/engine/cache/prefix.ts";
import { cacheBroke, canonicalJson, compareFingerprints, diagnoseMiss, fingerprint } from "@danaco-code-cli/engine/cache/miss-diagnosis.ts";
import type { FingerprintInput } from "@danaco-code-cli/engine/cache/miss-diagnosis.ts";

const keys = resolveCacheKeys({});
const hasher = createHasher("sha256");
const base: FingerprintInput = {
  system: [{ type: "text", text: "sys" }, { type: "text", text: "x-anthropic-billing-header: 1" }],
  tools: [{ name: "Read", input_schema: { type: "object" } }, { name: "Edit", input_schema: { type: "object" } }],
  messages: [{ role: "user", content: "a" }, { role: "assistant", content: [{ type: "text", text: "b", cache_control: { type: "ephemeral" } }] }],
  model: "o1",
  betas: ["b1"],
  excludeSystemBlock: (text) => text.startsWith("x-anthropic-billing-header:"),
};

test("miss-diagnosis: an identical request yields no changes and cache_control does not affect the fingerprint", () => {
  const a = fingerprint(base, hasher, keys);
  const b = fingerprint({ ...base, messages: [{ role: "user", content: "a" }, { role: "assistant", content: [{ type: "text", text: "b" }] }] }, hasher, keys);
  expect(compareFingerprints(a, b).any).toBe(false);
  expect(a.systemCharCount).toBe(3);
});

test("miss-diagnosis: changed tools, model, betas and history are detected with counts and the first changed index", () => {
  const a = fingerprint(base, hasher, keys);
  const b = fingerprint({ ...base, tools: [{ name: "Read", input_schema: { type: "object" } }, { name: "Write", input_schema: {} }], model: "s1", betas: ["b2"], messages: [{ role: "user", content: "a" }, { role: "assistant", content: "changed" }] }, hasher, keys);
  const changes = compareFingerprints(a, b);
  expect(changes.toolSchemasChanged).toBe(true);
  expect(changes.addedToolCount).toBe(1);
  expect(changes.removedToolCount).toBe(1);
  expect(changes.modelChanged).toBe(true);
  expect(changes.addedBetas).toEqual(["b2"]);
  expect(changes.removedBetas).toEqual(["b1"]);
  expect(changes.messagesHistoryChanged).toBe(true);
  expect(changes.firstChangedMessageIndex).toBe(1);
});

test("miss-diagnosis: thinking mode changes only between two explicit modes and display only within the same mode", () => {
  const off = fingerprint({ ...base, thinking: { type: "disabled" } }, hasher, keys);
  const on = fingerprint({ ...base, thinking: { type: "enabled", display: "full" } }, hasher, keys);
  const onSummary = fingerprint({ ...base, thinking: { type: "enabled", display: "summary" } }, hasher, keys);
  const none = fingerprint(base, hasher, keys);
  expect(compareFingerprints(off, on).thinkingModeChanged).toBe(true);
  expect(compareFingerprints(none, on).thinkingModeChanged).toBe(false);
  expect(compareFingerprints(on, onSummary).thinkingDisplayChanged).toBe(true);
  expect(compareFingerprints(off, on).thinkingDisplayChanged).toBe(false);
});

test("miss-diagnosis: cache break requires a 95 percent drop of at least the minimum token threshold", () => {
  expect(cacheBroke(10000, 100, keys)).toBe(true);
  expect(cacheBroke(10000, 9600, keys)).toBe(false);
  expect(cacheBroke(1000, 10, keys)).toBe(false);
});

test("miss-diagnosis: causes follow the change flags, and with no changes fall back to ttl expiry, server side or unknown", () => {
  const a = fingerprint(base, hasher, keys);
  const b = fingerprint({ ...base, system: [{ type: "text", text: "sys2" }], usingOverage: true }, hasher, keys);
  const changed = diagnoseMiss(compareFingerprints(a, b), { ttl: "5m", lastAssistantAgeMs: 1000 }, keys);
  expect(changed.causes).toEqual(["system_prompt_changed", "overage_changed"]);
  expect(changed.systemCharDelta).toBe(1);
  const none = compareFingerprints(a, a);
  expect(diagnoseMiss(none, { ttl: "5m", lastAssistantAgeMs: 400000 }, keys).causes).toEqual(["ttl_expired_5m"]);
  expect(diagnoseMiss(none, { ttl: "1h", lastAssistantAgeMs: 4000000 }, keys).causes).toEqual(["ttl_expired_1h"]);
  expect(diagnoseMiss(none, { ttl: "1h", lastAssistantAgeMs: 4000 }, keys).causes).toEqual(["likely_server_side"]);
  expect(diagnoseMiss(undefined, { ttl: "5m", lastAssistantAgeMs: null }, keys).causes).toEqual(["unknown"]);
});

test("miss-diagnosis: long texts are hashed by length and samples and canonical json sorts keys", () => {
  const small = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_HASH_LONG_TEXT_CHARS: "10", DANACO_CODE_CLI_CACHE_HASH_SAMPLE_CHARS: "2" });
  const a = fingerprint({ ...base, system: "abcdefghijklmnop" }, hasher, small);
  const b = fingerprint({ ...base, system: "abXXXXXXXXXXXXop" }, hasher, small);
  expect(a.systemHash).toBe(b.systemHash);
  expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }], u: undefined })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
