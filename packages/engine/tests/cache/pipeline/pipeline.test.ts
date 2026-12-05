// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/pipeline/pipeline.test.ts
// Responsibility:   Test potoku cache: sesja Code CLI wysyła żądania do zaślepki bramy, która rejestruje znaczniki `cache_control`, bety i `usage`. Testy `todo` są kryteriami odbioru agentów wdrożenia.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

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
  expect((request.body["tools"] as unknown[]).length).toBeGreaterThan(0);
  expect(markers.filter((marker) => marker.where === "tools")).toEqual([]);
  expect(markers.some((marker) => marker.where === "messages")).toBe(true);
  expect(Array.isArray(betasOf(request))).toBe(true);
  const settled = session.journal().filter((event) => event["type"] === "usage.settled");
  expect(settled).toHaveLength(1);
  const usage = (settled[0]!["payload"] as { usage: Record<string, unknown> }).usage;
  expect(usage["cache_read_input_tokens"]).toBe(3000);
  expect(usage["output_tokens"]).toBe(7);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
