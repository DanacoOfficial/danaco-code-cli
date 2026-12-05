// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/pipeline/gateway-stub.ts
// Responsibility:   Zaślepka bramy dla testów potoku cache: lokalny serwer HTTP rejestruje każde żądanie sesji (nagłówki, `system`, `messages`, `tools`, znaczniki `cache_control`) i odpowiada według scenariusza strumieniem SSE z polem `usage` albo błędem HTTP, na przykład 400 dotyczącym `cache_control`. Emulator cache liczy `usage` z oznaczonych prefiksów żądań, jak API.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import type { EngineHooks } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";

type Row = Record<string, unknown>;

interface StubUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null;
}

type StubBlock = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Row };

/** Odpowiedź strumieniowa; `deltaUsage` trafia do `message_delta`, `startUsage` do `message_start`. */
interface StreamReply {
  kind: "stream";
  blocks: StubBlock[];
  stop?: string;
  startUsage?: StubUsage;
  deltaUsage?: Partial<StubUsage>;
  headers?: Record<string, string>;
}

interface ErrorReply {
  kind: "error";
  status: number;
  errorType?: string;
  message: string;
  headers?: Record<string, string>;
}

type StubReply = StreamReply | ErrorReply;

/** Typ dotyczy: zarejestrowane żądanie: nagłówki małymi literami i treść JSON. */
interface RecordedRequest {
  index: number;
  path: string;
  headers: Record<string, string>;
  body: Row;
}

interface CacheMarker {
  where: "system" | "tools" | "messages" | "request";
  index: number;
  block: number;
  control: Row;
}

interface GatewayStub {
  url: string;
  requests: RecordedRequest[];
  stop(): void;
}

/** Scenariusz dostaje numer żądania (od 1) i jego treść; brak odpowiedzi oznacza krótki tekst końcowy. */
type Script = (request: RecordedRequest) => StubReply | undefined;

const DEFAULT_USAGE: StubUsage = { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

function sse(type: string, data: Row): string {
  return "event: " + type + "\ndata: " + JSON.stringify(data) + "\n\n";
}

function blockEvents(block: StubBlock, index: number): string[] {
  if (block.type === "text")
    return [
      sse("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } }),
      sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } }),
      sse("content_block_stop", { type: "content_block_stop", index }),
    ];
  return [
    sse("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } }),
    sse("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } }),
    sse("content_block_stop", { type: "content_block_stop", index }),
  ];
}

function streamResponse(reply: StreamReply, requestId: string): Response {
  const message = { id: "msg-" + requestId, type: "message", role: "assistant", model: "stub", content: [], stop_reason: null, stop_sequence: null, usage: reply.startUsage ?? DEFAULT_USAGE };
  const parts = [sse("message_start", { type: "message_start", message })];
  reply.blocks.forEach((block, index) => parts.push(...blockEvents(block, index)));
  const deltaUsage = { output_tokens: 1, ...reply.deltaUsage };
  parts.push(sse("message_delta", { type: "message_delta", delta: { stop_reason: reply.stop ?? "end_turn", stop_sequence: null }, usage: deltaUsage }));
  parts.push(sse("message_stop", { type: "message_stop" }));
  return new Response(parts.join(""), { headers: { "content-type": "text/event-stream", "request-id": requestId, ...reply.headers } });
}

function errorResponse(reply: ErrorReply, requestId: string): Response {
  const body = { type: "error", error: { type: reply.errorType ?? "invalid_request_error", message: reply.message } };
  return new Response(JSON.stringify(body), {
    status: reply.status,
    headers: { "content-type": "application/json", "request-id": requestId, "x-should-retry": "false", ...reply.headers },
  });
}

/** Asystenci nadzorujący sesję pytają ten sam serwer; ich żądania nie należą do scenariusza. */
function isSupervisor(body: Row): boolean {
  return JSON.stringify(body["system"] ?? "").includes("# Asystent ");
}

function lowerHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    out[name.toLowerCase()] = value;
  });
  return out;
}

function startGatewayStub(script: Script): GatewayStub {
  const requests: RecordedRequest[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as Row;
      if (isSupervisor(body)) return streamResponse({ kind: "stream", blocks: [{ type: "text", text: "ok" }] }, "req-supervisor");
      const recorded: RecordedRequest = { index: requests.length + 1, path: new URL(request.url).pathname, headers: lowerHeaders(request.headers), body };
      requests.push(recorded);
      const requestId = "req-" + String(recorded.index);
      const reply = script(recorded) ?? { kind: "stream", blocks: [{ type: "text", text: "done " + String(recorded.index) }] };
      return reply.kind === "error" ? errorResponse(reply, requestId) : streamResponse(reply, requestId);
    },
  });
  return { url: "http://127.0.0.1:" + String(server.port), requests, stop: () => server.stop(true) };
}

function blocksOf(content: unknown): Row[] {
  return Array.isArray(content) ? (content as Row[]) : [];
}

/** Funkcja dotyczy: wszystkie znaczniki `cache_control` żądania w kolejności: żądanie, narzędzia, system, wiadomości. */
function cacheMarkers(body: Row): CacheMarker[] {
  const markers: CacheMarker[] = [];
  if (body["cache_control"] !== undefined) markers.push({ where: "request", index: 0, block: 0, control: body["cache_control"] as Row });
  blocksOf(body["tools"]).forEach((tool, index) => {
    if (tool["cache_control"] !== undefined) markers.push({ where: "tools", index, block: 0, control: tool["cache_control"] as Row });
  });
  blocksOf(body["system"]).forEach((block, index) => {
    if (block["cache_control"] !== undefined) markers.push({ where: "system", index, block: 0, control: block["cache_control"] as Row });
  });
  blocksOf(body["messages"]).forEach((message, index) => {
    blocksOf(message["content"]).forEach((block, position) => {
      if (block["cache_control"] !== undefined) markers.push({ where: "messages", index, block: position, control: block["cache_control"] as Row });
    });
  });
  return markers;
}

function betasOf(request: RecordedRequest): string[] {
  const header = request.headers["anthropic-beta"] ?? "";
  return header === "" ? [] : header.split(",").map((beta) => beta.trim());
}

interface CacheItem {
  text: string;
  marked: boolean;
  ttl: string | undefined;
}

/**
 * Cache po stronie zaślepki liczony jak w API: znacznik zapisuje prefiks do swojej pozycji, a odczyt
 * to najdłuższy zapisany prefiks w oknie 20 bloków przed znacznikiem. Token to cztery znaki. Zapis
 * trafia do koszyka TTL ostatniego znacznika, bez pola zbiorczego `cache_creation_input_tokens`.
 */
class CacheEmulator {
  readonly reads: number[] = [];
  readonly #written = new Set<string>();

  usage(request: RecordedRequest): StubUsage {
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
    const last = marks.at(-1);
    const end = last === undefined ? 0 : tokens[last]!;
    for (const mark of marks) this.#written.add(keys[mark]!);
    this.reads.push(read);
    const bucket = last !== undefined && items[last]!.ttl === "1h" ? "ephemeral_1h_input_tokens" : "ephemeral_5m_input_tokens";
    return { input_tokens: Math.max(0, (tokens.at(-1) ?? 0) - end), output_tokens: 1, cache_read_input_tokens: read, cache_creation: { [bucket]: Math.max(0, end - read) } };
  }

  reply(request: RecordedRequest, text: string): StreamReply {
    return { kind: "stream", blocks: [{ type: "text", text }], startUsage: this.usage(request) };
  }

  static items(body: Row): CacheItem[] {
    const strip = (value: unknown): string => JSON.stringify(value, (key, item: unknown) => (key === "cache_control" ? undefined : item));
    const blocks = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : typeof value === "string" ? [{ type: "text", text: value }] : []);
    const items = [...blocks(body["tools"]), ...blocks(body["system"]), ...blocks(body["messages"]).flatMap((message) => blocks(message["content"]))];
    const marked = items.map((item): CacheItem => ({ text: strip(item), marked: item["cache_control"] !== undefined, ttl: (item["cache_control"] as Row | undefined)?.["ttl"] as string | undefined }));
    const request = body["cache_control"] as Row | undefined;
    if (request !== undefined && marked.length > 0) marked[marked.length - 1] = { ...marked[marked.length - 1]!, marked: true, ttl: request["ttl"] as string | undefined };
    return marked;
  }
}

/** Hooki bez działań, aby test potoku nie zależał od hooków Danaco. */
function quietHooks(): EngineHooks {
  const hooks = {
    delivered: async () => [],
    registry: {},
    bind: () => {},
    run: async () => ({ notices: [], contexts: [], action: "allow" }),
    prompt: async (text: string) => ({ blocked: false, content: text }),
    wrapExecute: (execute: unknown) => execute,
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

interface PipelineSession {
  dir: string;
  env: Record<string, string>;
  gateway: GatewayStub;
  engine: Awaited<ReturnType<typeof createEngine>>;
  journal(): Row[];
  close(): Promise<void>;
}

/**
 * Sesja Code CLI złożona przez `createEngine` z kontem API wskazującym zaślepkę bramy; katalog kont leży
 * w katalogu sesji, a `prepare` przygotowuje ten katalog (na przykład `DANACO.md`) przed startem sesji.
 * `querySource` podaje źródło wątku głównego jak tryb usługi (`sdk`).
 */
async function startPipelineSession(script: Script, env: Record<string, string> = {}, prepare?: (dir: string) => void, querySource?: string): Promise<PipelineSession> {
  const dir = mkdtempSync(join(tmpdir(), "danaco-cache-pipeline-"));
  prepare?.(dir);
  const gateway = startGatewayStub(script);
  const base = {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: dir,
    DANACO_CODE_CLI_CODE_CONFIG_DIR: join(dir, ".danaco"),
    DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco",
    DANACO_CODE_CLI_ACCESS_KEY: "test-key",
    DANACO_CODE_CLI_CODE_API_URL: gateway.url,
    DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: join(dir, "sessions"),
    // Wyciąg pamięci po turze dokłada żądania w tle, które zmieniałyby liczbę żądań i księgę cache.
    DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "false",
  };
  const merged = { ...base, ...env };
  const engine = await createEngine({ env: merged, cwd: dir, permission: async () => ({ behavior: "allow" }), hooks: quietHooks(), ...(querySource !== undefined ? { querySource } : {}) });
  const journal = (): Row[] =>
    readFileSync(join(engine.session.dir, "events.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as Row);
  const close = async (): Promise<void> => {
    await engine.close("pipeline test finished");
    gateway.stop();
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, env: merged, gateway, engine, journal, close };
}

/** Druga sesja Code CLI wznawia sesję potoku w tym samym katalogu, z jej środowiskiem, uzupełnionym o `env`, i zaślepką bramy. */
function resumePipelineSession(session: PipelineSession, env: Record<string, string> = {}): Promise<Awaited<ReturnType<typeof createEngine>>> {
  const launch = { kind: "resume" as const, target: { sessionId: session.engine.session.id }, fork: false, persist: true };
  return createEngine({ env: { ...session.env, ...env }, cwd: session.dir, launch, permission: async () => ({ behavior: "allow" }), hooks: quietHooks() });
}

export { CacheEmulator, DEFAULT_USAGE, betasOf, cacheMarkers, quietHooks, resumePipelineSession, startGatewayStub, startPipelineSession };
export type { CacheMarker, ErrorReply, GatewayStub, PipelineSession, RecordedRequest, Script, StreamReply, StubBlock, StubReply, StubUsage };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
