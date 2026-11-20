// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zaślepka bramy dla testów potoku pamięci i kompakcji: lokalny serwer HTTP rejestruje każde żądanie
// sesji i odpowiada według scenariusza strumieniem SSE z polem `usage` albo błędem HTTP, w tym
// `prompt is too long` i odrzuceniem `context_management`. Katalog domowy, projekt, sesje i pamięć
// automatyczna leżą w katalogu tymczasowym, a hooki są rejestrowane bez uruchamiania hooków Danaco.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createEngine } from "../../../src/engine/index.ts";
import type { EngineHooks } from "../../../src/hooks/engine-hooks.ts";
import type { DispatchResult, HookTarget } from "../../../src/hooks/types.ts";
import type { ViewModel } from "../../../src/view/index.ts";

type Row = Record<string, unknown>;

interface StubUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

type StubBlock = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Row };

/** Odpowiedź strumieniowa; `startUsage` trafia do `message_start`, `deltaUsage` do `message_delta`. */
interface StreamReply {
  kind: "stream";
  blocks: StubBlock[];
  stop?: string;
  startUsage?: StubUsage;
  deltaUsage?: Partial<StubUsage>;
}

interface ErrorReply {
  kind: "error";
  status: number;
  errorType?: string;
  message: string;
}

type StubReply = StreamReply | ErrorReply;

/** Zarejestrowane żądanie: numer od 1, ścieżka, nagłówki małymi literami i treść JSON. */
interface RecordedRequest {
  index: number;
  path: string;
  headers: Record<string, string>;
  body: Row;
}

/** Brak odpowiedzi scenariusza oznacza krótki tekst końcowy z domyślnym `usage`; obietnica wstrzymuje odpowiedź. */
type Script = (request: RecordedRequest) => StubReply | undefined | Promise<StubReply | undefined>;

interface GatewayStub {
  url: string;
  requests: RecordedRequest[];
  stop(): void;
}

/** Wywołanie `hooks.run` zarejestrowane przez zaślepkę hooków. */
interface HookCall {
  target: HookTarget;
  payload: Record<string, unknown>;
}

/** Scenariusz hooków: częściowy wynik łańcucha dla celu albo brak, gdy hook nie reaguje. */
type HookScript = (target: HookTarget, payload: Record<string, unknown>) => Partial<DispatchResult> | undefined;

/** Pliki względem katalogu projektu (`project`) i katalogu domowego (`home`). */
interface PipelineOptions {
  env?: Record<string, string>;
  project?: Record<string, string>;
  home?: Record<string, string>;
  hooks?: HookScript;
  emit?(view: ViewModel): void;
}

interface PipelineSession {
  root: string;
  cwd: string;
  home: string;
  memoryDir: string;
  gateway: GatewayStub;
  engine: Awaited<ReturnType<typeof createEngine>>;
  hookCalls: HookCall[];
  journal(): Row[];
  close(): Promise<void>;
}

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
  return new Response(parts.join(""), { headers: { "content-type": "text/event-stream", "request-id": requestId } });
}

function errorResponse(reply: ErrorReply, requestId: string): Response {
  const body = { type: "error", error: { type: reply.errorType ?? "invalid_request_error", message: reply.message } };
  return new Response(JSON.stringify(body), {
    status: reply.status,
    headers: { "content-type": "application/json", "request-id": requestId, "x-should-retry": "false" },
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
      const reply = (await script(recorded)) ?? { kind: "stream", blocks: [{ type: "text", text: "done " + String(recorded.index) }] };
      return reply.kind === "error" ? errorResponse(reply, requestId) : streamResponse(reply, requestId);
    },
  });
  return { url: "http://127.0.0.1:" + String(server.port), requests, stop: () => server.stop(true) };
}

/** Odpowiedź tekstowa, której `usage` daje zajętość kontekstu `tokens` liczoną jak w pierwowzorze. */
function replyWithUsage(text: string, tokens: number, cacheRead = 0): StreamReply {
  return {
    kind: "stream",
    blocks: [{ type: "text", text }],
    startUsage: { input_tokens: Math.max(0, tokens - cacheRead - 1), output_tokens: 1, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0 },
  };
}

/** Błąd 400 o treści rozpoznawanej przez wyrażenie pierwowzoru `prompt is too long … N tokens > M`. */
function promptTooLong(actual: number, limit: number): ErrorReply {
  return { kind: "error", status: 400, message: `prompt is too long: ${actual} tokens > ${limit} maximum` };
}

/** Odrzucenie strategii czyszczenia wyników narzędzi przez model (pierwowzór: YSn). */
function clearingRefused(model: string): ErrorReply {
  return { kind: "error", status: 400, message: `${model} does not support the clear_tool_uses_20250919 context management strategy` };
}

/** Odrzucenie pola `context_management` bez bety (pierwowzór: mapa Pat, beta context-management-2025-06-27). */
function contextManagementRejected(): ErrorReply {
  return { kind: "error", status: 400, message: "context_management: Extra inputs are not permitted" };
}

function blocksOf(content: unknown): Row[] {
  return Array.isArray(content) ? (content as Row[]) : [];
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return blocksOf(content)
    .map((block) => (typeof block["text"] === "string" ? block["text"] : typeof block["content"] === "string" ? block["content"] : ""))
    .join("\n");
}

/** Tekst promptu systemowego żądania niezależnie od postaci (napis albo bloki). */
function systemText(body: Row): string {
  return textOf(body["system"]);
}

function messagesOf(body: Row): Row[] {
  return blocksOf(body["messages"]);
}

/** Tekst ostatniej wiadomości użytkownika żądania. */
function lastUserText(body: Row): string {
  const last = messagesOf(body).findLast((message) => message["role"] === "user");
  return last === undefined ? "" : textOf(last["content"]);
}

function contextManagementOf(body: Row): Row | undefined {
  const value = body["context_management"];
  return value !== null && typeof value === "object" ? (value as Row) : undefined;
}

function betasOf(request: RecordedRequest): string[] {
  const header = request.headers["anthropic-beta"] ?? "";
  return header === "" ? [] : header.split(",").map((beta) => beta.trim());
}

function allowed(payload: Record<string, unknown>): DispatchResult {
  return { action: "allow", input: payload, views: [], contexts: [], notices: [], explicit: false };
}

/** Hooki bez hooków Danaco: każde `run` jest zapisywane, a wynik pochodzi ze scenariusza. */
function recordingHooks(calls: HookCall[], script: HookScript = () => undefined): EngineHooks {
  const hooks = {
    registry: {},
    bind: () => {},
    async run(target: HookTarget, payload: Record<string, unknown>) {
      calls.push({ target, payload });
      return { ...allowed(payload), ...script(target, payload) };
    },
    prompt: async (text: string) => ({ blocked: false, content: text }),
    wrapExecute: (execute: unknown) => execute,
    delivered: async () => [],
    permissionRequest: async () => undefined,
    variables: () => ({}),
    attachTranscript: () => {},
  };
  return hooks as unknown as EngineHooks;
}

function writeFiles(base: string, files: Record<string, string>): void {
  for (const [relative, content] of Object.entries(files)) {
    const path = join(base, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

function readJournal(dir: string): Row[] {
  return readFileSync(join(dir, "events.jsonl"), "utf8")
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Row);
}

/**
 * Sesja Code CLI złożona przez `createEngine` z kontem API wskazującym zaślepkę bramy. Zmienne
 * `HOME`, `DANACO_ENGINE_SESSIONS_ROOT` i `DANACO_MEMORY_DIR` wskazują katalogi tymczasowe.
 */
async function startPipelineSession(script: Script, options: PipelineOptions = {}): Promise<PipelineSession> {
  const root = mkdtempSync(join(tmpdir(), "danaco-memory-pipeline-"));
  const cwd = join(root, "project");
  const home = join(root, "home");
  const memoryDir = join(root, "memory");
  for (const dir of [cwd, home, memoryDir]) mkdirSync(dir, { recursive: true });
  writeFiles(cwd, options.project ?? {});
  writeFiles(home, options.home ?? {});
  const gateway = startGatewayStub(script);
  const env = {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: home,
    DANACO_AUTH_API_KEY: "test-key",
    DANACO_AUTH_API_URL: gateway.url,
    DANACO_ENGINE_SESSIONS_ROOT: join(root, "sessions"),
    DANACO_MEMORY_DIR: memoryDir,
    // Wyciąg pamięci po turze dokłada żądania w tle; włączają go jawnie testy pamięci automatycznej.
    DANACO_MEMORY_EXTRACT_ENABLED: "false",
    ...options.env,
  };
  const hookCalls: HookCall[] = [];
  const engine = await createEngine({ env, cwd, permission: async () => ({ behavior: "allow" }), hooks: recordingHooks(hookCalls, options.hooks), ...(options.emit && { emit: options.emit }) });
  const close = async (): Promise<void> => {
    await engine.close("memory pipeline test finished");
    gateway.stop();
    rmSync(root, { recursive: true, force: true });
  };
  return { root, cwd, home, memoryDir, gateway, engine, hookCalls, journal: () => readJournal(engine.session.dir), close };
}

export {
  DEFAULT_USAGE,
  betasOf,
  clearingRefused,
  contextManagementOf,
  contextManagementRejected,
  lastUserText,
  messagesOf,
  promptTooLong,
  recordingHooks,
  replyWithUsage,
  startGatewayStub,
  startPipelineSession,
  systemText,
  textOf,
  writeFiles,
};
export type {
  ErrorReply,
  GatewayStub,
  HookCall,
  HookScript,
  PipelineOptions,
  PipelineSession,
  RecordedRequest,
  Script,
  StreamReply,
  StubBlock,
  StubReply,
  StubUsage,
};
