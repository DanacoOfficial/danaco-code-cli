// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/pipeline/ttl.test.ts
// Responsibility:   Test potoku cache, grupa A „ttl”: każda gałąź łańcucha wyboru TTL daje właściwy TTL znaczników w żądaniu wysłanym do zaślepki bramy, właściwe nagłówki beta i powód w zdarzeniu `cache.planned`; wariant evict_on_complete dla podagenta i jego wyłączenie po odrzuceniu 400.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { betasOf, cacheMarkers, startPipelineSession } from "./gateway-stub.ts";
import type { PipelineSession, RecordedRequest, Script } from "./gateway-stub.ts";

type Row = Record<string, unknown>;

const ONE_HOUR_BETA = "extended-cache-ttl-2025-04-11";
const EVICT_BETA = "prompt-caching-evict-2026-05-12";
const SUBSCRIPTION: Record<string, string> = {};
const SUBAGENT = { DANACO_AGENT_NUMBER: "7" };
const OVERAGE = { "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-overage-status": "allowed" };

/**
 * Pierwsza odpowiedź tury wywołuje narzędzie i niesie nagłówki overage; drugie żądanie idzie w tej
 * samej pętli, zanim asystent nadzorujący (odpowiedź zaślepki bez nagłówków limitu) nadpisze stan.
 */
const overageThenText: Script = (request) =>
  request.index === 1
    ? { kind: "stream", blocks: [{ type: "tool_use", id: "toolu_1", name: "NoSuchTool", input: {} }], stop: "tool_use", headers: OVERAGE }
    : undefined;

let session: PipelineSession | undefined;
let home: string | undefined;

afterEach(async () => {
  await session?.close();
  session = undefined;
  if (home !== undefined) rmSync(home, { recursive: true, force: true });
  home = undefined;
});

async function run(env: Record<string, string>, turns = 1, script: Script = () => undefined): Promise<PipelineSession> {
  session = await startPipelineSession(script, env);
  for (let turn = 1; turn <= turns; turn++) {
    const result = await session.engine.send("wiadomość " + String(turn), {}, new AbortController().signal);
    expect(result.end).toBe("completed");
  }
  return session;
}

/** TTL znaczników miejsca bez powtórzeń; brak pola ttl na drucie oznacza 5m (pierwowzór: `Ste`), jawne 5m nie występuje. */
function ttlsOf(request: RecordedRequest, where: string): unknown[] {
  const markers = cacheMarkers(request.body);
  expect(markers.some((marker) => marker.control["ttl"] === "5m")).toBe(false);
  return [...new Set(markers.filter((marker) => marker.where === where).map((marker) => marker.control["ttl"] ?? "5m"))];
}

function planned(current: PipelineSession): Row[] {
  return current
    .journal()
    .filter((event) => event["type"] === "cache.planned")
    .map((event) => event["payload"] as Row);
}

function oneHourBetas(request: RecordedRequest): number {
  return betasOf(request).filter((beta) => beta === ONE_HOUR_BETA).length;
}

/** Funkcja dotyczy: tymczasowy katalog domowy z plikiem ustawień `danaco.settings.json`. */
function homeWithSettings(settings: Row): string {
  home = mkdtempSync(join(tmpdir(), "danaco-cache-ttl-home-"));
  mkdirSync(join(home, ".danaco"), { recursive: true });
  writeFileSync(join(home, ".danaco", "danaco.settings.json"), JSON.stringify(settings));
  return home;
}

test("A ttl: model z rodziny w DANACO_CODE_CLI_CACHE_DISABLED_MODEL_FAMILIES wysyła żądanie bez znaczników i bet cache", async () => {
  const current = await run({ ...SUBSCRIPTION, ...SUBAGENT, DANACO_CODE_CLI_CACHE_SUBAGENT_EVICT: "1", DANACO_CODE_CLI_CACHE_DISABLED_MODEL_FAMILIES: "haiku" });
  const request = current.gateway.requests[0]!;
  expect(cacheMarkers(request.body)).toEqual([]);
  expect(betasOf(request).filter((beta) => beta === ONE_HOUR_BETA || beta === EVICT_BETA)).toEqual([]);
  expect(planned(current)[0]).toMatchObject({ reason: "caching_disabled", evictOnComplete: false });
});

test("A ttl: podagent z włączonym evict_on_complete wysyła znacznik żądania i betę prompt-caching-evict-2026-05-12", async () => {
  const current = await run({ ...SUBSCRIPTION, ...SUBAGENT, DANACO_CODE_CLI_CACHE_SUBAGENT_EVICT: "1", DANACO_CODE_CLI_CACHE_TTL_SUBAGENT: "1h" });
  const request = current.gateway.requests[0]!;
  expect(request.body["cache_control"]).toEqual({ type: "ephemeral", ttl: "1h", evict_on_complete: true });
  expect(betasOf(request)).toContain(EVICT_BETA);
  expect(oneHourBetas(request)).toBe(1);
  expect(cacheMarkers(request.body).length).toBeLessThanOrEqual(4);
  expect(planned(current)[0]).toMatchObject({ evictOnComplete: true, querySource: "agent:7" });
  await current.close();
  session = undefined;
  for (const env of [{ DANACO_CODE_CLI_CACHE_SUBAGENT_EVICT: "1" }, { ...SUBAGENT }]) {
    const other = await run(env);
    const plain = other.gateway.requests[0]!;
    expect(plain.body["cache_control"]).toBeUndefined();
    expect(betasOf(plain)).not.toContain(EVICT_BETA);
    await other.close();
    session = undefined;
  }
});

test("A ttl: odrzucenie 400 wariantu evict_on_complete daje jedno ponowienie bez znacznika żądania i bety, także w kolejnych turach", async () => {
  const current = await run({ ...SUBAGENT, DANACO_CODE_CLI_CACHE_SUBAGENT_EVICT: "1" }, 2, (request) =>
    request.index === 1 ? { kind: "error", status: 400, message: "cache_control.evict_on_complete: requires the prompt-caching-evict-2026-05-12 beta" } : undefined,
  );
  const requests = current.gateway.requests;
  expect(requests).toHaveLength(3);
  expect(requests[0]!.body["cache_control"]).toEqual({ type: "ephemeral", evict_on_complete: true });
  for (const request of requests.slice(1)) {
    expect(request.body["cache_control"]).toBeUndefined();
    expect(betasOf(request)).not.toContain(EVICT_BETA);
    expect(ttlsOf(request, "messages")).toEqual(["5m"]);
  }
  expect(planned(current).map((payload) => payload["evictOnComplete"])).toEqual([true, false]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
