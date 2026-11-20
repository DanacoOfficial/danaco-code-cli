// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy degradacji znaczników w potoku: rozmieszczenie odczytane z drutu, zdjęcie znacznika końca
// promptu, zdjęcie znacznika z ogona api_system, odmowa bety zasięgu, brak dowodu cache i
// odtworzenie stanu z dziennika.

import { expect, test } from "bun:test";
import { resolveCacheKeys } from "../../src/cache/keys.ts";
import { CacheRecovery, wirePlacement, withoutEndMark } from "../../src/cache/recovery.ts";
import { SCOPE_BETA } from "../../src/cache/request-hook.ts";
import type { DegradedEvent } from "../../src/cache/recovery.ts";
import { BadRequestError } from "../../src/sdk/errors.ts";
import type { MessageCreateParams, MessageParam } from "../../src/sdk/types.ts";

const keys = resolveCacheKeys({});
const marker = { type: "ephemeral", ttl: "5m" } as const;

function request(messages: MessageParam[], toolMarked = true): MessageCreateParams {
  return {
    model: "test-model",
    max_tokens: 10,
    system: "system",
    tools: [{ name: "Read", description: "read", input_schema: { type: "object" }, ...(toolMarked ? { cache_control: marker } : {}) }],
    messages,
  };
}

function user(text: string, marked: boolean): MessageParam {
  return { role: "user", content: [{ type: "text", text, ...(marked ? { cache_control: marker } : {}) }] };
}

function apiSystem(text: string): MessageParam {
  return { role: "system", content: [{ type: "text", text, cache_control: marker }] } as unknown as MessageParam;
}

function rejection(message: string): BadRequestError {
  return new BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message } }, new Headers({ "request-id": "req-x" }), false);
}

test("recovery: rozmieszczenie z drutu wskazuje znacznik końca promptu, oznaczony prefiks i ogon api_system", () => {
  expect(wirePlacement(request([user("a", true), user("b", true)]))).toEqual({ endMarkIndex: 1, systemMarkedBeforeLast: true, apiSystemTailMarked: false, hasSecondMarker: true });
  expect(wirePlacement(request([user("a", true)], false)).systemMarkedBeforeLast).toBe(false);
  expect(wirePlacement(request([user("a", false), apiSystem("ogon")], false)).apiSystemTailMarked).toBe(true);
  const stripped = withoutEndMark(request([user("a", true), user("b", true)]));
  expect(wirePlacement(stripped)).toMatchObject({ endMarkIndex: 0, hasSecondMarker: false });
});

test("recovery: odmowa proxy na ogonie api_system zdejmuje znacznik przez nowy plan i blokuje go w rozmowie", () => {
  const notes: DegradedEvent[] = [];
  const recovery = new CacheRecovery(keys, (event) => notes.push(event));
  const replanned = request([user("a", true)], false);
  const retry = recovery.recover(rejection("cache_control on system is not supported"), request([user("a", false), apiSystem("ogon")], false), () => replanned);
  expect(retry).toBe(replanned);
  expect(recovery.canMarkApiSystem()).toBe(false);
  expect(notes.map((note) => note.action)).toEqual(["retry:api-system-cache-demote"]);
  expect(notes[0]!.requestId).toBe("req-x");
});

test("recovery: brak dowodu cache przy znaczniku api_system wyłącza znacznik, a wystarczające wejście z zapisem nie", () => {
  const notes: DegradedEvent[] = [];
  const recovery = new CacheRecovery(keys, (event) => notes.push(event));
  const params = request([user("a", false), apiSystem("ogon")], false);
  recovery.observe(params, { input_tokens: 5000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 300 }, "req-1");
  expect(recovery.canMarkApiSystem()).toBe(true);
  recovery.observe(params, { input_tokens: 500, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 300 }, "req-2");
  expect(recovery.canMarkApiSystem()).toBe(false);
  expect(notes).toEqual([{ requestId: "req-2", action: "api-system-unsupported", state: { endMark: "idle", apiSystemDemoted: false, apiSystemUnsupported: true, scopeRefused: false } }]);
});

test("recovery: stan z dziennika jest odtwarzany, a przerwane ponowienie liczy się jako wyczerpane", () => {
  const recovery = new CacheRecovery(keys, () => {}, { endMark: "retrying", apiSystemDemoted: true, apiSystemUnsupported: false, scopeRefused: true });
  expect(recovery.state).toEqual({ endMark: "spent", apiSystemDemoted: true, apiSystemUnsupported: false, scopeRefused: true });
  expect(recovery.scopeRefused()).toBe(true);
  expect(recovery.canMarkApiSystem()).toBe(false);
  const adjusted = recovery.adjust(request([user("a", true), user("b", true)]));
  expect(wirePlacement(adjusted).endMarkIndex).toBe(0);
  expect(recovery.recover(new Error("network"), adjusted, () => adjusted)).toBeUndefined();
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
  expect(recovery.state.endMark).toBe("idle");
  expect(recovery.recover(refusal, scoped, () => replanned)).toBeUndefined();
  expect(notes.map((note) => [note.action, note.state.scopeRefused])).toEqual([["retry:beta-rejected:prompt_caching_scope", true]]);
});
