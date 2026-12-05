// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/stream-events.ts
// Responsibility:   moduł definiuje typy zdarzeń strumienia, zbiór zdarzeń parsowanych jako JSON oraz procedury rozpoznawania znanych typów zdarzeń.
// Dependencies:     typy ContentBlock, Message, StopReason oraz Usage z modułu typów.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ContentBlock, Message, StopReason, Usage } from "./types.ts";

/** To zdarzenie rozpoczęcia wiadomości zawierające jej wstępną postać. */
interface MessageStartEvent {
  type: "message_start";
  message: Omit<Message, "model_upstream">;
}

/** To delta wiadomości: powód zakończenia i zużycie. */
interface MessageDeltaEvent {
  type: "message_delta";
  delta: { stop_reason: StopReason; stop_sequence: string | null; stop_details?: unknown; container?: unknown };
  usage: Partial<Usage> & { output_tokens: number; fallback_credit?: unknown; output_tokens_details?: unknown };
  context_management?: unknown;
  input_transformations?: unknown;
}

/** To zdarzenie zakończenia wiadomości. */
interface MessageStopEvent {
  type: "message_stop";
}

/** To zdarzenie rozpoczęcia bloku treści o danym indeksie. */
interface ContentBlockStartEvent {
  type: "content_block_start";
  index: number;
  content_block: ContentBlock;
}

/**
 * To przyrost treści bloku: tekstu, fragmentu danych JSON, rozumowania, podpisu, cytowania albo
 * zagęszczenia.
 */
type ContentDelta =
  | { type: "text_delta"; text: string }
  | { type: "input_json_delta"; partial_json: string }
  | { type: "thinking_delta"; thinking: string }
  | { type: "signature_delta"; signature: string }
  | { type: "citations_delta"; citation: unknown }
  | { type: "compaction_delta"; content: unknown; encrypted_content?: unknown };

/** To zdarzenie przyrostu treści bloku o danym indeksie. */
interface ContentBlockDeltaEvent {
  type: "content_block_delta";
  index: number;
  delta: ContentDelta;
}

/** To zdarzenie zakończenia bloku treści o danym indeksie. */
interface ContentBlockStopEvent {
  type: "content_block_stop";
  index: number;
}

/** To zdarzenie podtrzymania połączenia. */
interface PingEvent {
  type: "ping";
}

/** To zdarzenie błędu przesłane w strumieniu: typ i komunikat. */
interface ErrorEvent {
  type: "error";
  error: { type: string; message: string };
}

/** To unia zdarzeń strumienia wiadomości. */
type StreamEvent =
  | MessageStartEvent
  | MessageDeltaEvent
  | MessageStopEvent
  | ContentBlockStartEvent
  | ContentBlockDeltaEvent
  | ContentBlockStopEvent
  | PingEvent
  | ErrorEvent;

/** Zdarzenia wiadomości, których dane są parsowane jako JSON i przekazywane dalej. */
const MESSAGE_EVENT_TYPES: readonly string[] = [
  "message_start",
  "message_delta",
  "message_stop",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
];

/**
 * To pozostałe nazwy zdarzeń przepuszczane jako JSON przez ogólny strumień (sesje, agenci, wątki).
 */
const SESSION_EVENT_TYPES: readonly string[] = [
  "message",
  "user.message",
  "user.interrupt",
  "user.tool_confirmation",
  "user.custom_tool_result",
  "user.tool_result",
  "agent.message",
  "agent.thinking",
  "agent.tool_use",
  "agent.tool_result",
  "agent.mcp_tool_use",
  "agent.mcp_tool_result",
  "agent.custom_tool_use",
  "agent.thread_context_compacted",
  "session.status_running",
  "session.status_idle",
  "session.status_rescheduled",
  "session.status_terminated",
  "session.error",
  "session.deleted",
  "session.updated",
  "span.model_request_start",
  "span.model_request_end",
  "span.outcome_evaluation_start",
  "span.outcome_evaluation_ongoing",
  "span.outcome_evaluation_end",
  "user.define_outcome",
  "agent.thread_message_received",
  "agent.thread_message_sent",
  "agent.session_thread_message_received",
  "agent.session_thread_message_sent",
  "session.thread_created",
  "session.thread_status_created",
  "session.thread_status_running",
  "session.thread_status_idle",
  "session.thread_status_rescheduled",
  "session.thread_status_terminated",
  "event_start",
  "event_delta",
  "system.message",
];

/** To zbiór wszystkich nazw zdarzeń parsowanych jako JSON. */
const STREAM_EVENT_TYPES: ReadonlySet<string> = new Set([...MESSAGE_EVENT_TYPES, ...SESSION_EVENT_TYPES]);

/** Zwraca prawdę dla zdarzenia wiadomości (sześć typów składających wiadomość). */
function isStreamEventType(value: string | null): boolean {
  return value !== null && MESSAGE_EVENT_TYPES.includes(value);
}

/** Zwraca prawdę dla każdej nazwy zdarzenia parsowanej jako JSON przez ogólny strumień. */
function isKnownEventType(value: string | null): boolean {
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
export { MESSAGE_EVENT_TYPES, SESSION_EVENT_TYPES, STREAM_EVENT_TYPES, isStreamEventType, isKnownEventType };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
