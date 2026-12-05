// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/inspection.test.ts
// Responsibility:   Testy migawek żądań i inspekcji cache: bloki prefiksu, znaczniki, zapis migawki w katalogu sesji, wyjaśnienie unieważnienia i symulacja polityk na danych wzorcowych.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAllocator } from "@danaco-code-cli/engine/cache/allocator.ts";
import { createEstimator } from "@danaco-code-cli/engine/cache/estimator.ts";
import { createForecast } from "@danaco-code-cli/engine/cache/forecast.ts";
import { createCacheInspector } from "@danaco-code-cli/engine/cache/inspection.ts";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";
import { SNAPSHOT_FILE, readSnapshot, snapshotRequest } from "@danaco-code-cli/engine/cache/request-snapshot.ts";
import type { EnvelopedEvent } from "@danaco-code-cli/engine/core/event.ts";
import { goldenRequest as request } from "./golden-journal.ts";

const keys = resolveCacheKeys({});
const allocator = createAllocator(keys, createEstimator(keys.charsPerToken, keys.forecastAlpha), createForecast(keys.forecastAlpha));
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function usage(seq: number, read: number, write: number): EnvelopedEvent {
  return { seq, logicalTs: seq, wallTs: Date.now() + seq, sessionId: "s", type: "usage.settled", payload: { usage: { input_tokens: 20, output_tokens: 3, cache_read_input_tokens: read, cache_creation_input_tokens: write } } };
}

test("request-snapshot: blocks follow the cache prefix order and markers point at their blocks", () => {
  const snapshot = snapshotRequest(request("v1"), allocator.prepare, 7);
  expect(snapshot.blocks.map((block) => [block.id, block.segment])).toEqual([
    ["tools", "T0"],
    ["system[0]", "T0"],
    ["system[1]", "T0"],
    ["messages[0]", "T2"],
  ]);
  expect(snapshot.markers).toEqual([
    { where: "system", index: 0, block: 1, ttl: "1h", scope: "global" },
    { where: "messages", index: 0, block: 3, ttl: "5m" },
  ]);
  expect(snapshot.estimatedTokens).toBe(snapshot.blocks.reduce((total, block) => total + block.tokens, 0));
});

test("request-snapshot: moving a marker does not change block hashes", () => {
  const marked = snapshotRequest(request("v1"), allocator.prepare, 0);
  const plain = request("v1");
  plain.messages = [{ role: "user", content: [{ type: "text", text: "pierwsza" }] }];
  expect(snapshotRequest(plain, allocator.prepare, 0).blocks.map((block) => block.hash)).toEqual(marked.blocks.map((block) => block.hash));
});

test("inspection: the last request snapshot survives a restart and explains the change of project instructions", () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-cache-inspection-"));
  dirs.push(dir);
  const file = () => join(dir, SNAPSHOT_FILE);
  const first = createCacheInspector({ keys, planner: "prototype", file });
  first.observe(request("v1"));
  expect(readSnapshot(file())?.blocks.length).toBe(4);
  const second = createCacheInspector({ keys, planner: "prototype", file });
  second.observe(request("v2", [{ role: "assistant", content: "odpowiedź" }]));
  const panel = second.inspect([usage(1, 0, 3000), usage(2, 900, 100)]).panel();
  expect(panel.invalidation?.reason).toBe("edited");
  expect(panel.invalidation?.changedBlockId).toBe("system[1]");
  expect(panel.invalidation?.lostTokens).toBeGreaterThan(0);
  expect(panel.severity).toBe("warning");
});

test("inspection: the panel lists the request markers and simulates the policies next to the active planner", () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-cache-inspection-"));
  dirs.push(dir);
  const inspector = createCacheInspector({ keys, planner: "prototype", file: () => join(dir, SNAPSHOT_FILE) });
  inspector.observe(request("v1"));
  inspector.observe(request("v1", [{ role: "assistant", content: "odpowiedź" }, { role: "user", content: "druga" }]));
  const inspection = inspector.inspect([usage(1, 0, 3000), usage(2, 3000, 40)]);
  expect(inspection.status.totals.requests).toBe(2);
  expect(inspection.status.planner).toBe("prototype");
  const panel = inspection.panel();
  expect(panel.invalidation?.reason).toBe("appended");
  expect(panel.markers.map((marker) => marker.blockId)).toEqual(["system[0]", "messages[0]"]);
  expect(panel.simulation?.rows.map((row) => row.label)).toEqual(["żądanie (prototype)", "economical", "balanced", "aggressive"]);
  expect(panel.simulation?.rows[0]?.breakpoints).toBe(2);
  expect(panel.forecast.samples).toBe(2);
});

test("inspection: one settled request calibrates the token estimate once", () => {
  const dir = mkdtempSync(join(tmpdir(), "danaco-cache-inspection-"));
  dirs.push(dir);
  const inspector = createCacheInspector({ keys, planner: "prototype", file: () => join(dir, SNAPSHOT_FILE), now: () => 0 });
  inspector.observe(request("v1"));
  const events = [usage(1, 0, 400)];
  const before = inspector.inspect([]).panel().forecast.charsPerToken;
  const after = inspector.inspect(events).panel().forecast.charsPerToken;
  expect(after).not.toBe(before);
  expect(inspector.inspect(events).panel().forecast.charsPerToken).toBe(after);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
