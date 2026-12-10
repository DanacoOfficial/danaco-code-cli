// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/agent-sdk/src/query.ts
// Responsibility:   query(): uruchamia proces Danaco Code CLI w trybie strumieniowym, prowadzi protokół sterujący (initialize, can_use_tool, mcp_message, interrupt, set_permission_mode, set_model) i oddaje komunikaty jako generator asynchroniczny.
// Dependencies:     moduły options, mcp; pakiet config (processEnvironment); biblioteka standardowa (node:child_process, node:crypto).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import type { JsonRpcMessage, SdkMcpServer } from "./mcp.ts";
import { buildArguments, resolveLaunch } from "./options.ts";
import type { HookCallback, PermissionMode, PermissionResult, QueryOptions } from "./options.ts";

/** Wiadomość użytkownika w trybie strumieniowego wejścia. */
interface SdkUserMessage {
  type: "user";
  message: { role: "user"; content: string | Record<string, unknown>[] };
  parent_tool_use_id?: string | null;
  session_id?: string;
}

/** Komunikat zwracany przez proces: `system`, `assistant`, `user`, `stream_event`, `result` i inne. */
type SdkMessage = { type: string } & Record<string, unknown>;

/** Obiekt zwracany przez query(): generator komunikatów oraz sterowanie trwającą sesją. */
type Query = AsyncGenerator<SdkMessage, void> & {
  /** Przerywa trwającą turę. */
  interrupt(): Promise<void>;
  setPermissionMode(mode: PermissionMode): Promise<void>;
  setModel(model?: string): Promise<void>;
  /** Kończy proces natychmiast. */
  close(): void;
};

interface Pending {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
}

const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024;
const STDERR_TAIL = 4096;

type QueueItem = { kind: "message"; message: SdkMessage } | { kind: "error"; error: Error } | { kind: "end" };

/** Przebieg jednej sesji query(): proces, kolejka komunikatów i żądania sterujące. */
class QueryRun {
  readonly #options: QueryOptions;
  readonly #servers = new Map<string, SdkMcpServer>();
  readonly #queue: QueueItem[] = [];
  readonly #pending = new Map<string, Pending>();
  readonly #inflight = new Map<string, AbortController>();
  #wake: (() => void) | undefined;
  #child: ChildProcessWithoutNullStreams | undefined;
  #sent = 0;
  #results = 0;
  #inputEnded = false;
  #stderrTail = "";
  #finished = false;
  #closing = false;

  constructor(options: QueryOptions) {
    this.#options = options;
    this.#registerHooks();
    for (const [name, server] of Object.entries(options.mcpServers ?? {})) if ((server as { type?: string }).type === "sdk") this.#servers.set(name, server as SdkMcpServer);
  }

  start(prompt: string | AsyncIterable<SdkUserMessage>): void {
    const options = this.#options;
    const launch = resolveLaunch(options);
    const environment: Record<string, string> = {};
    for (const [key, value] of Object.entries({ ...processEnvironment(), ...(options.env ?? {}) })) if (value !== undefined) environment[key] = value;
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(launch.command, [...launch.args, ...buildArguments(options)], { cwd: options.cwd, env: environment, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      this.#fail(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    this.#child = child;
    child.on("error", (error) => this.#fail(error));
    child.stdin.on("error", () => {});
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      this.#stderrTail = (this.#stderrTail + chunk).slice(-STDERR_TAIL);
      options.stderr?.(chunk);
    });
    this.#read(child);
    child.on("close", (code, signal) => this.#closed(code, signal));
    options.abortController?.signal.addEventListener("abort", () => this.close(), { once: true });
    if (options.abortController?.signal.aborted === true) this.close();
    void this.#pump(prompt);
  }

  #read(child: ChildProcessWithoutNullStreams): void {
    const limit = this.#options.maxBufferSize ?? DEFAULT_MAX_BUFFER;
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (Buffer.byteLength(line) > limit) {
          this.#fail(new Error("Output line exceeds maxBufferSize (" + String(limit) + " bytes)."));
          this.close();
          return;
        }
        if (line !== "") this.#row(line);
        newline = buffer.indexOf("\n");
      }
      if (Buffer.byteLength(buffer) > limit) {
        this.#fail(new Error("Output line exceeds maxBufferSize (" + String(limit) + " bytes)."));
        this.close();
      }
    });
  }

  #row(line: string): void {
    let row: SdkMessage;
    try {
      row = JSON.parse(line) as SdkMessage;
    } catch {
      this.#options.stderr?.("[agent-sdk] unparsable output line: " + line.slice(0, 200) + "\n");
      return;
    }
    switch (row.type) {
      case "control_request":
        void this.#control(row);
        return;
      case "control_response": {
        const response = row["response"] as { subtype?: string; request_id?: string; response?: Record<string, unknown>; error?: string } | undefined;
        const waiting = response?.request_id === undefined ? undefined : this.#pending.get(response.request_id);
        if (waiting === undefined || response === undefined || response.request_id === undefined) return;
        this.#pending.delete(response.request_id);
        if (response.subtype === "error") waiting.reject(new Error(response.error ?? "Control request failed."));
        else waiting.resolve(response.response ?? {});
        return;
      }
      case "control_cancel_request": {
        const id = row["request_id"];
        if (typeof id === "string") this.#inflight.get(id)?.abort();
        return;
      }
      case "keep_alive":
        return;
      default:
        if (row.type === "result") {
          this.#results += 1;
          this.#maybeCloseInput();
        }
        this.#push({ kind: "message", message: row });
    }
  }

  async #control(row: SdkMessage): Promise<void> {
    const id = String(row["request_id"] ?? "");
    const request = (row["request"] ?? {}) as Record<string, unknown>;
    const controller = new AbortController();
    this.#inflight.set(id, controller);
    try {
      this.#reply(id, await this.#answer(String(request["subtype"] ?? ""), request, controller.signal));
    } catch (error) {
      this.#send({ type: "control_response", response: { subtype: "error", request_id: id, error: error instanceof Error ? error.message : String(error) } });
    } finally {
      this.#inflight.delete(id);
    }
  }

  /** Rejestr hooków klienta według identyfikatora wywołania zwrotnego. */
  readonly #hooks = new Map<string, HookCallback>();
  #hookEvents: Record<string, { matcher?: string; hookCallbackIds: string[]; timeout?: number }[]> = {};

  #registerHooks(): void {
    let counter = 0;
    for (const [event, matchers] of Object.entries(this.#options.hooks ?? {})) {
      this.#hookEvents[event] = matchers.map((matcher) => ({
        ...(matcher.matcher === undefined ? {} : { matcher: matcher.matcher }),
        ...(matcher.timeout === undefined ? {} : { timeout: matcher.timeout }),
        hookCallbackIds: matcher.hooks.map((hook) => {
          counter += 1;
          const id = "hook_" + String(counter);
          this.#hooks.set(id, hook);
          return id;
        }),
      }));
    }
  }

  #hookWire(): Record<string, { matcher?: string; hookCallbackIds: string[]; timeout?: number }[]> {
    return this.#hookEvents;
  }

  async #answer(subtype: string, request: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>> {
    if (subtype === "can_use_tool") {
      const input = (request["input"] ?? {}) as Record<string, unknown>;
      const callback = this.#options.canUseTool;
      if (callback === undefined) return { behavior: "deny", message: "No canUseTool callback was provided." };
      const decision: PermissionResult = await callback(String(request["tool_name"] ?? ""), input, {
        signal,
        toolUseID: String(request["tool_use_id"] ?? ""),
        ...(Array.isArray(request["permission_suggestions"]) ? { suggestions: request["permission_suggestions"] as Record<string, unknown>[] } : {}),
        ...(typeof request["blocked_path"] === "string" ? { blockedPath: request["blocked_path"] } : {}),
        ...(typeof request["decision_reason"] === "string" ? { decisionReason: request["decision_reason"] } : {}),
        ...(typeof request["agent_id"] === "string" ? { agentID: request["agent_id"] } : {}),
      });
      return decision.behavior === "allow" ? { ...decision, updatedInput: decision.updatedInput ?? input } : { ...decision };
    }
    if (subtype === "hook_callback") {
      const callback = this.#hooks.get(String(request["callback_id"] ?? ""));
      if (callback === undefined) throw new Error("Unknown hook callback " + String(request["callback_id"]) + ".");
      const toolUseId = typeof request["tool_use_id"] === "string" ? request["tool_use_id"] : undefined;
      const output = await callback((request["input"] ?? {}) as Record<string, unknown>, toolUseId, { signal });
      return (output ?? {}) as Record<string, unknown>;
    }
    if (subtype === "mcp_message") {
      const name = String(request["server_name"] ?? "");
      const server = this.#servers.get(name);
      if (server === undefined) throw new Error("Unknown SDK MCP server " + name + ".");
      const message = (request["message"] ?? {}) as JsonRpcMessage;
      const response = await server.handle(message, { signal });
      return { mcp_response: response ?? { jsonrpc: "2.0", id: message.id ?? null, result: {} } };
    }
    throw new Error("Unsupported control request: " + subtype + ".");
  }

  #reply(id: string, response: Record<string, unknown>): void {
    this.#send({ type: "control_response", response: { subtype: "success", request_id: id, response } });
  }

  #send(row: Record<string, unknown>): void {
    const stdin = this.#child?.stdin;
    if (stdin === undefined || stdin.destroyed || !stdin.writable) return;
    stdin.write(JSON.stringify(row) + "\n");
  }

  /** Wysyła żądanie sterujące i czeka na odpowiedź procesu. */
  request(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.#finished || this.#child === undefined) return Promise.reject(new Error("The query has already finished."));
    const id = "req_" + randomBytes(6).toString("hex");
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#send({ type: "control_request", request_id: id, request: body });
    });
  }

  async #pump(prompt: string | AsyncIterable<SdkUserMessage>): Promise<void> {
    const options = this.#options;
    try {
      await this.request({
        subtype: "initialize",
        ...(this.#servers.size > 0 ? { sdkMcpServers: [...this.#servers.keys()] } : {}),
        ...(this.#hooks.size > 0 ? { hooks: this.#hookWire() } : {}),
        ...(options.customSystemPrompt === undefined ? {} : { systemPrompt: [options.customSystemPrompt] }),
        ...(options.appendSystemPrompt === undefined ? {} : { appendSystemPrompt: options.appendSystemPrompt }),
      });
      if (typeof prompt === "string") {
        this.#sent = 1;
        this.#send({ type: "user", message: { role: "user", content: prompt }, parent_tool_use_id: null, session_id: "" });
      } else {
        for await (const message of prompt) {
          this.#sent += 1;
          this.#send({ ...message });
        }
      }
      this.#inputEnded = true;
      this.#maybeCloseInput();
    } catch (error) {
      this.#fail(error instanceof Error ? error : new Error(String(error)));
      this.close();
    }
  }

  #maybeCloseInput(): void {
    if (this.#inputEnded && this.#results >= this.#sent) this.#child?.stdin.end();
  }

  #closed(code: number | null, signal: NodeJS.Signals | null): void {
    for (const waiting of this.#pending.values()) waiting.reject(new Error("The process exited before answering."));
    this.#pending.clear();
    if (this.#closing) this.#finish();
    else if (!this.#finished && code !== 0 && code !== null && this.#results === 0) this.#fail(new Error("The process exited with code " + String(code) + (this.#stderrTail.trim() === "" ? "." : ": " + this.#stderrTail.trim())));
    else if (!this.#finished && code === null && signal !== null && this.#results === 0 && this.#options.abortController?.signal.aborted !== true) this.#fail(new Error("The process was terminated by " + signal + "."));
    this.#finish();
  }

  #push(item: QueueItem): void {
    if (this.#finished && item.kind !== "end") return;
    this.#queue.push(item);
    this.#wake?.();
  }

  #fail(error: Error): void {
    if (this.#finished) return;
    this.#push({ kind: "error", error });
    this.#finish();
  }

  #finish(): void {
    if (this.#finished) return;
    this.#finished = true;
    this.#queue.push({ kind: "end" });
    this.#wake?.();
  }

  close(): void {
    this.#closing = true;
    for (const controller of this.#inflight.values()) controller.abort();
    const child = this.#child;
    if (child !== undefined && child.exitCode === null && !child.killed) child.kill("SIGTERM");
    if (child === undefined) this.#finish();
  }

  /** Generator komunikatów; po zakończeniu albo przerwaniu iteracji proces jest zamykany. */
  async *messages(): AsyncGenerator<SdkMessage, void> {
    try {
      for (;;) {
        const item = this.#queue.shift();
        if (item === undefined) {
          await new Promise<void>((resolve) => {
            this.#wake = resolve;
          });
          this.#wake = undefined;
          continue;
        }
        if (item.kind === "end") return;
        if (item.kind === "error") throw item.error;
        yield item.message;
      }
    } finally {
      this.close();
    }
  }
}

/**
 * Główne wejście SDK: uruchamia sesję agenta i zwraca strumień komunikatów.
 *
 * @param params `prompt` (tekst albo strumień wiadomości użytkownika) oraz opcje.
 * @returns Generator asynchroniczny komunikatów z metodami sterowania `interrupt`, `setPermissionMode`, `setModel` i `close`.
 */
function query(params: { prompt: string | AsyncIterable<SdkUserMessage>; options?: QueryOptions }): Query {
  const run = new QueryRun(params.options ?? {});
  run.start(params.prompt);
  const generator = run.messages();
  return Object.assign(generator, {
    async interrupt(): Promise<void> {
      await run.request({ subtype: "interrupt" });
    },
    async setPermissionMode(mode: PermissionMode): Promise<void> {
      await run.request({ subtype: "set_permission_mode", mode });
    },
    async setModel(model?: string): Promise<void> {
      await run.request({ subtype: "set_model", ...(model === undefined ? {} : { model }) });
    },
    close(): void {
      run.close();
    },
  });
}

export { query };
export type { Query, SdkMessage, SdkUserMessage };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
