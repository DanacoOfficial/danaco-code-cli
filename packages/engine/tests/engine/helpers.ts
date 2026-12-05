// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/helpers.ts
// Responsibility:   Stanowisko testów pętli: zaślepka modelu, narzędzia natywne w katalogu tymczasowym i tury rozmowy.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryInbox, TurnDriver, createNativeLink, loopSignals, releaseLoopSignals, runLoop } from "@danaco-code-cli/engine/engine/index.ts";
import type { DeliveryLimits, FinishedTurn, LoopEvents, LoopSignal, NativeLink, PromptContent } from "@danaco-code-cli/engine/engine/index.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { ContentBlock, ContentBlockParam, Message, MessageCreateParams, MessageParam, StopReason } from "@danaco-code-cli/sdk/types.ts";
import type { Delivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { NativeSessions } from "@danaco-code-cli/engine/tools/native-adapter/session.ts";
import { createBuiltinRegistry, createToolContext, runBuiltinTool } from "@danaco-code-cli/engine/tools/registry.ts";
import type { ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";

/** To odpowiedź zaślepki modelu na żądanie o numerze `request` (od 1). */
type Model = (params: MessageCreateParams, request: number) => Message | Promise<Message>;

interface BenchOptions {
  model: Model;
  env?: Record<string, string>;
  limits?: Partial<DeliveryLimits>;
  prompt?(text: string): PromptContent;
  review?(delivered: Delivered): Promise<string[]>;
  sessionId?: string;
  dir?: string;
}

interface Bench {
  dir: string;
  history: MessageParam[];
  driver: TurnDriver;
  inbox: DeliveryInbox;
  link: NativeLink;
  sessions: NativeSessions;
  signals: LoopSignal[];
  finished: FinishedTurn[];
  delivered: Delivered[];
  requests: MessageCreateParams[];
  events: LoopEvents;
  signal: AbortSignal;
  abort(): void;
  close(): Promise<void>;
}

function message(content: ContentBlock[], stop: StopReason = "end_turn"): Message {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "test-model",
    model_upstream: "test-model",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null },
  };
}

function say(text: string): Message {
  return message([{ type: "text", text }]);
}

function use(id: string, name: string, input: Record<string, unknown>): Message {
  return message([{ type: "tool_use", id, name, input }], "tool_use");
}

function stream(reply: () => Promise<Message>, request: number): MessageStreamResult {
  return {
    requestId: "request-" + String(request),
    async *[Symbol.asyncIterator]() {},
    finalMessage: reply,
  } as unknown as MessageStreamResult;
}

/** To teksty bloków jednej wiadomości historii: tekst albo treść wyniku narzędzia. */
function textsOf(entry: MessageParam | undefined): string[] {
  if (entry === undefined) return [];
  if (typeof entry.content === "string") return [entry.content];
  return entry.content.map((block: ContentBlockParam) => (block.type === "text" ? block.text : block.type === "tool_result" ? String(block.content) : ""));
}

function userTexts(history: MessageParam[]): string[] {
  return history.filter((entry) => entry.role === "user").flatMap(textsOf);
}

function createBench(options: BenchOptions): Bench {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), "danaco-loop-"));
  const env = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir, ...options.env };
  const sessions = new NativeSessions();
  const built = createBuiltinRegistry(env, sessions);
  if (!built.ok) throw built.error;
  const registry = built.value;
  const controller = new AbortController();
  const context = (signal: AbortSignal = controller.signal): ToolContext =>
    createToolContext({ env, cwd: dir, signal, session: { dir, id: sessionId }, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
  const inbox = new DeliveryInbox({ wakeDelayMs: 5, ...options.limits });
  const link = createNativeLink({ sessions, inbox, context: () => context(), ...(options.review === undefined ? {} : { review: options.review }) });
  const sessionId = options.sessionId ?? "session-under-test";
  const hub = loopSignals(sessionId);
  const bench: Bench = {
    dir,
    history: [],
    inbox,
    link,
    sessions,
    signals: [],
    finished: [],
    delivered: [],
    requests: [],
    events: {},
    signal: controller.signal,
    abort: () => controller.abort(),
    driver: undefined as unknown as TurnDriver,
    async close() {
      controller.abort();
      await link.close("test finished");
      await sessions.shutdownAll("test finished");
      releaseLoopSignals(sessionId);
      if (options.dir === undefined) rmSync(dir, { recursive: true, force: true });
    },
  };
  hub.onAny((signal) => void bench.signals.push(signal));
  const loop = (events: LoopEvents, signal: AbortSignal) => {
    link.attach();
    return runLoop({
      model: "test-model",
      maxTokens: 100,
      maxTurns: 8,
      system: "system",
      tools: [],
      history: bench.history,
      send: (params) => {
        bench.requests.push(structuredClone(params));
        const request = bench.requests.length;
        return stream(async () => options.model(params, request), request);
      },
      execute: async (call) => {
        const result = await runBuiltinTool(registry, call.name, call.input, context(signal));
        if (!result.ok) return { content: result.error.code + ": " + result.error.message, isError: true };
        return { content: result.value.text ?? "", isError: result.value.isError === true };
      },
      deliveries: () => bench.driver.step(),
      events,
      signal,
    });
  };
  bench.driver = new TurnDriver({
    history: bench.history,
    inbox,
    signals: hub,
    now: () => Date.now(),
    loop,
    prompt: async (text) => options.prompt?.(text) ?? { blocked: false, content: text },
    blocked: () => {},
    async finished(turn) {
      bench.finished.push(turn);
      await link.turnEnded(turn);
    },
    saved: async () => {},
    background: () => link.background(),
    compacted: () => link.compacted([]),
    pollMs: 20,
    graceMs: 20,
  });
  link.attach().subscribe((delivered) => void bench.delivered.push(delivered));
  return bench;
}

/** Sprawdza warunek co kilka milisekund do jego spełnienia albo upływu limitu. */
async function until(holds: () => boolean, limitMs = 10_000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error("the awaited condition did not hold in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export { createBench, message, say, textsOf, until, use, userTexts };
export type { Bench, BenchOptions, Model };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
