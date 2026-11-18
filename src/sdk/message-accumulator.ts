// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł akumulatora wiadomości. Odpowiada za składanie finalnej wiadomości ze zdarzeń strumienia:
// bloki treści, delty tekstu, wejścia narzędzi, myślenia i cytowań, zużycie tokenów, sygnały dla odbiorców
// oraz błędy kolejności zdarzeń.

import { DanacoError, createSignal } from "../shared/index.ts";
import type { Signal } from "../shared/index.ts";
import type { ContentBlock, Message, ToolUseBlock } from "./types.ts";
import type { StreamEvent } from "./stream-events.ts";

// --- Sygnały emitowane podczas składania i parsowanie częściowego JSON ---
interface AccumulatorSignals {
  text: Signal<[string, string]>;
  inputJson: Signal<[string, unknown]>;
  thinking: Signal<[string, string]>;
  event: Signal<[StreamEvent]>;
}

function parsePartialJson(text: string): unknown {
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// --- Akumulator: przyjmowanie zdarzeń i wynik końcowy ---
class MessageAccumulator {
  readonly signals: AccumulatorSignals = {
    text: createSignal(),
    inputJson: createSignal(),
    thinking: createSignal(),
    event: createSignal(),
  };
  #message: Message | null = null;
  #partialJson = new Map<number, string>();
  #modelUpstream: (model: string) => string;
  constructor(modelUpstream: (model: string) => string) {
    this.#modelUpstream = modelUpstream;
  }
  get current(): Message | null {
    return this.#message;
  }
  push(event: StreamEvent): Message | null {
    this.signals.event.emit(event);
    switch (event.type) {
      case "message_start":
        this.#message = { ...event.message, model_upstream: this.#modelUpstream(event.message.model), content: [...event.message.content] };
        break;
      case "content_block_start":
        this.#require().content[event.index] = { ...event.content_block };
        if (event.content_block.type === "tool_use") this.#partialJson.set(event.index, "");
        break;
      case "content_block_delta":
        this.#applyDelta(event.index, event.delta);
        break;
      case "content_block_stop":
        this.#finishBlock(event.index);
        break;
      case "message_delta": {
        const message = this.#require();
        message.stop_reason = event.delta.stop_reason;
        message.stop_sequence = event.delta.stop_sequence;
        message.usage = { ...message.usage, ...event.usage };
        break;
      }
      case "message_stop":
      case "ping":
        break;
      case "error":
        throw new DanacoError(`STREAM_${event.error.type}`, event.error.message);
    }
    return this.#message;
  }
  finalMessage(): Message {
    const message = this.#message;
    if (!message) throw new DanacoError("STREAM_EMPTY", "stream ended without producing a Message with role=assistant");
    return message;
  }
  finalText(): string {
    const texts = this.finalMessage().content.filter((block): block is Extract<ContentBlock, { type: "text" }> => block.type === "text");
    if (texts.length === 0) throw new DanacoError("STREAM_NO_TEXT", "stream ended without producing a content block with type=text");
    return texts.map((block) => block.text).join(" ");
  }
  #require(): Message {
    if (!this.#message) throw new DanacoError("STREAM_ORDER", "content event before message_start");
    return this.#message;
  }
  #block(index: number): ContentBlock {
    const block = this.#require().content[index];
    if (!block) throw new DanacoError("STREAM_ORDER", `delta for unknown content block ${index}`);
    return block;
  }
  #applyDelta(index: number, delta: Extract<StreamEvent, { type: "content_block_delta" }>["delta"]): void {
    const block = this.#block(index);
    if (delta.type === "text_delta" && block.type === "text") {
      block.text += delta.text;
      this.signals.text.emit(delta.text, block.text);
      return;
    }
    if (delta.type === "input_json_delta" && block.type === "tool_use") {
      const partial = (this.#partialJson.get(index) ?? "") + delta.partial_json;
      this.#partialJson.set(index, partial);
      const parsed = parsePartialJson(partial);
      if (parsed !== undefined) block.input = parsed as Record<string, unknown>;
      this.signals.inputJson.emit(delta.partial_json, block.input);
      return;
    }
    if (delta.type === "thinking_delta" && block.type === "thinking") {
      block.thinking += delta.thinking;
      this.signals.thinking.emit(delta.thinking, block.thinking);
      return;
    }
    if (delta.type === "signature_delta" && block.type === "thinking") block.signature = delta.signature;
    if (delta.type === "citations_delta" && block.type === "text") block.citations = [...(block.citations ?? []), delta.citation];
  }
  #finishBlock(index: number): void {
    const block = this.#block(index);
    if (block.type !== "tool_use") return;
    const partial = this.#partialJson.get(index) ?? "";
    const parsed = parsePartialJson(partial);
    if (parsed === undefined) throw new DanacoError("STREAM_TOOL_INPUT", `unparseable tool_use input for block ${index}`);
    (block as ToolUseBlock).input = parsed as Record<string, unknown>;
    this.#partialJson.delete(index);
  }
}

export type { AccumulatorSignals };
export { MessageAccumulator, parsePartialJson };
