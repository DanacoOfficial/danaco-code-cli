// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/operator/support.ts
// Responsibility:   Symulowana sesja dla testów funkcji Operatora: narzędzia natywne w katalogu tymczasowym, zaślepka pętli i modelu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OperatorSession } from "@danaco-code-cli/engine/operator/session.ts";
import type { OperatorEvent } from "@danaco-code-cli/engine/operator/session.ts";
import type { LoopPort, LoopSignal, MessageOrigin, ModelPort } from "@danaco-code-cli/engine/operator/signals.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { ContentBlock, Message, MessageCreateParams } from "@danaco-code-cli/sdk/types.ts";
import type { DeliveryEvent } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import { createNative } from "@danaco-code-cli/engine/tools/native/index.ts";
import type { Native, NativeOptions } from "@danaco-code-cli/engine/tools/native/index.ts";

interface LoopStub extends LoopPort {
  messages: Array<{ text: string; origin: MessageOrigin }>;
  stops: string[];
}

interface Simulated {
  dir: string;
  session: OperatorSession;
  native: Native;
  loop: LoopStub;
  /** Zdarzenia, które trafiłyby do kontekstu agenta. */
  agent: DeliveryEvent[];
  /** Zdarzenia zadań Operatora i okien asystentów z kanału doręczeń. */
  operator: DeliveryEvent[];
  /** Zdarzenia dla okien klienta. */
  client: OperatorEvent[];
  result(id: string | null): Promise<Extract<DeliveryEvent, { type: "result" }>>;
  until<T>(read: () => T | undefined): Promise<T>;
  close(): Promise<void>;
}

function reply(content: ContentBlock[], model = "test-model"): Message {
  return { id: "msg", type: "message", role: "assistant", model, model_upstream: model, content, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null } };
}

/** Zaślepka klienta modelu: odpowiedzi ze skryptu, żądania zapisane w `seen`. */
function modelStub(replies: Array<(params: MessageCreateParams) => Message>, seen: MessageCreateParams[]): ModelPort {
  let index = 0;
  return {
    sessionModel: () => "session-model",
    maxTokens: () => 777,
    stream(params) {
      seen.push(structuredClone(params));
      const answer = (replies[index++] ?? (() => reply([{ type: "text", text: "extra" }])))(params);
      const texts = answer.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
      return {
        requestId: "request-" + String(index),
        async *[Symbol.asyncIterator]() {
          for (const text of texts) yield { event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } };
        },
        finalMessage: async () => answer,
      } as unknown as MessageStreamResult;
    },
  };
}

function loopStub(): LoopStub {
  const messages: LoopStub["messages"] = [];
  const stops: string[] = [];
  return {
    messages,
    stops,
    message: (text, origin) => void messages.push({ text, origin }),
    stopTurn: (reason) => void stops.push("turn:" + reason),
    context: () => ({ conversation: [{ role: "operator", text: "zrób porządek" }], cwd: "/repo", tasks: [], instructions: "instrukcje projektu" }),
  };
}

/** Kanał doręczeń jak w sesji Code CLI: zdarzenia zadań Operatora i okien trafiają do sesji Operatora, reszta do agenta. */
function simulate(extra: { model?: ModelPort; env?: Record<string, string>; options?: Partial<NativeOptions>; loop?: boolean } = {}): Simulated {
  const dir = mkdtempSync(join(tmpdir(), "danaco-operator-"));
  const session = new OperatorSession({ dir });
  const loop = loopStub();
  const agent: DeliveryEvent[] = [];
  const client: OperatorEvent[] = [];
  const operator: DeliveryEvent[] = [];
  let native: Native | undefined;
  session.connect({ ...(extra.loop === false ? {} : { loop }), ...(extra.model === undefined ? {} : { model: extra.model }), native: () => native, voiceClient: true, sideEffects: (tool) => (tool === "Write" ? "write" : tool === "Read" ? "read" : undefined) });
  session.subscribe((event) => void client.push(event));
  const deliver = (event: DeliveryEvent): void => {
    if (event.type === "operator" || native === undefined || !(native.isOperatorWork(event.id) || native.assistants.owns(event.id))) return void agent.push(event);
    operator.push(event);
    session.operatorEvent(event);
  };
  native = createNative({
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: dir, DANACO_SESSION: dir, ...extra.env },
    cwd: dir,
    origin: "session-under-test",
    channel: { deliver },
    permission: async () => ({ behavior: "allow" }),
    ...extra.options,
    services: { ...session.services(), ...extra.options?.services },
  });
  const created = native;
  return {
    dir,
    session,
    native: created,
    loop,
    agent,
    client,
    operator,
    result(id) {
      return this.until(() => operator.flatMap((event) => (event.type === "result" && event.id === id ? [event] : []))[0]);
    },
    async until(read) {
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const value = read();
        if (value !== undefined) return value;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error("the awaited state was not reached");
    },
    async close() {
      await created.shutdown("test");
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Sygnały jednej tury w kształcie emitowanym przez pętlę agenta. */
function turnSignals(turn: number, at = turn * 10) {
  const base = { turn, at };
  return {
    start: (text: string): LoopSignal[] => [
      { ...base, type: "turn_start", origin: "operator", text },
      { ...base, type: "operator_message", text },
    ],
    call: (id: string, name: string, input: Record<string, unknown>): LoopSignal => ({ ...base, type: "tool_call", call: { id, name, input } }),
    result: (id: string, name: string, input: Record<string, unknown>, content: string): LoopSignal => ({ ...base, type: "tool_result", call: { id, name, input }, outcome: { content, isError: false } }),
    text: (text: string): LoopSignal => ({ ...base, type: "agent_text", text, final: true }),
    end: (report: string, end: "completed" | "aborted" = "completed"): LoopSignal => ({ ...base, type: "turn_end", origin: "operator", end, report, steps: 1, background: 0 }),
  };
}

export { loopStub, modelStub, reply, simulate, turnSignals };
export type { LoopStub, Simulated };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
