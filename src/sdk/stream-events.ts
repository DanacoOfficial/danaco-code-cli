// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów zdarzeń strumienia. Odpowiada za unię zdarzeń wiadomości i bloków treści, typy delt
// oraz rozpoznanie znanych typów zdarzeń.

import type { ContentBlock, Message, StopReason, Usage } from "./types.ts";

// --- Zdarzenia wiadomości, bloków treści, delty, ping i błąd ---
interface MessageStartEvent {
  type: "message_start";
  message: Omit<Message, "model_upstream">;
}

interface MessageDeltaEvent {
  type: "message_delta";
  delta: { stop_reason: StopReason; stop_sequence: string | null };
  usage: Partial<Usage> & { output_tokens: number };
}

interface MessageStopEvent {
  type: "message_stop";
}

interface ContentBlockStartEvent {
  type: "content_block_start";
  index: number;
  content_block: ContentBlock;
}

type ContentDelta =
  | { type: "text_delta"; text: string }
  | { type: "input_json_delta"; partial_json: string }
  | { type: "thinking_delta"; thinking: string }
  | { type: "signature_delta"; signature: string }
  | { type: "citations_delta"; citation: unknown };

interface ContentBlockDeltaEvent {
  type: "content_block_delta";
  index: number;
  delta: ContentDelta;
}

interface ContentBlockStopEvent {
  type: "content_block_stop";
  index: number;
}

interface PingEvent {
  type: "ping";
}

interface ErrorEvent {
  type: "error";
  error: { type: string; message: string };
}

type StreamEvent =
  | MessageStartEvent
  | MessageDeltaEvent
  | MessageStopEvent
  | ContentBlockStartEvent
  | ContentBlockDeltaEvent
  | ContentBlockStopEvent
  | PingEvent
  | ErrorEvent;

// --- Znane typy zdarzeń i ich rozpoznanie ---
const STREAM_EVENT_TYPES: ReadonlySet<string> = new Set([
  "message_start",
  "message_delta",
  "message_stop",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
  "ping",
  "error",
]);

function isStreamEventType(value: string | null): boolean {
  return value !== null && STREAM_EVENT_TYPES.has(value);
}

export type {
  MessageStartEvent,
  MessageDeltaEvent,
  MessageStopEvent,
  ContentBlockStartEvent,
  ContentDelta,
  ContentBlockDeltaEvent,
  ContentBlockStopEvent,
  PingEvent,
  ErrorEvent,
  StreamEvent,
};
export { STREAM_EVENT_TYPES, isStreamEventType };
