// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/cache/pipeline/operator.test.ts
// Responsibility:   Test potoku cache, grupa Operatora: polecenie /cache w sesji Code CLI, wiersz statusu cache w protokole usługi, diagnoza chybienia po wznowieniu ze zmianą DANACO.md oraz wybór planisty znaczników zmienną DANACO_CODE_CLI_CACHE_PLANNER.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { Engine } from "@danaco-code-cli/engine/engine/index.ts";
import { runSlash } from "../../../src/terminal/slash.ts";
import { runService } from "@danaco-code-cli/engine/service/runner.ts";
import { readServiceConfig } from "@danaco-code-cli/engine/service/keys.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { CacheEmulator, cacheMarkers, resumePipelineSession, startPipelineSession } from "../../../../../packages/engine/tests/cache/pipeline/gateway-stub.ts";
import type { PipelineSession, RecordedRequest, Script, StreamReply } from "../../../../../packages/engine/tests/cache/pipeline/gateway-stub.ts";

type Row = Record<string, unknown>;

const sessions: PipelineSession[] = [];
const resumed: Engine[] = [];

afterEach(async () => {
  for (const engine of resumed.splice(0)) await engine.close("pipeline test finished");
  for (const session of sessions.splice(0)) await session.close();
});

async function open(script: Script, env: Record<string, string> = {}): Promise<PipelineSession> {
  const session = await startPipelineSession(script, env);
  sessions.push(session);
  return session;
}

/** Pierwsze żądanie zapisuje prefiks, kolejne czytają go z cache. */
function cachedReply(request: RecordedRequest): StreamReply {
  const first = request.index === 1;
  return {
    kind: "stream",
    blocks: [{ type: "text", text: "odpowiedź " + String(request.index) }],
    startUsage: { input_tokens: 40, output_tokens: 1, cache_read_input_tokens: first ? 0 : 3000, cache_creation_input_tokens: first ? 3000 : 120 },
  };
}

/** Dziesięć tur rozmowy z długimi wiadomościami; zwraca zaślepkę cache i żądania sesji. */
async function tenTurns(env: Record<string, string>): Promise<{ emulator: CacheEmulator; session: PipelineSession }> {
  const emulator = new CacheEmulator();
  const session = await open((request) => emulator.reply(request, "odpowiedź " + String(request.index) + " " + "w".repeat(6000)), env);
  for (let turn = 1; turn <= 10; turn++) await session.engine.send("wiadomość " + String(turn) + " " + "u".repeat(6000), {}, new AbortController().signal);
  return { emulator, session };
}

/** Druga sesja Code CLI wznawia pierwszą w tym samym katalogu i z tą samą zaślepką bramy. */
async function resumeSession(base: PipelineSession): Promise<Engine> {
  const engine = await resumePipelineSession(base);
  resumed.push(engine);
  return engine;
}

function lineValue(text: string, key: string): string | undefined {
  return text
    .split("\n")
    .find((line) => line.startsWith(key + ": "))
    ?.slice(key.length + 2);
}

async function slash(engine: Engine, dir: string, line: string): Promise<string> {
  const outcome = await runSlash({ engine, registry: createBuiltinRegistry(), version: "1.1.0", cwd: dir }, line);
  return outcome?.kind === "text" ? outcome.text : "";
}

function messageMarkers(request: RecordedRequest): number[] {
  return cacheMarkers(request.body)
    .filter((marker) => marker.where === "messages")
    .map((marker) => marker.index);
}

test("D operator: polecenie /cache po dwóch turach i wznowieniu ze zmianą DANACO.md pokazuje liczby dziennika, znaczniki, unieważnienie i symulację", async () => {
  const session = await open(cachedReply);
  await session.engine.send("pierwsza wiadomość", {}, new AbortController().signal);
  await session.engine.close("restart");
  writeFileSync(join(session.dir, "DANACO.md"), "Zasady projektu: odpowiadaj krótko.\n");
  const engine = await resumeSession(session);
  await engine.send("druga wiadomość", {}, new AbortController().signal);
  expect(session.gateway.requests).toHaveLength(2);
  const text = await slash(engine, session.dir, "/cache");
  expect(lineValue(text, "Planista")).toBe("prototype");
  expect(lineValue(text, "Żądania")).toBe("2");
  expect(lineValue(text, "Odczyt")).toBe("3000");
  expect(lineValue(text, "Zapis")).toBe("3120 (1h: 0)");
  expect(lineValue(text, "Wynik ostatniego żądania")).toBe("hit");
  expect(text.split("\n")[0]).toStartWith("Prompt cache (main): 2 requests · ");
  expect(lineValue(text, "TTL")).toMatch(/^5m, wygasa za /);
  const last = session.gateway.requests[1]!;
  const markers = cacheMarkers(last.body);
  expect(text).toContain("Znaczniki ostatniego żądania (" + String(markers.length) + "):");
  for (const marker of markers) expect(text).toContain("\n  " + marker.where + "[" + String(marker.index) + "] · " + String(marker.control["ttl"] ?? "5m"));
  expect(text).toMatch(/Unieważnienie: Powód: (edited|inserted), Pierwszy zmieniony blok: system\[\d+\]/);
  expect(text).toContain("\n  Plan | Znaczniki | Zysk | Różnica | TTL\n");
  const simulation = text.split("\n").filter((line) => /^ {2}(żądanie \(\w+\)|\w+) \| \d+ \| /.test(line));
  expect(simulation.map((line) => line.trim().split(" | ")[0])).toEqual(["żądanie (prototype)", "economical", "balanced", "aggressive"]);
});

test("D operator: /cache przed pierwszym żądaniem wznowionej sesji podaje brak poprzedniego żądania jedną etykietą", async () => {
  const session = await open(cachedReply);
  await session.engine.send("pierwsza wiadomość", {}, new AbortController().signal);
  await session.engine.close("restart");
  const text = await slash(await resumeSession(session), session.dir, "/cache");
  expect(text).toContain("\nUnieważnienie: brak poprzedniego żądania do porównania\n");
  expect(text).not.toContain("Unieważnienie: Unieważnienie");
});

test("D operator: chybienie po wznowieniu ze zmianą DANACO.md ma przyczynę system_prompt_changed w dzienniku, panelu i wierszu statusu", async () => {
  const usages: Record<number, [number, number]> = { 1: [0, 30000], 2: [30000, 200], 3: [1000, 29500] };
  const session = await open((request) => {
    const [read, creation] = usages[request.index] ?? [0, 0];
    return { kind: "stream", blocks: [{ type: "text", text: "odpowiedź " + String(request.index) }], startUsage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: read, cache_creation_input_tokens: creation } };
  });
  await session.engine.send("pierwsza", {}, new AbortController().signal);
  await session.engine.close("restart");
  const second = await resumeSession(session);
  await second.send("druga", {}, new AbortController().signal);
  await second.close("restart");
  writeFileSync(join(session.dir, "DANACO.md"), "Zasady projektu: zmienione.\n");
  const third = await resumeSession(session);
  await third.send("trzecia", {}, new AbortController().signal);
  expect(session.gateway.requests).toHaveLength(3);
  const settled = session.journal().flatMap((event) => (event["type"] === "cache.settled" ? [event["payload"] as Row] : []));
  expect(settled.map((payload) => payload["outcome"])).toEqual(["cold", "hit", "miss"]);
  expect((settled[2]!["attribution"] as Row)["causes"]).toEqual(["system_prompt_changed"]);
  expect((settled[2]!["summary"] as Row)["lastMissAttribution"]).toMatchObject({ causes: ["system_prompt_changed"] });
  const text = await slash(third, session.dir, "/cache");
  expect(lineValue(text, "Ostatnie chybienie")).toMatch(/^system prompt changed \(/);
  expect(text.split("\n")[0]).toContain("likely cause: system prompt changed");
});

test("D operator: wiersz statusu cache w protokole usługi po każdej turze zawiera te same liczby co panel /cache", async () => {
  const session = await open(cachedReply);
  const rows: Row[] = [];
  const input = ["pierwsza", "druga", "/cache"].map((text) => JSON.stringify({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null }) + "\n");
  let counter = 0;
  const code = await runService({
    input: (async function* () {
      yield* input;
    })(),
    write: (text) => {
      for (const line of text.split("\n").filter(Boolean)) rows.push(JSON.parse(line) as Row);
    },
    logError: () => {},
    config: readServiceConfig({}),
    clock: systemClock,
    version: "1.1.0",
    apiKeySource: "none",
    cwd: session.dir,
    permissionMode: "default",
    includePartialMessages: false,
    replayUserMessages: false,
    maxTurns: 3,
    limits: () => ({ contextWindow: 200000, maxOutputTokens: 8192 }),
    newUuid: () => "u" + String(++counter),
    commands: createBuiltinRegistry(),
    createEngine: async () => session.engine,
  });
  expect(code).toBe(0);
  const statuses = rows.filter((row) => row["subtype"] === "cache_status");
  expect(statuses).toHaveLength(2);
  const last = statuses[1]!;
  const totals = (last["cache"] as { totals: Row }).totals;
  expect(totals["requests"]).toBe(2);
  expect(totals["readTokens"]).toBe(3000);
  expect(totals["writeTokens"]).toBe(3120);
  const cache = last["cache"] as { summary: Row; last: Row };
  expect(cache.summary["requests"]).toBe(2);
  expect(cache.last["outcome"]).toBe("hit");
  expect(String(last["status_line"])).toStartWith("Prompt cache (main): 2 requests · ");
  const panel = rows.find((row) => row["subtype"] === "local_command_output");
  const content = String(panel?.["content"] ?? "");
  expect(content.split("\n")[0]).toBe(String(last["status_line"]));
  expect(lineValue(content, "Odczyt")).toBe(String(totals["readTokens"]));
  expect(lineValue(content, "Żądania")).toBe(String(totals["requests"]));
  expect((panel?.["view"] as { root: Row } | undefined)?.root["id"]).toBe("prompt-cache");
  expect((last["view"] as { root: Row }).root["id"]).toBe("prompt-cache");
  const order = rows.map((row) => String(row["type"]) + "/" + String(row["subtype"] ?? ""));
  expect(order.indexOf("system/cache_status")).toBeLessThan(order.indexOf("result/success"));
});

test("D operator: DANACO_CODE_CLI_CACHE_PLANNER=allocator zmienia planistę, a domyślny planista jest zgodny z pierwowzorem", async () => {
  const prototype = await tenTurns({});
  const allocator = await tenTurns({ DANACO_CODE_CLI_CACHE_PLANNER: "allocator" });
  for (const request of prototype.session.gateway.requests) {
    const messages = request.body["messages"] as unknown[];
    expect(messageMarkers(request)).toEqual([messages.length - 1]);
  }
  const placements = allocator.session.gateway.requests.map((request) => messageMarkers(request));
  expect(placements[0]).toEqual([]);
  expect(placements.slice(1).every((indices) => indices.length === 1)).toBe(true);
  expect(placements.some((indices, turn) => indices.length > 0 && !indices.includes(turn * 2))).toBe(true);
  for (const request of [...prototype.session.gateway.requests, ...allocator.session.gateway.requests]) expect(cacheMarkers(request.body).length).toBeLessThanOrEqual(4);
  expect(lineValue(await slash(prototype.session.engine, prototype.session.dir, "/cache"), "Planista")).toBe("prototype");
  expect(lineValue(await slash(allocator.session.engine, allocator.session.dir, "/cache"), "Planista")).toBe("allocator");
  const planners = (session: PipelineSession): unknown[] => [...new Set(session.journal().flatMap((event) => (event["type"] === "cache.settled" ? [(event["payload"] as Row)["planner"]] : [])))];
  expect(planners(prototype.session)).toEqual(["prototype"]);
  expect(planners(allocator.session)).toEqual(["allocator"]);
  const sum = (reads: number[]): number => reads.reduce((total, read) => total + read, 0);
  expect(sum(prototype.emulator.reads)).toBeGreaterThan(sum(allocator.emulator.reads));
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
