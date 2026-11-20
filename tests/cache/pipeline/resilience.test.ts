// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test potoku cache, grupa C: odmowa 400 dotycząca cache_control w wątku głównym (bez degradacji, jak
// w pierwowzorze) i odmowa bety zasięgu, normalizacja usage w dzienniku, księdze bramy i wyniku trybu
// usługi, księga cache z diagnozą chybień także po wznowieniu, kompakcja ze wspólnym prefiksem i
// detektor pokrycia.

import { afterEach, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson } from "../../../src/cache/miss-diagnosis.ts";
import { SCOPE_BETA } from "../../../src/cache/request-hook.ts";
import type { Engine } from "../../../src/engine/index.ts";
import { betasOf, cacheMarkers, resumePipelineSession, startPipelineSession } from "./gateway-stub.ts";
import type { PipelineSession, RecordedRequest, Script, StubReply, StubUsage } from "./gateway-stub.ts";

type Row = Record<string, unknown>;

const CACHE_REJECTION = "messages.0.content.0.cache_control: Extra inputs are not permitted";
const SCOPE_REJECTION = "Unexpected value(s) `" + SCOPE_BETA + "` for the `anthropic-beta` header. Please consult our documentation.";
const COMPACT_PROMPT = "Streść dotychczasową rozmowę.";
/**
 * Próg autokompakcji 40 000 tokenów: 50% okna efektywnego 80 000 (okno 100 000 ze zmiennej minus rezerwa
 * wyjścia). Kompakcja biegnie przed żądaniem tury i zachowuje ostatnią grupę rund.
 */
const COMPACT_ENV = { DANACO_CONTEXT_AUTO_COMPACT_WINDOW: "100000", DANACO_CONTEXT_AUTO_COMPACT_PCT: "50", DANACO_ENGINE_COMPACT_PROMPT: COMPACT_PROMPT };

let session: PipelineSession | undefined;

afterEach(async () => {
  await session?.close();
  session = undefined;
});

/** Katalog kont i księga bramy leżą w katalogu sesji potoku, więc liczby dotyczą tylko tej sesji. */
function start(script: Script, env: Record<string, string> = {}): Promise<PipelineSession> {
  return startPipelineSession(script, env);
}

function text(reply: string, usage?: StubUsage): StubReply {
  return { kind: "stream", blocks: [{ type: "text", text: reply }], ...(usage !== undefined ? { startUsage: usage } : {}) };
}

function usage(input: number, read: number, creation: number): StubUsage {
  return { input_tokens: input, output_tokens: 1, cache_read_input_tokens: read, cache_creation_input_tokens: creation };
}

function events(type: string): Row[] {
  return session!.journal().filter((event) => event["type"] === type);
}

function payloads(type: string): Row[] {
  return events(type).map((event) => event["payload"] as Row);
}

function messageMarkers(request: RecordedRequest): number[] {
  return cacheMarkers(request.body)
    .filter((marker) => marker.where === "messages")
    .map((marker) => marker.index);
}

/** Treść bez znaczników cache: porównanie prefiksu bajt w bajt, jak przy kluczu cache dostawcy. */
function stripped(value: unknown): string {
  return canonicalJson(JSON.parse(JSON.stringify(value), (key, item: unknown) => (key === "cache_control" ? undefined : item)));
}

/** Prefiks kompaktacji jest wspólny z turą, gdy system, narzędzia i wiadomości tury są identyczne. */
function sharesPrefix(turn: RecordedRequest, compaction: RecordedRequest): boolean {
  const turnMessages = turn.body["messages"] as unknown[];
  const prefix = (compaction.body["messages"] as unknown[]).slice(0, turnMessages.length);
  return (
    stripped(turn.body["system"]) === stripped(compaction.body["system"]) &&
    stripped(turn.body["tools"]) === stripped(compaction.body["tools"]) &&
    stripped(turnMessages) === stripped(prefix)
  );
}

async function send(message: string): Promise<string> {
  const result = await session!.engine.send(message, {}, new AbortController().signal);
  return result.end;
}

/** Sesja otwarta w procesie jest zablokowana, więc wznowienie następuje po jej zamknięciu. */
async function resume(): Promise<Engine> {
  await session!.engine.close("restart");
  return resumePipelineSession(session!);
}

function scopes(request: RecordedRequest): unknown[] {
  return cacheMarkers(request.body).flatMap((marker) => (marker.control["scope"] === undefined ? [] : [marker.control["scope"]]));
}

test("C resilience: 400 dotyczący cache_control w wątku głównym nie daje ponowienia ani degradacji, a kolejne żądanie ma znacznik końca promptu", async () => {
  session = await start((request) => (request.index === 1 ? { kind: "error", status: 400, message: CACHE_REJECTION } : undefined));
  await expect(session.engine.send("pierwsza wiadomość", {}, new AbortController().signal)).rejects.toThrow(/400/);
  expect(session.gateway.requests).toHaveLength(1);
  expect(messageMarkers(session.gateway.requests[0]!)).toEqual([0]);
  expect(await send("druga wiadomość")).toBe("completed");
  expect(await send("trzecia wiadomość")).toBe("completed");
  const [, second, third] = session.gateway.requests;
  expect(messageMarkers(second!)).toEqual([(second!.body["messages"] as unknown[]).length - 1]);
  expect(messageMarkers(third!)).toEqual([(third!.body["messages"] as unknown[]).length - 1]);
  expect(payloads("cache.degraded")).toEqual([]);
  expect(payloads("cache.settled").map((event) => (event["tail"] as Row)["reason"])).not.toContain("no_message_markers");
});

test("C resilience: 400 bez cache_control nie daje ponowienia, a znacznik końca promptu zostaje", async () => {
  session = await start((request) =>
    request.index === 1 ? { kind: "error", status: 400, message: "max_tokens: value exceeds the model limit" } : undefined,
  );
  await expect(session.engine.send("wiadomość", {}, new AbortController().signal)).rejects.toThrow(/400/);
  expect(session.gateway.requests).toHaveLength(1);
  expect(await send("następna wiadomość")).toBe("completed");
  expect(messageMarkers(session.gateway.requests[1]!).length).toBe(1);
});

test("C resilience: po 400 dotyczącym cache_control wznowiona sesja ma znacznik końca promptu, a dawny zapis endMark w dzienniku jest pomijany", async () => {
  session = await start((request) => (request.index === 1 ? { kind: "error", status: 400, message: CACHE_REJECTION } : undefined));
  await expect(session.engine.send("pierwsza wiadomość", {}, new AbortController().signal)).rejects.toThrow(/400/);
  expect(await send("druga wiadomość")).toBe("completed");
  const journal = join(session.engine.session.dir, "events.jsonl");
  const legacy = { seq: 9000, logicalTs: 1, wallTs: 1, sessionId: session.engine.session.id, type: "cache.degraded", actor: "system", payload: { requestId: "req-old", action: "retry-succeeded", state: { endMark: "spent", apiSystemDemoted: false, apiSystemUnsupported: false, scopeRefused: false } } };
  appendFileSync(journal, JSON.stringify(legacy) + "\n");
  const resumed = await resume();
  try {
    expect((await resumed.send("po wznowieniu", {}, new AbortController().signal)).end).toBe("completed");
  } finally {
    await resumed.close("resume test finished");
  }
  const after = session.gateway.requests.at(-1)!;
  expect(session.gateway.requests).toHaveLength(3);
  expect(messageMarkers(after)).toEqual([(after.body["messages"] as unknown[]).length - 1]);
});

test("C resilience: odmowa 400 bety zasięgu daje jedno ponowienie bez scope i bez bety, a odmowa obowiązuje do końca rozmowy, także po wznowieniu", async () => {
  session = await start((request) => (request.index === 1 ? { kind: "error", status: 400, message: SCOPE_REJECTION } : undefined));
  expect(await send("pierwsza wiadomość")).toBe("completed");
  const [refused, retried] = session.gateway.requests;
  expect(betasOf(refused!)).toContain(SCOPE_BETA);
  expect(scopes(refused!)).toEqual(["global"]);
  expect(betasOf(retried!)).not.toContain(SCOPE_BETA);
  expect(scopes(retried!)).toEqual([]);
  expect(cacheMarkers(retried!.body).filter((marker) => marker.where === "system").length).toBe(cacheMarkers(refused!.body).filter((marker) => marker.where === "system").length);
  expect(messageMarkers(retried!)).toEqual([0]);
  expect(await send("druga wiadomość")).toBe("completed");
  const resumed = await resume();
  try {
    expect((await resumed.send("po wznowieniu", {}, new AbortController().signal)).end).toBe("completed");
  } finally {
    await resumed.close("resume test finished");
  }
  expect(session.gateway.requests).toHaveLength(4);
  for (const request of session.gateway.requests.slice(1)) {
    expect(betasOf(request)).not.toContain(SCOPE_BETA);
    expect(scopes(request)).toEqual([]);
  }
  const degraded = payloads("cache.degraded");
  expect(degraded.map((event) => event["action"])).toEqual(["retry:beta-rejected:prompt_caching_scope"]);
  expect(degraded[0]!).toEqual({ requestId: "req-1", action: "retry:beta-rejected:prompt_caching_scope", state: { apiSystemDemoted: false, apiSystemUnsupported: false, scopeRefused: true } });
});

test("C resilience: usage z klatek message_start i message_delta jest scalane maksimum i normalizowane jedną funkcją w dzienniku i księdze bramy", async () => {
  session = await start(() => ({
    kind: "stream",
    blocks: [{ type: "text", text: "gotowe" }],
    startUsage: { input_tokens: 40, output_tokens: 1, cache_read_input_tokens: 3000, cache_creation: { ephemeral_1h_input_tokens: 500 } },
    deltaUsage: { output_tokens: 7, cache_read_input_tokens: 0 },
  }));
  expect(await send("wiadomość")).toBe("completed");
  const settled = payloads("usage.settled");
  expect(settled).toHaveLength(1);
  const wire = settled[0]!["usage"] as Row;
  expect(wire).toMatchObject({
    input_tokens: 40,
    output_tokens: 7,
    cache_read_input_tokens: 3000,
    cache_creation_input_tokens: 500,
    cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 500 },
  });
  const normalized = payloads("cache.settled")[0]!["usage"] as Row;
  expect(normalized).toMatchObject({ inputTokens: 40, outputTokens: 7, cacheReadTokens: 3000, cacheCreationTokens: 500, cacheCreation1h: 500 });
  // Księga bramy liczy też żądania asystentów nadzorujących, które nie niosą tokenów cache.
  const model = session.engine.model;
  expect(session.gateway.requests).toHaveLength(1);
  const rows = Object.values(session.engine.gateway.ledger.dayModels()).flatMap((models) => (models[model] !== undefined ? [models[model]] : []));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ cache_read_input_tokens: 3000, cache_creation_input_tokens: 500 });
});

test("C resilience: księga cache klasyfikuje kolejne żądania jako cold, hit, miss z przyczyną i expected po kompaktacji", async () => {
  const replies: Record<number, StubReply> = {
    1: text("jeden", usage(100, 0, 30000)),
    2: text("dwa", usage(100, 30000, 200)),
    3: text("trzy", usage(100, 1000, 29500)),
    4: text("cztery", usage(100, 31000, 25000)),
    5: text("<summary>streszczenie rozmowy</summary>", usage(100, 31000, 0)),
    6: text("sześć", usage(2000, 25000, 1000)),
  };
  session = await start((request) => replies[request.index], COMPACT_ENV);
  await send("pierwsza");
  await send("druga");
  const removed = (session.gateway.requests[1]!.body["tools"] as Row[]).at(-1)!["name"] as string;
  expect(session.engine.tools.unregister(removed)).toBe(true);
  await send("trzecia");
  await send("czwarta");
  await send("piąta");
  expect(session.gateway.requests).toHaveLength(6);
  const settled = payloads("cache.settled");
  const main = settled.filter((event) => event["lane"] === "main");
  expect(main.map((event) => event["outcome"])).toEqual(["cold", "hit", "miss", "hit", "expected"]);
  expect((main[2]!["attribution"] as Row)["causes"]).toEqual(["tools_changed"]);
  expect((main[2]!["attribution"] as Row)["toolsRemoved"]).toBe(1);
  expect(main[4]!["attribution"]).toBeUndefined();
  expect((main[4]!["summary"] as Row)["misses"]).toBe(1);
  expect((main[4]!["summary"] as Row)["expectedRebuilds"]).toBe(1);
  expect(settled.map((event) => event["lane"])).toEqual(["main", "main", "main", "main", "compact", "main"]);
  expect(payloads("cache.compact")).toEqual([{ mode: "shared" }]);
});

test("C resilience: kompakcja wysyła prefiks identyczny z turą (system, tools, messages) i trafia w cache tury", async () => {
  session = await start((request) => {
    if (request.index === 2) return text("duża odpowiedź", usage(100, 20000, 40000));
    if (request.index !== 3) return undefined;
    const hit = sharesPrefix(session!.gateway.requests[1]!, request);
    return text("<summary>streszczenie rozmowy</summary>", usage(100, hit ? 60000 : 0, hit ? 0 : 60000));
  }, COMPACT_ENV);
  await send("pierwsza");
  await send("druga");
  await send("trzecia");
  const [, turn, compaction, after] = session.gateway.requests;
  expect(session.gateway.requests).toHaveLength(4);
  expect(sharesPrefix(turn!, compaction!)).toBe(true);
  const compactionMessages = compaction!.body["messages"] as Row[];
  expect(compactionMessages).toHaveLength((turn!.body["messages"] as unknown[]).length + 1);
  expect(JSON.stringify(compactionMessages.at(-1))).toContain(COMPACT_PROMPT);
  expect(messageMarkers(compaction!)).toEqual([compactionMessages.length - 2]);
  expect(payloads("cache.planned").map((event) => event["querySource"])).toContain("compact");
  const lanes = payloads("cache.settled").map((event) => [event["lane"], (event["usage"] as Row)["cacheReadTokens"], (event["tail"] as Row)["reason"]]);
  expect(lanes[2]).toEqual(["compact", 60000, "fork_tail_skip_cache_write"]);
  expect(payloads("usage.settled").map((event) => event["requestId"])).toEqual(payloads("cache.settled").map((event) => event["requestId"]));
  expect(payloads("usage.settled")).toHaveLength(4);
  expect(JSON.stringify((after!.body["messages"] as Row[])[0])).toContain("streszczenie rozmowy");
  expect(payloads("cache.compact")).toEqual([{ mode: "shared" }]);
});

test("C resilience: kompakcja wraca do żądania samodzielnego po błędzie i po odpowiedzi bez tekstu", async () => {
  session = await start((request) => {
    if (request.index === 2 || request.index === 5) return text("duża odpowiedź", usage(100, 20000, 40000));
    if (request.index === 3) return { kind: "error", status: 500, errorType: "api_error", message: "upstream failure" };
    if (request.index === 6) return { kind: "stream", blocks: [{ type: "tool_use", id: "tool-1", name: "Read", input: {} }], stop: "tool_use" };
    if (request.index === 4 || request.index === 7) return text("<summary>streszczenie samodzielne</summary>");
    return undefined;
  }, COMPACT_ENV);
  await send("pierwsza");
  await send("druga");
  await send("trzecia");
  const standalone = session.gateway.requests[3]!;
  expect(session.gateway.requests[2]!.body["tools"]).toBeDefined();
  expect(standalone.body["tools"]).toBeUndefined();
  expect(JSON.stringify((standalone.body["messages"] as Row[]).at(-1))).toContain(COMPACT_PROMPT);
  await send("czwarta");
  expect(session.gateway.requests).toHaveLength(8);
  expect(session.gateway.requests[6]!.body["tools"]).toBeUndefined();
  expect(payloads("cache.compact")).toEqual([
    { mode: "fallback", reason: "error" },
    { mode: "fallback", reason: "no_text_response" },
  ]);
});

test("C resilience: detektor pokrycia ostrzega po trzech żądaniach bez cache przy wejściu powyżej 20000 tokenów", async () => {
  session = await start(() => text("bez cache", usage(25000, 0, 0)));
  for (const message of ["jeden", "dwa", "trzy", "cztery"]) await send(message);
  const coverage = payloads("cache.coverage");
  expect(coverage).toHaveLength(1);
  expect(coverage[0]!["requestId"]).toBe(payloads("cache.settled")[2]!["requestId"]);
  expect(coverage[0]!["verdict"]).toMatchObject({ kind: "fire", consecutive: 3, inputTokens: 25000 });
  expect(payloads("cache.settled").map((event) => event["coverage"])).toEqual(["counted", "counted", "fire", "already_fired"]);
});
