// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów zdarzeń strumienia. Odpowiada za unię zdarzeń wiadomości i bloków treści (w tym
// delty beta: kompakcja, cytowania, podpis myślenia), listę nazw zdarzeń parsowanych jako JSON
// oraz rozpoznanie znanych typów.

import type { ContentBlock, Message, StopReason, Usage } from "./types.ts";

// --- Zdarzenia wiadomości ---
/** Początek wiadomości: migawka z pustą treścią i zużyciem startowym. */
interface MessageStartEvent {
  type: "message_start";
  message: Omit<Message, "model_upstream">;
}

/** Delta wiadomości: powód zakończenia, zużycie i pola najwyższego poziomu kopiowane warunkowo. */
interface MessageDeltaEvent {
  type: "message_delta";
  delta: { stop_reason: StopReason; stop_sequence: string | null; stop_details?: unknown; container?: unknown };
  usage: Partial<Usage> & { output_tokens: number; fallback_credit?: unknown; output_tokens_details?: unknown };
  context_management?: unknown;
  input_transformations?: unknown;
}

/** Koniec wiadomości. */
interface MessageStopEvent {
  type: "message_stop";
}

// --- Zdarzenia bloków treści i delty ---
/** Początek bloku treści pod wskazanym indeksem. */
interface ContentBlockStartEvent {
  type: "content_block_start";
  index: number;
  content_block: ContentBlock;
}

/** Delta bloku: tekst, częściowy JSON wejścia narzędzia, myślenie, podpis, cytowanie, kompakcja. */
type ContentDelta =
  | { type: "text_delta"; text: string }
  | { type: "input_json_delta"; partial_json: string }
  | { type: "thinking_delta"; thinking: string }
  | { type: "signature_delta"; signature: string }
  | { type: "citations_delta"; citation: unknown }
  | { type: "compaction_delta"; content: unknown; encrypted_content?: unknown };

/** Delta bloku treści pod wskazanym indeksem. */
interface ContentBlockDeltaEvent {
  type: "content_block_delta";
  index: number;
  delta: ContentDelta;
}

/** Koniec bloku treści. */
interface ContentBlockStopEvent {
  type: "content_block_stop";
  index: number;
}

/** Zdarzenie podtrzymania połączenia. */
interface PingEvent {
  type: "ping";
}

/** Zdarzenie błędu ze strumienia. */
interface ErrorEvent {
  type: "error";
  error: { type: string; message: string };
}

/** Unia zdarzeń strumienia wiadomości. */
type StreamEvent =
  | MessageStartEvent
  | MessageDeltaEvent
  | MessageStopEvent
  | ContentBlockStartEvent
  | ContentBlockDeltaEvent
  | ContentBlockStopEvent
  | PingEvent
  | ErrorEvent;

// --- Nazwy zdarzeń ---
/** Zdarzenia wiadomości, których dane są parsowane jako JSON i przekazywane dalej. */
const MESSAGE_EVENT_TYPES: readonly string[] = [
  "message_start",
  "message_delta",
  "message_stop",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
];

/** Pozostałe nazwy zdarzeń przepuszczane jako JSON przez ogólny strumień (sesje, agenci, wątki). */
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

/** Zbiór wszystkich nazw zdarzeń parsowanych jako JSON. */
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
