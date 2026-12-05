// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/pipeline/placement.test.ts
// Responsibility:   Test potoku cache, grupa rozmieszczenia: sesja Code CLI wysyła żądania do zaślepki bramy, a test sprawdza bloki `system` z zasięgiem także przy narzędziach MCP, brak znacznika na definicjach narzędzi, kształt znacznika bez pola ttl przy 5m, znaczniki wiadomości w sesji wznowionej, limit czterech znaczników, przypięcie punktu rozwidlenia wyłącznie przy DANACO_CODE_CLI_CACHE_FORK_PIN i stabilność prefiksu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import { applyRequestPlan, resolveCacheKeys } from "@danaco-code-cli/engine/cache/index.ts";
import type { MessageCreateParams, MessageParam, ToolDefinition as WireTool } from "@danaco-code-cli/sdk/types.ts";
import type { ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { betasOf, cacheMarkers, quietHooks, startGatewayStub } from "./gateway-stub.ts";
import type { GatewayStub, RecordedRequest, Script } from "./gateway-stub.ts";

type Row = Record<string, unknown>;

const BOUNDARY = "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__";
const SCOPE_BETA = "prompt-caching-scope-2026-01-05";
const MODEL = "danaco-haiku-4-5";

interface Session {
  cwd: string;
  gateway: GatewayStub;
  engine: Awaited<ReturnType<typeof createEngine>>;
  send(text: string): Promise<void>;
  close(): Promise<void>;
}

interface SessionSetup {
  script?: Script;
  instructions?: string;
  history?: MessageParam[];
  env?: Record<string, string>;
}

const opened: Session[] = [];

afterEach(async () => {
  for (const session of opened.splice(0)) await session.close();
});

/** Zapis rozmowy w katalogu sesji; sesja wznowiona z niego dziedziczy historię. */
function writeTranscript(sessionsRoot: string, cwd: string, messages: MessageParam[]): string {
  const id = "placement-" + String(opened.length + 1);
  mkdirSync(join(sessionsRoot, id), { recursive: true });
  const transcript = { version: 1, sessionId: id, model: MODEL, cwd, savedAt: new Date().toISOString(), messages };
  writeFileSync(join(sessionsRoot, id, "history.json"), JSON.stringify(transcript), "utf8");
  return id;
}

async function openSession(setup: SessionSetup = {}): Promise<Session> {
  const root = mkdtempSync(join(tmpdir(), "danaco-cache-placement-"));
  const cwd = join(root, "project");
  const sessions = join(root, "sessions");
  mkdirSync(cwd, { recursive: true });
  if (setup.instructions !== undefined) writeFileSync(join(cwd, "DANACO.md"), setup.instructions, "utf8");
  const resume = setup.history === undefined ? undefined : writeTranscript(sessions, cwd, setup.history);
  const gateway = startGatewayStub(setup.script ?? (() => undefined));
  const env = {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: root,
    DANACO_CODE_CLI_CODE_CONFIG_DIR: join(root, ".danaco"),
    DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco",
    DANACO_CODE_CLI_ACCESS_KEY: "test-key",
    DANACO_CODE_CLI_CODE_API_URL: gateway.url,
    DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: sessions,
    DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "false",
    ...setup.env,
  };
  const engine = await createEngine({ env, cwd, permission: async () => ({ behavior: "allow" }), hooks: quietHooks(), ...(resume === undefined ? {} : { launch: { kind: "resume", target: { sessionId: resume }, fork: false, persist: true } }) });
  const session: Session = {
    cwd,
    gateway,
    engine,
    send: async (text) => {
      const result = await engine.send(text, {}, new AbortController().signal);
      expect(result.end).toBe("completed");
    },
    close: async () => {
      await engine.close("placement test finished");
      gateway.stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
  opened.push(session);
  return session;
}

function systemOf(request: RecordedRequest): Row[] {
  return request.body["system"] as Row[];
}

function messagesOf(request: RecordedRequest): Row[] {
  return request.body["messages"] as Row[];
}

function markersAt(request: RecordedRequest, where: string): number[] {
  return cacheMarkers(request.body)
    .filter((marker) => marker.where === where)
    .map((marker) => marker.index);
}

/** Funkcja dotyczy: treść bez znaczników `cache_control`, do porównania prefiksów między żądaniami. */
function withoutControls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutControls);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value as Row).filter(([key]) => key !== "cache_control").map(([key, item]) => [key, withoutControls(item)]));
}

function blockMarked(message: Row): boolean {
  return (message["content"] as Row[]).some((block) => block["cache_control"] !== undefined);
}

/** Konto z kluczem API: TTL 5m, więc żaden znacznik nie niesie pola ttl (pierwowzór: `Ste`). */
function expectMarkerShapes(request: RecordedRequest): void {
  const markers = cacheMarkers(request.body);
  expect(markers.length).toBeLessThanOrEqual(4);
  expect(markersAt(request, "tools")).toEqual([]);
  for (const marker of markers) {
    expect(marker.control["type"]).toBe("ephemeral");
    expect(marker.control["ttl"]).toBeUndefined();
    expect(Object.keys(marker.control).filter((key) => key !== "type" && key !== "scope")).toEqual([]);
    if (marker.control["scope"] !== undefined) expect(marker.control["scope"]).toBe("global");
  }
}

/** Stała dotyczy: dziedziczona rozmowa: asystent z blokiem thinking na końcu, pusta wiadomość i odpowiedź z białym znakiem. */
const THINKING_HISTORY: MessageParam[] = [
  { role: "user", content: "pierwsze zadanie" },
  { role: "assistant", content: [{ type: "thinking", thinking: "plan", signature: "sig-1" }, { type: "text", text: "zrobione" }] },
  { role: "user", content: "drugie zadanie" },
  { role: "assistant", content: [{ type: "text", text: "częściowo" }, { type: "thinking", thinking: "dalej", signature: "sig-2" }] },
];

const EMPTY_HISTORY: MessageParam[] = [
  { role: "user", content: "zadanie" },
  { role: "assistant", content: [{ type: "text", text: "wynik" }] },
  { role: "user", content: [{ type: "text", text: "" }] },
  { role: "assistant", content: [{ type: "text", text: "uwaga" }, { type: "text", text: "   " }] },
];

test("B placement: system jako bloki statyczne scope global, dynamiczne i segmenty instrukcji bez scope, wykaz narzędzi natywnych przed granicą", async () => {
  const session = await openSession({ instructions: "Zawsze uruchamiaj testy." });
  await session.send("pierwsza wiadomość");
  const request = session.gateway.requests[0]!;
  const system = systemOf(request);
  const staticIndex = system.findIndex((block) => (block["text"] as string).includes("Narzędzia wbudowane:"));
  const dynamicIndex = system.findIndex((block) => (block["text"] as string).startsWith("Working directory: " + session.cwd));
  const instructionsIndex = system.findIndex((block) => (block["text"] as string).startsWith("Project instructions:"));
  const instructions = system.slice(instructionsIndex);
  expect(staticIndex).toBeGreaterThanOrEqual(0);
  expect(dynamicIndex).toBe(staticIndex + 1);
  expect(instructionsIndex).toBe(dynamicIndex + 1);
  expect(system[staticIndex]!["cache_control"]).toEqual({ type: "ephemeral", scope: "global" });
  expect(system[staticIndex]!["text"] as string).not.toContain("Working directory:");
  expect(system[dynamicIndex]!["cache_control"]).toEqual({ type: "ephemeral" });
  for (const block of instructions) expect(block["cache_control"]).toBeUndefined();
  expect(system[instructionsIndex]!["text"] as string).toContain("Zawsze uruchamiaj testy.");
  expect(JSON.stringify(request.body)).not.toContain(BOUNDARY);
  expect(JSON.stringify(request.body)).not.toContain("__INSTRUCTIONS_SEGMENT_BOUNDARY__");
  expect(betasOf(request).filter((beta) => beta === SCOPE_BETA)).toHaveLength(1);
  expectMarkerShapes(request);
  expect(cacheMarkers(request.body).map((marker) => marker.where)).toEqual(["system", "system", "messages"]);
  expect((request.body["tools"] as Row[]).length).toBeGreaterThan(0);
});

test("B placement: zmiana DANACO.md i katalogu roboczego nie zmienia bajtów narzędzi ani bloku statycznego", async () => {
  const first = await openSession({ instructions: "Reguła A." });
  const second = await openSession({ instructions: "Reguła B, inna treść." });
  await first.send("wiadomość");
  await second.send("wiadomość");
  const [left, right] = [first.gateway.requests[0]!, second.gateway.requests[0]!];
  const staticOf = (request: RecordedRequest): Row => systemOf(request).find((block) => (block["cache_control"] as Row | undefined)?.["scope"] === "global")!;
  expect(JSON.stringify(staticOf(left))).toBe(JSON.stringify(staticOf(right)));
  expect(JSON.stringify(left.body["tools"])).toBe(JSON.stringify(right.body["tools"]));
  expect(first.cwd).not.toBe(second.cwd);
  expect(JSON.stringify(systemOf(left).at(-1))).not.toBe(JSON.stringify(systemOf(right).at(-1)));
});

test("B placement: prefiks żądania jest stabilny między turami, a znacznik wiadomości przechodzi na ostatnią wiadomość", async () => {
  const session = await openSession({ instructions: "Reguła." });
  await session.send("pierwsza");
  await session.send("druga");
  await session.send("trzecia");
  const requests = session.gateway.requests;
  expect(requests).toHaveLength(3);
  for (const [index, request] of requests.entries()) {
    expectMarkerShapes(request);
    expect(JSON.stringify(request.body["system"])).toBe(JSON.stringify(requests[0]!.body["system"]));
    expect(JSON.stringify(request.body["tools"])).toBe(JSON.stringify(requests[0]!.body["tools"]));
    expect(markersAt(request, "messages")).toEqual([index * 2]);
    if (index === 0) continue;
    const previous = withoutControls(messagesOf(requests[index - 1]!)) as Row[];
    expect(JSON.stringify((withoutControls(messagesOf(request)) as Row[]).slice(0, previous.length))).toBe(JSON.stringify(previous));
  }
});

test("B placement: wznowiona sesja bez DANACO_CODE_CLI_CACHE_FORK_PIN ma wyłącznie znacznik ostatniej wiadomości, a odpowiedź zakończona blokiem thinking go nie niesie", async () => {
  const session = await openSession({ history: THINKING_HISTORY });
  await session.send("trzecie zadanie");
  await session.send("czwarte zadanie");
  const [first, second] = session.gateway.requests;
  expect(markersAt(first!, "messages")).toEqual([4]);
  expect(blockMarked(messagesOf(first!)[3]!)).toBe(false);
  expect(markersAt(second!, "messages")).toEqual([6]);
  for (const request of [first!, second!]) {
    expectMarkerShapes(request);
    expect(cacheMarkers(request.body)).toHaveLength(3);
    expect(markersAt(request, "system")).toHaveLength(2);
  }
});

test("B placement: DANACO_CODE_CLI_CACHE_FORK_PIN stawia drugi znacznik na przedostatniej wiadomości, która może go nieść", async () => {
  const session = await openSession({ history: THINKING_HISTORY, env: { DANACO_CODE_CLI_CACHE_FORK_PIN: "1" } });
  await session.send("trzecie zadanie");
  await session.send("czwarte zadanie");
  const [first, second] = session.gateway.requests;
  expect(markersAt(first!, "messages")).toEqual([2, 4]);
  expect(markersAt(second!, "messages")).toEqual([5, 6]);
  for (const request of [first!, second!]) {
    expectMarkerShapes(request);
    expect(cacheMarkers(request.body)).toHaveLength(4);
  }
});

test("B placement: pusta wiadomość dostaje tekst zastępczy ze znacznikiem, a odpowiedź zakończona białym znakiem jest pomijana", async () => {
  const session = await openSession({ history: EMPTY_HISTORY, env: { DANACO_CODE_CLI_CACHE_FORK_PIN: "1" } });
  await session.send("kolejne zadanie");
  const request = session.gateway.requests[0]!;
  const messages = messagesOf(request);
  expect(markersAt(request, "messages")).toEqual([2, 4]);
  expect(messages[2]!["content"]).toEqual([{ type: "text", text: "(no content)", cache_control: { type: "ephemeral" } }]);
  expect(blockMarked(messages[3]!)).toBe(false);
  expectMarkerShapes(request);
});

test("B placement: narzędzie serwera MCP nie wyłącza zasięgu global ani bety zasięgu, gdy prompt ma marker granicy", async () => {
  const session = await openSession();
  const probe: ToolDefinition = {
    name: "mcp__probe__echo",
    description: "Echo.",
    inputSchema: { type: "object", properties: {} },
    sideEffects: "read",
    run: async () => {
      throw new Error("not called");
    },
  };
  session.engine.tools.register(probe);
  await session.send("wiadomość");
  const request = session.gateway.requests[0]!;
  expect((request.body["tools"] as Row[]).some((tool) => tool["name"] === "mcp__probe__echo")).toBe(true);
  const marked = systemOf(request).filter((block) => block["cache_control"] !== undefined);
  expect(marked.map((block) => block["cache_control"])).toEqual([{ type: "ephemeral", scope: "global" }, { type: "ephemeral" }]);
  expect(marked[1]!["text"] as string).toContain("Working directory:");
  expect(betasOf(request).filter((beta) => beta === SCOPE_BETA)).toHaveLength(1);
  expect(JSON.stringify(request.body)).not.toContain(BOUNDARY);
  expectMarkerShapes(request);
});

test("B placement: żądanie kompaktacji przechodzi przez plan cache bez markera granicy na drucie", async () => {
  const script: Script = (request) =>
    request.index === 1
      ? { kind: "stream", blocks: [{ type: "text", text: "odpowiedź" }], startUsage: { input_tokens: 5000, output_tokens: 1 } }
      : { kind: "stream", blocks: [{ type: "text", text: request.index === 2 ? "<summary>streszczenie</summary>" : "dalej" }] };
  // Stała dotyczy: okno ze zmiennej i próg 80 tokenów: kompakcja przed drugim żądaniem tury.
  const session = await openSession({ script, env: { DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_WINDOW: "100000", DANACO_CODE_CLI_CONTEXT_AUTO_COMPACT_PCT: "0.1" } });
  await session.send("wiadomość");
  await session.send("druga");
  const requests = session.gateway.requests;
  expect(requests).toHaveLength(3);
  for (const request of requests) {
    expect(JSON.stringify(request.body)).not.toContain(BOUNDARY);
    expect(markersAt(request, "system")).toHaveLength(2);
    expectMarkerShapes(request);
  }
});

/** Funkcja dotyczy: parametry jak z pętli: napis systemu z markerem granicy i narzędzie z odroczonym ładowaniem na końcu. */
function loopParams(): MessageCreateParams {
  const history: MessageParam[] = [...THINKING_HISTORY.slice(0, 3), { role: "assistant", content: "odpowiedź" }, { role: "user", content: "dalej" }];
  const tools = [
    { name: "Read", input_schema: { type: "object" } },
    { name: "Write", input_schema: { type: "object" } },
    { name: "Deferred", input_schema: { type: "object" }, defer_loading: true },
  ];
  return { model: MODEL, max_tokens: 100, system: "stała część\n" + BOUNDARY + "\nWorking directory: /w", messages: history, tools: tools as WireTool[] };
}

test("B placement: zaczep żądania nie stawia znacznika na definicjach narzędzi i przekazuje je bez zmian", () => {
  const params = loopParams();
  const planned = applyRequestPlan({ ...params, messages: params.messages.slice(-1) }, resolveCacheKeys({})).params;
  expect(planned.tools).toBe(params.tools);
  expect(cacheMarkers(planned as unknown as Row).map((marker) => marker.where)).toEqual(["system", "system", "messages"]);
});

test("B placement: przypięcie rozwidlenia działa tylko przy DANACO_CODE_CLI_CACHE_FORK_PIN, a znacznik żądania je wyłącza", () => {
  const params = loopParams();
  const where = (planned: MessageCreateParams): string[] => cacheMarkers(planned as unknown as Row).map((marker) => marker.where + ":" + String(marker.index));
  expect(where(applyRequestPlan(params, resolveCacheKeys({})).params)).toEqual(["system:0", "system:1", "messages:4"]);
  const keys = resolveCacheKeys({ DANACO_CODE_CLI_CACHE_FORK_PIN: "1" });
  expect(where(applyRequestPlan(params, keys).params)).toEqual(["system:0", "system:1", "messages:3", "messages:4"]);
  expect(where(applyRequestPlan(params, keys, { requestLevelMarker: true }).params)).toEqual(["system:0", "system:1", "messages:4"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
