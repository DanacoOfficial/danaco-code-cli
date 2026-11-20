// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test potoku cache: sesja Code CLI wysyła żądania do zaślepki bramy, która rejestruje znaczniki
// `cache_control`, bety i `usage`. Testy `todo` są kryteriami odbioru agentów wdrożenia.

import { afterEach, expect, test } from "bun:test";
import { betasOf, cacheMarkers, startPipelineSession } from "./gateway-stub.ts";
import type { PipelineSession } from "./gateway-stub.ts";

let session: PipelineSession | undefined;

afterEach(async () => {
  await session?.close();
  session = undefined;
});

test("zaślepka rejestruje żądanie sesji ze znacznikami cache, betami i zapisem usage w dzienniku", async () => {
  session = await startPipelineSession(() => ({
    kind: "stream",
    blocks: [{ type: "text", text: "gotowe" }],
    startUsage: { input_tokens: 40, output_tokens: 1, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500 },
    deltaUsage: { output_tokens: 7 },
  }));
  const result = await session.engine.send("pierwsza wiadomość", {}, new AbortController().signal);
  expect(result.end).toBe("completed");
  expect(session.gateway.requests).toHaveLength(1);
  const request = session.gateway.requests[0]!;
  expect(request.path).toBe("/v1/messages");
  const markers = cacheMarkers(request.body);
  expect(markers.length).toBeGreaterThan(0);
  expect(markers.length).toBeLessThanOrEqual(4);
  expect(markers.every((marker) => marker.control["type"] === "ephemeral")).toBe(true);
  expect(markers.filter((marker) => marker.where === "tools").map((marker) => marker.index)).toEqual([(request.body["tools"] as unknown[]).length - 1]);
  expect(markers.some((marker) => marker.where === "messages")).toBe(true);
  expect(Array.isArray(betasOf(request))).toBe(true);
  const settled = session.journal().filter((event) => event["type"] === "usage.settled");
  expect(settled).toHaveLength(1);
  const usage = (settled[0]!["payload"] as { usage: Record<string, unknown> }).usage;
  expect(usage["cache_read_input_tokens"]).toBe(3000);
  expect(usage["output_tokens"]).toBe(7);
});

test.todo("A ttl: konto subskrypcyjne na źródle wątku głównego daje znaczniki ttl 1h i betę extended-cache-ttl-2025-04-11");
test.todo("A ttl: stan overage z nagłówków anthropic-ratelimit-unified-* przełącza kolejne żądanie na 5m");
test.todo("A ttl: DANACO_CACHE_TTL_FORCE_5M, zmienna TTL, ustawienie i podagent (DANACO_AGENT_NUMBER) dają powód zapisany w dzienniku");
test.todo("A ttl: podagent z włączonym evict_on_complete wysyła znacznik żądania i betę prompt-caching-evict-2026-05-12");
test.todo("B placement: system jako bloki statyczne scope global, dynamiczne i DANACO.md bez scope, wykaz narzędzi natywnych przed granicą");
test.todo("B placement: wiadomość asystenta zakończona blokiem thinking nie niesie znacznika, łącznie najwyżej 4 znaczniki");
test.todo("B placement: narzędzie defer_loading nie niesie znacznika, znacznik stoi na ostatnim narzędziu bez defer_loading");
test.todo("B placement: przypięcie punktu rozwidlenia w sesji fork i drugi slot przy rozbieżności historii");
test.todo("D operator: polecenie /cache zwraca panel z księgą, planem znaczników, wyjaśnieniem unieważnienia i symulacją");
test.todo("D operator: DANACO_CACHE_PLANNER=allocator zmienia planistę, a domyślny planista jest zgodny z pierwowzorem");
