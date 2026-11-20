// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test potoku cache, grupa Operatora: polecenie /cache w sesji Code CLI, wiersz statusu cache w
// protokole usługi oraz wybór planisty znaczników zmienną DANACO_CACHE_PLANNER.

import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createBuiltinRegistry } from "../../../src/commands/index.ts";
import { createEngine } from "../../../src/engine/index.ts";
import type { Engine } from "../../../src/engine/index.ts";
import { runSlash } from "../../../src/launcher/slash.ts";
import { runService } from "../../../src/service/runner.ts";
import { readServiceConfig } from "../../../src/service/keys.ts";
import { systemClock } from "../../../src/shared/index.ts";
import { cacheMarkers, quietHooks, startPipelineSession } from "./gateway-stub.ts";
import type { PipelineSession, RecordedRequest, Script, StreamReply } from "./gateway-stub.ts";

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

/**
 * Cache po stronie zaślepki liczony jak w API: znacznik zapisuje prefiks do swojej pozycji, a odczyt
 * to najdłuższy zapisany prefiks w oknie 20 bloków przed znacznikiem. Token to cztery znaki.
 */
class CacheEmulator {
  readonly reads: number[] = [];
  readonly #written = new Set<string>();

  reply(request: RecordedRequest, text: string): StreamReply {
    const items = CacheEmulator.items(request.body);
    const keys: string[] = [];
    const tokens: number[] = [];
    let key = "";
    let chars = 0;
    for (const item of items) {
      key = String(Bun.hash(key + "\u0000" + item.text));
      chars += item.text.length;
      keys.push(key);
      tokens.push(Math.ceil(chars / 4));
    }
    const marks = items.flatMap((item, index) => (item.marked ? [index] : []));
    let read = 0;
    for (const mark of marks)
      for (let index = mark; index >= Math.max(0, mark - 20); index--) if (this.#written.has(keys[index]!)) read = Math.max(read, tokens[index]!);
    const end = marks.length === 0 ? 0 : tokens[marks.at(-1)!]!;
    for (const mark of marks) this.#written.add(keys[mark]!);
    this.reads.push(read);
    return {
      kind: "stream",
      blocks: [{ type: "text", text }],
      startUsage: { input_tokens: Math.max(0, (tokens.at(-1) ?? 0) - end), output_tokens: 1, cache_read_input_tokens: read, cache_creation_input_tokens: Math.max(0, end - read) },
    };
  }

  static items(body: Row): { text: string; marked: boolean }[] {
    const strip = (value: unknown): string => JSON.stringify(value, (key, item: unknown) => (key === "cache_control" ? undefined : item));
    const blocks = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : typeof value === "string" ? [{ type: "text", text: value }] : []);
    const items = [...blocks(body["tools"]), ...blocks(body["system"]), ...blocks(body["messages"]).flatMap((message) => blocks(message["content"]))];
    const marked = items.map((item) => ({ text: strip(item), marked: item["cache_control"] !== undefined }));
    if (body["cache_control"] !== undefined && marked.length > 0) marked[marked.length - 1]!.marked = true;
    return marked;
  }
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
  const engine = await createEngine({
    env: {
      PATH: process.env["PATH"] ?? "/usr/bin:/bin",
      HOME: base.dir,
      DANACO_AUTH_API_KEY: "test-key",
      DANACO_AUTH_API_URL: base.gateway.url,
      DANACO_ENGINE_SESSIONS_ROOT: join(base.dir, "sessions"),
    },
    cwd: base.dir,
    resume: base.engine.session.id,
    permission: async () => ({ behavior: "allow" }),
    hooks: quietHooks(),
  });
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
  expect(lineValue(text, "Wynik ostatniego żądania")).toBe("cold");
  expect(lineValue(text, "TTL")).toMatch(/^5m, wygasa za /);
  const last = session.gateway.requests[1]!;
  const markers = cacheMarkers(last.body);
  expect(text).toContain("Znaczniki ostatniego żądania (" + String(markers.length) + "):");
  for (const marker of markers) expect(text).toContain("\n  " + marker.where + "[" + String(marker.index) + "] · " + String(marker.control["ttl"]));
  expect(text).toMatch(/Unieważnienie: Powód (edited|inserted), Pierwszy zmieniony blok system\[\d+\]/);
  const simulation = text.split("\n").filter((line) => /^ {2}(żądanie \(\w+\)|\w+) \| \d+ \| /.test(line));
  expect(simulation.map((line) => line.trim().split(" | ")[0])).toEqual(["żądanie (prototype)", "economical", "balanced", "aggressive"]);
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
  expect((last["view"] as { root: Row }).root["id"]).toBe("prompt-cache");
  const order = rows.map((row) => String(row["type"]) + "/" + String(row["subtype"] ?? ""));
  expect(order.indexOf("system/cache_status")).toBeLessThan(order.indexOf("result/success"));
});

test("D operator: DANACO_CACHE_PLANNER=allocator zmienia planistę, a domyślny planista jest zgodny z pierwowzorem", async () => {
  const prototype = await tenTurns({});
  const allocator = await tenTurns({ DANACO_CACHE_PLANNER: "allocator" });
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
