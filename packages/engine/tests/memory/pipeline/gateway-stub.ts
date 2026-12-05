// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/pipeline/gateway-stub.ts
// Responsibility:   Zaślepka bramy dla testów potoku pamięci i kompakcji: lokalny serwer HTTP rejestruje każde żądanie sesji i odpowiada według scenariusza strumieniem SSE z polem `usage` albo błędem HTTP, w tym `prompt is too long` i odrzuceniem `context_management`. Katalog domowy, projekt, sesje i pamięć automatyczna leżą w katalogu tymczasowym, a hooki są rejestrowane bez uruchamiania hooków Danaco.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import { createEngine } from "@danaco-code-cli/engine/engine/index.ts";
import type { EngineHooks } from "@danaco-code-cli/engine/hooks/engine-hooks.ts";
import type { DispatchResult, HookTarget } from "@danaco-code-cli/engine/hooks/types.ts";
import type { SlashHost } from "../../../../../apps/cli/src/terminal/slash.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { readServiceConfig } from "@danaco-code-cli/engine/service/keys.ts";
import { runService } from "@danaco-code-cli/engine/service/runner.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";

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

/** Typ dotyczy: zarejestrowane żądanie: numer od 1, ścieżka, nagłówki małymi literami i treść JSON. */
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

/** Typ dotyczy: wywołanie `hooks.run` zarejestrowane przez zaślepkę hooków. */
interface HookCall {
  target: HookTarget;
  payload: Record<string, unknown>;
}

/** Scenariusz hooków: częściowy wynik łańcucha dla celu albo brak, gdy hook nie reaguje. */
type HookScript = (target: HookTarget, payload: Record<string, unknown>) => Partial<DispatchResult> | undefined;

/** Typ dotyczy: zapis sesji do wznowienia: historia rozmowy i koniec jedynej tury (zegar w milisekundach). */
interface RestoredSession {
  messages: MessageParam[];
  endedAt: number;
}

/** Pliki względem katalogu projektu (`project`) i katalogu domowego (`home`); `restored` wznawia sesję z zapisu. */
interface PipelineOptions {
  env?: Record<string, string>;
  project?: Record<string, string>;
  home?: Record<string, string>;
  hooks?: HookScript;
  emit?(view: ViewModel): void;
  restored?: RestoredSession;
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

/** Funkcja dotyczy: błąd 400 o treści rozpoznawanej przez wyrażenie pierwowzoru `prompt is too long … N tokens > M`. */
function promptTooLong(actual: number, limit: number): ErrorReply {
  return { kind: "error", status: 400, message: `prompt is too long: ${actual} tokens > ${limit} maximum` };
}

/** Funkcja dotyczy: odrzucenie strategii czyszczenia wyników narzędzi przez model (pierwowzór: YSn). */
function clearingRefused(model: string): ErrorReply {
  return { kind: "error", status: 400, message: `${model} does not support the clear_tool_uses_20250919 context management strategy` };
}

/** Funkcja dotyczy: odrzucenie pola `context_management` bez bety (pierwowzór: mapa Pat, beta context-management-2025-06-27). */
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

/** Funkcja dotyczy: tekst promptu systemowego żądania niezależnie od postaci (napis albo bloki). */
function systemText(body: Row): string {
  return textOf(body["system"]);
}

function messagesOf(body: Row): Row[] {
  return blocksOf(body["messages"]);
}

/** Funkcja dotyczy: tekst ostatniej wiadomości użytkownika żądania. */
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

const RESTORED_SESSION_ID = "restored-session";

/** Funkcja dotyczy: zapis wznawianej sesji w postaci pliku `history.json` (wersja 1) w katalogu sesji. */
function writeRestored(sessionsRoot: string, cwd: string, model: string, restored: RestoredSession): string {
  const dir = join(sessionsRoot, RESTORED_SESSION_ID);
  mkdirSync(dir, { recursive: true });
  const first = restored.messages[0];
  const message = typeof first?.content === "string" ? first.content : "";
  const turns = [{ number: 1, message, startedAt: restored.endedAt - 60000, endedAt: restored.endedAt, index: 0 }];
  const saved = { version: 1, sessionId: RESTORED_SESSION_ID, model, cwd, savedAt: new Date(restored.endedAt).toISOString(), messages: restored.messages, turns };
  writeFileSync(join(dir, "history.json"), JSON.stringify(saved) + "\n", { mode: 0o600 });
  return RESTORED_SESSION_ID;
}

/**
 * Sesja Code CLI złożona przez `createEngine` z kontem API wskazującym zaślepkę bramy. Zmienne
 * `HOME`, `DANACO_CODE_CLI_CODE_CONFIG_DIR`, `DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT` i `DANACO_CODE_CLI_MEMORY_DIR` wskazują
 * katalogi tymczasowe, więc dziennik żądań i licznik zużycia bramy nie trafiają do katalogu domowego.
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
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "/usr/bin:/bin",
    HOME: home,
    DANACO_CODE_CLI_CODE_CONFIG_DIR: join(home, ".danaco"),
    DANACO_CODE_CLI_PROGRAMS_DENIED_SERVERS: "Danaco",
    DANACO_CODE_CLI_ACCESS_KEY: "test-key",
    DANACO_CODE_CLI_CODE_API_URL: gateway.url,
    DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: join(root, "sessions"),
    DANACO_CODE_CLI_MEMORY_DIR: memoryDir,
    // Wyciąg pamięci po turze dokłada żądania w tle; włączają go jawnie testy pamięci automatycznej.
    DANACO_CODE_CLI_MEMORY_EXTRACT_ENABLED: "false",
    ...options.env,
  };
  const resume = options.restored && writeRestored(join(root, "sessions"), cwd, env["DANACO_CODE_CLI_ENGINE_MODEL"] ?? "stub", options.restored);
  const hookCalls: HookCall[] = [];
  const engine = await createEngine({
    env,
    cwd,
    permission: async () => ({ behavior: "allow" }),
    hooks: recordingHooks(hookCalls, options.hooks),
    ...(options.emit && { emit: options.emit }),
    ...(resume && { launch: { kind: "resume" as const, target: { sessionId: resume }, fork: false, persist: true } }),
  });
  const close = async (): Promise<void> => {
    await engine.close("memory pipeline test finished");
    gateway.stop();
    rmSync(root, { recursive: true, force: true });
  };
  return { root, cwd, home, memoryDir, gateway, engine, hookCalls, journal: () => readJournal(engine.session.dir), close };
}

/** Host poleceń terminala nad sesją potoku, jak w trybie interaktywnym Code CLI. */
function terminalHost(engine: PipelineSession["engine"], cwd: string): SlashHost {
  return { engine, registry: createBuiltinRegistry(), version: "test", cwd };
}

/** Wejście trybu usługi zasilane z testu; zamknięcie kończy pętlę usługi. */
class ServiceInput implements AsyncIterable<string> {
  private lines: string[] = [];
  private waiting: ((value: IteratorResult<string>) => void) | undefined;
  private closed = false;

  push(row: Row): void {
    const line = JSON.stringify(row) + "\n";
    if (this.waiting === undefined) this.lines.push(line);
    else this.waiting({ value: line, done: false });
    this.waiting = undefined;
  }

  close(): void {
    this.closed = true;
    this.waiting?.({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<string> {
    return {
      next: () => {
        const line = this.lines.shift();
        if (line !== undefined) return Promise.resolve({ value: line, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => (this.waiting = resolve));
      },
    };
  }
}

/** Czeka do 5 s na spełnienie warunku; po tym czasie zgłasza błąd. */
async function until(holds: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 500 && !holds(); attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
  if (!holds()) throw new Error("condition not met within 5 s");
}

/**
 * Tryb usługi nad sesją potoku: każdy wiersz czeka na wynik albo odpowiedź sterującą poprzedniego.
 * Koniec wejścia kończy usługę, która zamyka sesję.
 */
async function serviceRows(engine: PipelineSession["engine"], cwd: string, inputs: Row[]): Promise<Row[]> {
  const input = new ServiceInput();
  const rows: Row[] = [];
  let counter = 0;
  const done = runService({
    input,
    write: (text) => rows.push(...text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Row)),
    logError: () => {},
    config: readServiceConfig({}),
    clock: systemClock,
    version: "test",
    apiKeySource: "none",
    cwd,
    permissionMode: "default",
    includePartialMessages: false,
    replayUserMessages: false,
    maxTurns: 5,
    limits: () => ({ contextWindow: 1, maxOutputTokens: 1 }),
    newUuid: () => "u" + String(++counter),
    createEngine: async () => engine,
    commands: createBuiltinRegistry(),
  });
  for (const row of inputs) {
    const answered = (): number => rows.filter((item) => item["type"] === "result" || item["type"] === "control_response").length;
    const before = answered();
    input.push(row);
    await until(() => answered() > before);
  }
  input.close();
  await done;
  return rows;
}

function userRow(text: string): Row {
  return { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null };
}

function localOutputs(rows: Row[]): string[] {
  return rows.filter((row) => row["subtype"] === "local_command_output").map((row) => String(row["content"]));
}

export {
  DEFAULT_USAGE,
  betasOf,
  clearingRefused,
  contextManagementOf,
  contextManagementRejected,
  lastUserText,
  localOutputs,
  messagesOf,
  promptTooLong,
  recordingHooks,
  replyWithUsage,
  serviceRows,
  startGatewayStub,
  startPipelineSession,
  systemText,
  terminalHost,
  textOf,
  until,
  userRow,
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
  RestoredSession,
  Script,
  StreamReply,
  StubBlock,
  StubReply,
  StubUsage,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
