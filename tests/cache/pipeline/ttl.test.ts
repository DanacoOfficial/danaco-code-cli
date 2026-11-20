// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test potoku cache, grupa A „ttl”: każda gałąź łańcucha wyboru TTL daje właściwy TTL znaczników
// w żądaniu wysłanym do zaślepki bramy, właściwe nagłówki beta i powód w zdarzeniu `cache.planned`;
// wariant evict_on_complete dla podagenta i jego wyłączenie po odrzuceniu 400.

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { betasOf, cacheMarkers, startPipelineSession } from "./gateway-stub.ts";
import type { PipelineSession, RecordedRequest, Script } from "./gateway-stub.ts";

type Row = Record<string, unknown>;

const ONE_HOUR_BETA = "extended-cache-ttl-2025-04-11";
const EVICT_BETA = "prompt-caching-evict-2026-05-12";
const SUBSCRIPTION = { DANACO_AUTH_TOKEN: "test-token", DANACO_AUTH_API_KEY: "" };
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

/** Tymczasowy katalog domowy z plikiem ustawień `danaco.settings.json`. */
function homeWithSettings(settings: Row): string {
  home = mkdtempSync(join(tmpdir(), "danaco-cache-ttl-home-"));
  mkdirSync(join(home, ".danaco"), { recursive: true });
  writeFileSync(join(home, ".danaco", "danaco.settings.json"), JSON.stringify(settings));
  return home;
}

test("A ttl: konto subskrypcyjne na źródle wątku głównego daje znaczniki ttl 1h i betę extended-cache-ttl-2025-04-11", async () => {
  const current = await run(SUBSCRIPTION);
  const request = current.gateway.requests[0]!;
  expect(ttlsOf(request, "system")).toEqual(["1h"]);
  expect(ttlsOf(request, "messages")).toEqual(["1h"]);
  expect(oneHourBetas(request)).toBe(1);
  expect(planned(current)[0]).toMatchObject({ querySource: "repl_main_thread", systemTtl: "1h", messagesTtl: "1h", reason: "subscriber", subscriber: true, usingOverage: false, evictOnComplete: false });
});

test("A ttl: konto z kluczem API daje 5m bez bety 1h", async () => {
  const current = await run({});
  const request = current.gateway.requests[0]!;
  expect(ttlsOf(request, "system")).toEqual(["5m"]);
  expect(ttlsOf(request, "messages")).toEqual(["5m"]);
  expect(oneHourBetas(request)).toBe(0);
  expect(planned(current)[0]).toMatchObject({ reason: "default", subscriber: false, systemTtl: "5m" });
});

test("A ttl: stan overage z nagłówków anthropic-ratelimit-unified-* przełącza kolejne żądanie na 5m", async () => {
  const current = await run(SUBSCRIPTION, 1, overageThenText);
  const [first, second] = current.gateway.requests;
  expect(ttlsOf(first!, "system")).toEqual(["1h"]);
  expect(ttlsOf(second!, "system")).toEqual(["5m"]);
  expect(ttlsOf(second!, "messages")).toEqual(["5m"]);
  expect(oneHourBetas(second!)).toBe(0);
  expect(planned(current)[1]).toMatchObject({ reason: "default", subscriber: true, usingOverage: true });
});

test("A ttl: DANACO_CACHE_TTL_FORCE_5M, zmienna TTL, ustawienie i podagent (DANACO_AGENT_NUMBER) dają powód zapisany w dzienniku", async () => {
  const cases: Array<{ env: Record<string, string>; ttl: string; reason: string; source?: string }> = [
    { env: { ...SUBSCRIPTION, DANACO_CACHE_TTL_FORCE_5M: "1" }, ttl: "5m", reason: "force_5m_env" },
    { env: { ...SUBSCRIPTION, DANACO_CACHE_TTL_MAIN: "5m" }, ttl: "5m", reason: "env" },
    { env: { DANACO_CACHE_TTL_MAIN: "1h" }, ttl: "1h", reason: "env" },
    { env: { ...SUBSCRIPTION, ...SUBAGENT }, ttl: "5m", reason: "default", source: "agent:7" },
    { env: { ...SUBAGENT, DANACO_CACHE_TTL_SUBAGENT: "1h" }, ttl: "1h", reason: "env", source: "agent:7" },
    { env: { ...SUBAGENT, DANACO_CACHE_AGENT_TTL: "1h" }, ttl: "1h", reason: "agent_frontmatter", source: "agent:7" },
    { env: { DANACO_CACHE_ENABLE_1H: "1" }, ttl: "1h", reason: "enable_1h_env" },
    { env: { ...SUBSCRIPTION, DANACO_CACHE_QUERY_SOURCE: "custom_source" }, ttl: "5m", reason: "default", source: "custom_source" },
    { env: { ...SUBSCRIPTION, DANACO_CACHE_QUERY_SOURCE: "custom_source", DANACO_CACHE_ONE_HOUR_SOURCES: "custom*" }, ttl: "1h", reason: "subscriber", source: "custom_source" },
  ];
  for (const item of cases) {
    const current = await run(item.env);
    const request = current.gateway.requests[0]!;
    expect({ env: item.env, system: ttlsOf(request, "system"), messages: ttlsOf(request, "messages"), betas: oneHourBetas(request) }).toEqual({
      env: item.env,
      system: [item.ttl],
      messages: [item.ttl],
      betas: item.ttl === "1h" ? 1 : 0,
    });
    expect(planned(current)[0]).toMatchObject({ reason: item.reason, systemTtl: item.ttl, querySource: item.source ?? "repl_main_thread" });
    await current.close();
    session = undefined;
  }
});

test("A ttl: plik ustawień daje powód setting, a zmienna środowiska różna od pliku ma pierwszeństwo", async () => {
  const settingsHome = homeWithSettings({ CACHE: { TTL_MAIN: "1h" } });
  const fromFile = await run({ HOME: settingsHome });
  expect(ttlsOf(fromFile.gateway.requests[0]!, "system")).toEqual(["1h"]);
  expect(planned(fromFile)[0]).toMatchObject({ reason: "setting", systemTtl: "1h" });
  await fromFile.close();
  session = undefined;
  const merged = await run({ HOME: settingsHome, DANACO_CACHE_TTL_MAIN: "1h" });
  expect(planned(merged)[0]).toMatchObject({ reason: "setting", systemTtl: "1h" });
  await merged.close();
  session = undefined;
  const fromEnv = await run({ HOME: settingsHome, DANACO_CACHE_TTL_MAIN: "5m" });
  expect(ttlsOf(fromEnv.gateway.requests[0]!, "system")).toEqual(["5m"]);
  expect(planned(fromEnv)[0]).toMatchObject({ reason: "env", systemTtl: "5m" });
});

test("A ttl: TTL z definicji agenta 1h ustępuje stanowi overage, a DANACO_CACHE_TTL_MESSAGES=5m skraca wyłącznie wiadomości", async () => {
  const agent = await run({ ...SUBSCRIPTION, ...SUBAGENT, DANACO_CACHE_AGENT_TTL: "1h" }, 1, overageThenText);
  expect(planned(agent).map((payload) => payload["reason"])).toEqual(["agent_frontmatter", "default"]);
  expect(ttlsOf(agent.gateway.requests[1]!, "system")).toEqual(["5m"]);
  await agent.close();
  session = undefined;
  const messages = await run({ ...SUBSCRIPTION, DANACO_CACHE_TTL_MESSAGES: "5m" });
  const request = messages.gateway.requests[0]!;
  expect(ttlsOf(request, "system")).toEqual(["1h"]);
  expect(ttlsOf(request, "messages")).toEqual(["5m"]);
  expect(oneHourBetas(request)).toBe(1);
});

test("A ttl: model z rodziny w DANACO_CACHE_DISABLED_MODEL_FAMILIES wysyła żądanie bez znaczników i bet cache", async () => {
  const current = await run({ ...SUBSCRIPTION, ...SUBAGENT, DANACO_CACHE_SUBAGENT_EVICT: "1", DANACO_CACHE_DISABLED_MODEL_FAMILIES: "haiku" });
  const request = current.gateway.requests[0]!;
  expect(cacheMarkers(request.body)).toEqual([]);
  expect(betasOf(request).filter((beta) => beta === ONE_HOUR_BETA || beta === EVICT_BETA)).toEqual([]);
  expect(planned(current)[0]).toMatchObject({ reason: "caching_disabled", evictOnComplete: false });
});

test("A ttl: podagent z włączonym evict_on_complete wysyła znacznik żądania i betę prompt-caching-evict-2026-05-12", async () => {
  const current = await run({ ...SUBSCRIPTION, ...SUBAGENT, DANACO_CACHE_SUBAGENT_EVICT: "1", DANACO_CACHE_TTL_SUBAGENT: "1h" });
  const request = current.gateway.requests[0]!;
  expect(request.body["cache_control"]).toEqual({ type: "ephemeral", ttl: "1h", evict_on_complete: true });
  expect(betasOf(request)).toContain(EVICT_BETA);
  expect(oneHourBetas(request)).toBe(1);
  expect(cacheMarkers(request.body).length).toBeLessThanOrEqual(4);
  expect(planned(current)[0]).toMatchObject({ evictOnComplete: true, querySource: "agent:7" });
  await current.close();
  session = undefined;
  for (const env of [{ DANACO_CACHE_SUBAGENT_EVICT: "1" }, { ...SUBAGENT }]) {
    const other = await run(env);
    const plain = other.gateway.requests[0]!;
    expect(plain.body["cache_control"]).toBeUndefined();
    expect(betasOf(plain)).not.toContain(EVICT_BETA);
    await other.close();
    session = undefined;
  }
});

test("A ttl: odrzucenie 400 wariantu evict_on_complete daje jedno ponowienie bez znacznika żądania i bety, także w kolejnych turach", async () => {
  const current = await run({ ...SUBAGENT, DANACO_CACHE_SUBAGENT_EVICT: "1" }, 2, (request) =>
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
