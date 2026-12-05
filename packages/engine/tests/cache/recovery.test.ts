// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/recovery.test.ts
// Responsibility:   Testy degradacji znaczników w potoku: rozmieszczenie odczytane z drutu, zdjęcie znacznika z ogona api_system, odmowa bety zasięgu, brak dowodu cache (próg 1024) i odtworzenie stanu z dziennika.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { CacheRecovery, wirePlacement } from "@danaco-code-cli/engine/cache/recovery.ts";
import { SCOPE_BETA, applyRequestPlan } from "@danaco-code-cli/engine/cache/request-hook.ts";
import type { DegradedEvent } from "@danaco-code-cli/engine/cache/recovery.ts";
import { BadRequestError } from "@danaco-code-cli/sdk/errors.ts";
import type { MessageCreateParams, MessageParam } from "@danaco-code-cli/sdk/types.ts";

const keys = resolveCacheKeys({});
const marker = { type: "ephemeral" } as const;
const FIELD_REJECTION = "messages.1.content.0.cache_control: Extra inputs are not permitted";

function request(messages: MessageParam[], systemMarked = true): MessageCreateParams {
  return {
    model: "test-model",
    max_tokens: 10,
    system: [{ type: "text", text: "system", ...(systemMarked ? { cache_control: marker } : {}) }],
    tools: [{ name: "Read", description: "read", input_schema: { type: "object" } }],
    messages,
  };
}

function user(text: string, marked: boolean): MessageParam {
  return { role: "user", content: [{ type: "text", text, ...(marked ? { cache_control: marker } : {}) }] };
}

function apiSystem(text: string, marked = true): MessageParam {
  return { role: "system", content: [{ type: "text", text, ...(marked ? { cache_control: marker } : {}) }] } as unknown as MessageParam;
}

function rejection(message: string): BadRequestError {
  return new BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message } }, new Headers({ "request-id": "req-x" }), false);
}

test("recovery: rozmieszczenie z drutu wskazuje oznaczoną wiadomość roli system, a znacznik systemu żądania jej nie zastępuje", () => {
  expect(wirePlacement(request([user("a", true), user("b", true)]))).toEqual({ apiSystemMarked: false });
  expect(wirePlacement(request([user("a", false), apiSystem("ogon")])).apiSystemMarked).toBe(true);
  expect(wirePlacement(request([user("a", true), apiSystem("ogon", false)])).apiSystemMarked).toBe(false);
});

test("recovery: 400 z cache_control bez znacznika api_system w wątku głównym nie daje ponowienia ani degradacji", () => {
  const notes: DegradedEvent[] = [];
  const recovery = new CacheRecovery(keys, (event) => notes.push(event));
  expect(recovery.recover(rejection(FIELD_REJECTION), request([user("a", true)]), () => request([user("a", true)]))).toBeUndefined();
  expect(notes).toEqual([]);
  expect(recovery.state).toEqual({ apiSystemDemoted: false, apiSystemUnsupported: false, scopeRefused: false });
});

test("recovery: odmowa proxy na ogonie api_system zdejmuje znacznik przez nowy plan i blokuje go w rozmowie", () => {
  const notes: DegradedEvent[] = [];
  const recovery = new CacheRecovery(keys, (event) => notes.push(event));
  const replanned = request([user("a", true)]);
  const rejected = request([user("a", false), apiSystem("ogon")]);
  expect(recovery.recover(rejection("max_tokens: value exceeds the model limit"), rejected, () => replanned)).toBeUndefined();
  expect(recovery.recover(rejection(FIELD_REJECTION), rejected, () => replanned)).toBe(replanned);
  expect(recovery.canMarkApiSystem()).toBe(false);
  expect(recovery.recover(rejection(FIELD_REJECTION), rejected, () => replanned)).toBeUndefined();
  expect(notes.map((note) => [note.action, note.kind, note.requestId])).toEqual([["retry:api-system-cache-demote", "cache_control_field", "req-x"]]);
});

test("recovery: brak dowodu cache przy znaczniku api_system wyłącza znacznik także przy znaczniku systemu żądania (próg 1024)", () => {
  const notes: DegradedEvent[] = [];
  const recovery = new CacheRecovery(keys, (event) => notes.push(event));
  const params = request([user("a", false), apiSystem("ogon")]);
  recovery.observe(params, { input_tokens: 5000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 300 }, "req-1");
  recovery.observe(params, { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 }, "req-2");
  expect(recovery.canMarkApiSystem()).toBe(true);
  recovery.observe(params, { input_tokens: 500, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 300 }, "req-3");
  expect(recovery.canMarkApiSystem()).toBe(false);
  expect(notes).toEqual([{ requestId: "req-3", action: "api-system-unsupported", state: { apiSystemDemoted: false, apiSystemUnsupported: true, scopeRefused: false } }]);
});

test("recovery: odpowiedź bez usage przy znaczniku api_system wyłącza znacznik, a żądanie bez niego nie zmienia stanu", () => {
  const recovery = new CacheRecovery(keys, () => {});
  recovery.observe(request([user("a", true)]), { input_tokens: 0, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, "req-1");
  expect(recovery.canMarkApiSystem()).toBe(true);
  recovery.observe(request([user("a", false), apiSystem("ogon")]), { input_tokens: 0, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, "req-2");
  expect(recovery.canMarkApiSystem()).toBe(false);
});

test("recovery: stan z dziennika jest odtwarzany, a pole endMark dawnego zapisu jest pomijane", () => {
  const recovery = new CacheRecovery(keys, () => {}, { endMark: "spent", apiSystemDemoted: true, apiSystemUnsupported: false, scopeRefused: true } as never);
  expect(recovery.state).toEqual({ apiSystemDemoted: true, apiSystemUnsupported: false, scopeRefused: true });
  expect(recovery.scopeRefused()).toBe(true);
  expect(recovery.canMarkApiSystem()).toBe(false);
  expect(recovery.recover(new Error("network"), request([user("a", true)]), () => request([]))).toBeUndefined();
});

test("recovery: odmowa bety zasięgu daje jedno ponowienie z nowym planem, a powtórna odmowa już nie", () => {
  const notes: DegradedEvent[] = [];
  const recovery = new CacheRecovery(keys, (event) => notes.push(event));
  const scoped = { ...request([user("a", true)]), betas: [SCOPE_BETA] };
  const replanned = request([user("a", true)]);
  const refusal = rejection("Unexpected value(s) `" + SCOPE_BETA + "` for the `anthropic-beta` header. Please consult our documentation.");
  expect(recovery.recover(refusal, request([user("a", true)]), () => replanned)).toBeUndefined();
  expect(recovery.recover(refusal, scoped, () => replanned)).toBe(replanned);
  expect(recovery.scopeRefused()).toBe(true);
  expect(recovery.recover(refusal, scoped, () => replanned)).toBeUndefined();
  expect(notes.map((note) => [note.action, note.state.scopeRefused])).toEqual([["retry:beta-rejected:prompt_caching_scope", true]]);
});

test("recovery: plan żądania wysyła wiadomość roli system w miejscu z historii, a znacznik ogona po demote przechodzi na ostatnią wiadomość", () => {
  const reminder = { role: "system", content: "przypomnienie" } as unknown as MessageParam;
  const history = [user("zadanie", false), { role: "assistant", content: [{ type: "text", text: "wynik" }] } as MessageParam, reminder];
  const params: MessageCreateParams = { model: "test-model", max_tokens: 10, system: "stała\n" + keys.boundaryMarker + "\nWorking directory: /w", messages: history };
  const planned = applyRequestPlan(params, keys).params;
  expect(planned.messages.map((message) => message.role as string)).toEqual(["user", "assistant", "system"]);
  expect(wirePlacement(planned).apiSystemMarked).toBe(true);
  const demoted = applyRequestPlan(params, keys, { canMarkApiSystem: false }).params;
  expect(wirePlacement(demoted).apiSystemMarked).toBe(false);
  expect(JSON.stringify(demoted.messages[1])).toContain("cache_control");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
