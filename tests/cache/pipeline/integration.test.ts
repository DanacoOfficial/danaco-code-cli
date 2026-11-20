// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Test całościowy potoku cache: rozmowa Code CLI z narzędziem, wznowieniem, kompakcją i odmową 400
// bety zasięgu na zaślepce bramy, która liczy cache z oznaczonych prefiksów jak API. Sprawdza TTL i
// nagłówki, znaczniki (bez znacznika narzędzi i bez przypięcia rozwidlenia), bloki systemu z granicą,
// ponowienie, usage, księgę i panel.

import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson } from "../../../src/cache/miss-diagnosis.ts";
import { SCOPE_BETA } from "../../../src/cache/request-hook.ts";
import { createBuiltinRegistry } from "../../../src/commands/index.ts";
import type { Engine } from "../../../src/engine/index.ts";
import { runSlash } from "../../../src/launcher/slash.ts";
import { CacheEmulator, betasOf, cacheMarkers, resumePipelineSession, startPipelineSession } from "./gateway-stub.ts";
import type { PipelineSession, RecordedRequest, StubBlock, StubReply, StubUsage } from "./gateway-stub.ts";

type Row = Record<string, unknown>;

const ONE_HOUR_BETA = "extended-cache-ttl-2025-04-11";
const BOUNDARY = "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__";
const COMPACT_PROMPT = "Streść dotychczasową rozmowę.";
const INSTRUCTIONS = "Zasady projektu: odpowiadaj krótko.";
const REFUSED = "odmowa 400";
const REJECTION = "Unexpected value(s) `" + SCOPE_BETA + "` for the `anthropic-beta` header. Please consult our documentation.";
const ENV = { DANACO_AUTH_TOKEN: "test-token", DANACO_AUTH_API_KEY: "", DANACO_ENGINE_COMPACT_PROMPT: COMPACT_PROMPT };
// Sesja wznowiona ma próg autokompakcji 50 000 tokenów (62,5% okna efektywnego 80 000 z okna 100 000 ze
// zmiennej): długa druga wiadomość daje kompakcję przed pierwszym żądaniem po wznowieniu.
const COMPACTING = { DANACO_CONTEXT_AUTO_COMPACT_WINDOW: "100000", DANACO_CONTEXT_AUTO_COMPACT_PCT: "62.5" };

/** Odpowiedź zaślepki: indeks żądania i usage z emulatora; odmowa 400 nie ma usage. */
interface Answer {
  index: number;
  usage: StubUsage | undefined;
}

let session: PipelineSession | undefined;
let resumed: Engine | undefined;

afterEach(async () => {
  await resumed?.close("pipeline test finished");
  resumed = undefined;
  await session?.close();
  session = undefined;
});

function lastText(request: RecordedRequest): string {
  const content = (request.body["messages"] as Row[]).at(-1)?.["content"];
  if (typeof content === "string") return content;
  return (content as Row[]).map((block) => (typeof block["text"] === "string" ? block["text"] : "")).join("");
}

/** Narzędzie Read w pierwszej turze, streszczenie dla kompaktacji i jedna odmowa 400 bety zasięgu wiadomości „odmowa 400”. */
function conversation(emulator: CacheEmulator, answers: Answer[], dir: () => string): (request: RecordedRequest) => StubReply {
  let refused = false;
  return (request) => {
    const text = lastText(request);
    if (text === REFUSED && !refused) {
      refused = true;
      answers.push({ index: request.index, usage: undefined });
      return { kind: "error", status: 400, message: REJECTION };
    }
    const usage = emulator.usage(request);
    answers.push({ index: request.index, usage });
    const tool = text.startsWith("narzędzie");
    const reply = text.includes(COMPACT_PROMPT) ? "<summary>streszczenie rozmowy</summary>" : "odpowiedź " + String(request.index);
    const blocks: StubBlock[] = tool ? [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: join(dir(), "DANACO.md") } }] : [{ type: "text", text: reply }];
    return { kind: "stream", blocks, ...(tool ? { stop: "tool_use" } : {}), startUsage: usage, deltaUsage: { output_tokens: 5, cache_read_input_tokens: 0 } };
  };
}

function markersAt(request: RecordedRequest, where: string): number[] {
  return cacheMarkers(request.body)
    .filter((marker) => marker.where === where)
    .map((marker) => marker.index);
}

function lengthOf(request: RecordedRequest, field: "messages" | "tools"): number {
  return (request.body[field] as unknown[] | undefined)?.length ?? 0;
}

function stripped(value: unknown): string {
  return canonicalJson(JSON.parse(JSON.stringify(value), (key, item: unknown) => (key === "cache_control" ? undefined : item)));
}

function written(usage: StubUsage | undefined): number {
  return (usage?.cache_creation?.ephemeral_5m_input_tokens ?? 0) + (usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0);
}

/** Kształt drutu: znaczniki, TTL, zasięg, nagłówki bet i bloki systemu z granicą; zasięg znika po odmowie bety. */
function expectWire(request: RecordedRequest, dir: string, staticText: string, scoped: boolean): void {
  const markers = cacheMarkers(request.body);
  const ttls = markers.map((marker) => marker.control["ttl"]);
  expect(markers.length).toBeLessThanOrEqual(4);
  expect(markersAt(request, "tools")).toEqual([]);
  for (const marker of markers) expect(Object.keys(marker.control).filter((key) => key !== "type" && key !== "ttl" && key !== "scope")).toEqual([]);
  expect(new Set(ttls).size).toBe(1);
  expect(ttls).not.toContain("5m");
  expect(markers.filter((marker) => marker.control["scope"] !== undefined).map((marker) => [marker.where, marker.index, marker.control["scope"]])).toEqual(scoped ? [["system", 1, "global"]] : []);
  expect(betasOf(request).filter((beta) => beta === ONE_HOUR_BETA)).toHaveLength(ttls[0] === "1h" ? 1 : 0);
  expect(betasOf(request).filter((beta) => beta === SCOPE_BETA)).toHaveLength(scoped ? 1 : 0);
  expect(JSON.stringify(request.body)).not.toContain(BOUNDARY);
  const system = request.body["system"] as Row[];
  const instructions = system.slice(3);
  expect(system.length).toBeGreaterThanOrEqual(4);
  expect(system[0]!["cache_control"]).toBeUndefined();
  expect(system[1]!["text"]).toBe(staticText);
  expect(system[2]!["text"] as string).toStartWith("Working directory: " + dir);
  expect(system[2]!["cache_control"]).toEqual(ttls[0] === undefined ? { type: "ephemeral" } : { type: "ephemeral", ttl: ttls[0] });
  expect(system[3]!["text"] as string).toStartWith("Project instructions:");
  expect(instructions.map((block) => block["text"]).join("\n\n")).toContain(INSTRUCTIONS);
  for (const block of instructions) expect(block["cache_control"]).toBeUndefined();
}

function payloads(type: string): Row[] {
  return session!
    .journal()
    .filter((event) => event["type"] === type)
    .map((event) => event["payload"] as Row);
}

function lineValue(text: string, key: string): string | undefined {
  return text
    .split("\n")
    .find((line) => line.startsWith(key + ": "))
    ?.slice(key.length + 2);
}

test("potok cache: rozmowa z narzędziem, wznowieniem, kompakcją i odmową 400 bety zasięgu na zaślepce bramy", async () => {
  const emulator = new CacheEmulator();
  const answers: Answer[] = [];
  let dir = "";
  session = await startPipelineSession(conversation(emulator, answers, () => dir), ENV, (path) => {
    dir = path;
    writeFileSync(join(path, "DANACO.md"), INSTRUCTIONS + "\n");
  });
  const signal = new AbortController().signal;
  expect((await session.engine.send("narzędzie: przeczytaj DANACO.md", {}, signal)).end).toBe("completed");
  expect((await session.engine.send("druga wiadomość " + "t".repeat(240000), {}, signal)).end).toBe("completed");
  await session.engine.close("restart");
  resumed = await resumePipelineSession(session, COMPACTING);
  expect((await resumed.send("trzecia", {}, signal)).end).toBe("completed");
  expect((await resumed.send("czwarta " + "c".repeat(10000), {}, signal)).end).toBe("completed");
  expect((await resumed.send(REFUSED, {}, signal)).end).toBe("completed");

  const requests = session.gateway.requests;
  const find = (text: string): RecordedRequest[] => requests.filter((request) => lastText(request).startsWith(text));
  const [second] = find("druga");
  const [compaction] = requests.filter((request) => lastText(request).includes(COMPACT_PROMPT));
  const [third] = find("trzecia");
  const [fourth] = find("czwarta");
  const [refused, retried] = find(REFUSED);
  const before = requests.filter((request) => request.index < compaction!.index);
  expect(requests.at(-1)).toBe(retried!);
  expect(requests.map((request) => request.index)).toEqual(answers.map((answer) => answer.index));
  expect(before.at(-1)).toBe(second!);
  expect(third!.index).toBe(compaction!.index + 1);

  // Narzędzie: wynik wywołania i doręczenie z pracy w tle wchodzą do rozmowy przed drugą wiadomością.
  expect(before.some((request) => JSON.stringify(request.body["messages"]).includes('"tool_use_id":"toolu_1"'))).toBe(true);
  expect(before.some((request) => JSON.stringify(request.body["messages"]).includes("<task-notification>"))).toBe(true);

  // TTL, nagłówki i bloki systemu: blok stały z zasięgiem global ma te same bajty w każdym żądaniu.
  const staticText = (requests[0]!.body["system"] as Row[])[1]!["text"] as string;
  for (const request of requests) expectWire(request, dir, staticText, request !== retried);
  for (const request of requests) expect(cacheMarkers(request.body)[0]!.control["ttl"]).toBe(request === compaction ? undefined : "1h");
  const planned = payloads("cache.planned");
  expect(planned.filter((payload) => payload["querySource"] === "repl_main_thread").every((payload) => payload["reason"] === "subscriber" && payload["systemTtl"] === "1h")).toBe(true);
  expect(planned.filter((payload) => payload["querySource"] === "compact")).toEqual([expect.objectContaining({ systemTtl: "5m", reason: "default", subscriber: true })]);

  // Rozmieszczenie: znacznik końca na ostatniej wiadomości także po wznowieniu (bez przypięcia
  // rozwidlenia przy domyślnych flagach pierwowzoru) i cofnięty znacznik kompaktacji.
  for (const request of [...before, third!, fourth!, refused!, retried!]) expect(markersAt(request, "messages")).toEqual([lengthOf(request, "messages") - 1]);
  expect(markersAt(compaction!, "messages")).toEqual([lengthOf(compaction!, "messages") - 2]);
  expect(lengthOf(second!, "tools")).toBeGreaterThan(0);

  // Kompakcja po wznowieniu, przed żądaniem trzeciej wiadomości: prefiks wspólny z ostatnią turą
  // (system, narzędzia, wiadomości) czyta jej cache.
  expect(stripped(compaction!.body["system"])).toBe(stripped(second!.body["system"]));
  expect(stripped(compaction!.body["tools"])).toBe(stripped(second!.body["tools"]));
  expect(stripped((compaction!.body["messages"] as unknown[]).slice(0, lengthOf(second!, "messages")))).toBe(stripped(second!.body["messages"]));
  const usageOf = (request: RecordedRequest): StubUsage => answers.find((answer) => answer.index === request.index)!.usage!;
  const secondUsage = usageOf(second!);
  const compactionUsage = usageOf(compaction!);
  expect(compactionUsage.cache_read_input_tokens).toBe(secondUsage.cache_read_input_tokens! + written(secondUsage));
  expect(compactionUsage.cache_read_input_tokens! / (compactionUsage.input_tokens + compactionUsage.cache_read_input_tokens! + written(compactionUsage))).toBeGreaterThan(0.95);
  expect(payloads("cache.compact")).toEqual([{ mode: "shared" }]);

  // Odmowa 400 bety zasięgu: jedno ponowienie z tą samą treścią bez scope i bez bety, znacznik końca zostaje.
  expect(stripped(retried!.body)).toBe(stripped(refused!.body));
  expect(payloads("cache.degraded").map((payload) => payload["action"])).toEqual(["retry:beta-rejected:prompt_caching_scope"]);

  // Usage: klatki scalone maksimum, zapis policzony z koszyków TTL, jedna normalizacja w dzienniku.
  const answered = answers.filter((answer) => answer.usage !== undefined);
  const usages = payloads("usage.settled").map((payload) => payload["usage"] as Row);
  const settled = payloads("cache.settled");
  expect(usages).toHaveLength(answered.length);
  expect(settled).toHaveLength(answered.length);
  answered.forEach((answer, position) => {
    const stub = answer.usage!;
    expect(usages[position]).toMatchObject({ output_tokens: 5, cache_read_input_tokens: stub.cache_read_input_tokens, cache_creation_input_tokens: written(stub), cache_creation: { ephemeral_5m_input_tokens: stub.cache_creation?.ephemeral_5m_input_tokens ?? 0, ephemeral_1h_input_tokens: stub.cache_creation?.ephemeral_1h_input_tokens ?? 0 } });
    expect(settled[position]!["usage"]).toMatchObject({ inputTokens: stub.input_tokens, outputTokens: 5, cacheReadTokens: stub.cache_read_input_tokens, cacheCreationTokens: written(stub) });
  });

  // Księga: zimny start, trafienia, ciągłość po wznowieniu w torze kompakcji, oczekiwany spadek po niej.
  const lanes = settled.map((payload, position) => [answered[position]!.index, payload["lane"], payload["outcome"]]);
  const main = settled.filter((payload) => payload["lane"] === "main");
  const outcomeOf = (request: RecordedRequest): unknown => lanes.find(([index]) => index === request.index)?.[2];
  expect(outcomeOf(requests[0]!)).toBe("cold");
  for (const request of before.slice(1)) expect(outcomeOf(request)).toBe("hit");
  expect((settled[answered.findIndex((answer) => answer.index === second!.index)]!["summary"] as Row)["requests"]).toBe(before.length);
  expect(lanes.find(([index]) => index === compaction!.index)?.[1]).toBe("compact");
  expect(outcomeOf(third!)).toBe("expected");
  expect(outcomeOf(fourth!)).toBe("hit");
  expect(settled.find((payload) => payload["lane"] === "compact")!["tail"]).toMatchObject({ reason: "fork_tail_skip_cache_write" });
  expect(settled.at(-1)).toMatchObject({ lane: "main", outcome: "hit" });
  expect(settled.map((payload) => (payload["tail"] as Row)["reason"])).not.toContain("no_message_markers");

  // Panel /cache: liczby z dziennika, wynik ostatniego żądania z księgi i znaczniki ostatniego żądania.
  const outcome = await runSlash({ engine: resumed, registry: createBuiltinRegistry(), version: "1.1.0", cwd: dir }, "/cache");
  const text = outcome?.kind === "text" ? outcome.text : "";
  const reads = answered.reduce((sum, answer) => sum + (answer.usage!.cache_read_input_tokens ?? 0), 0);
  const writes = answered.reduce((sum, answer) => sum + written(answer.usage), 0);
  const writes1h = answered.reduce((sum, answer) => sum + (answer.usage!.cache_creation?.ephemeral_1h_input_tokens ?? 0), 0);
  expect(text.split("\n")[0]).toStartWith("Prompt cache (main): " + String(main.length) + " requests · ");
  expect(lineValue(text, "Żądania")).toBe(String(answered.length));
  expect(lineValue(text, "Odczyt")).toBe(String(reads));
  expect(lineValue(text, "Zapis")).toBe(String(writes) + " (1h: " + String(writes1h) + ")");
  expect(lineValue(text, "Wynik ostatniego żądania")).toBe(String(main.at(-1)!["outcome"]));
  expect(lineValue(text, "Wybór TTL")).toBe("1h (subscriber, repl_main_thread)");
  expect(lineValue(text, "Degradacja")).toBe("retry:beta-rejected:prompt_caching_scope → scopeRefused");
  expect(lineValue(text, "Kompaktacja")).toBe("shared");
  const last = cacheMarkers(retried!.body);
  expect(text).toContain("Znaczniki ostatniego żądania (" + String(last.length) + "):");
  for (const marker of last) expect(text).toContain("\n  " + marker.where + "[" + String(marker.index) + "] · " + String(marker.control["ttl"]));
});
