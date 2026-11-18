// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów drutu. Odpowiada za kształt żądania i odpowiedzi API wiadomości: bloki treści,
// parametry tworzenia wiadomości, narzędzia, sterowanie cache, zużycie tokenów i finalną
// wiadomość.

// --- Sterowanie cache i bloki treści żądania ---
/** Czas życia wpisu cache: pięć minut albo godzina. */
type CacheTtl = "5m" | "1h";

/**
 * Znacznik punktu cache na bloku. `ttl` wybiera czas życia, `scope` równe `global` oznacza wpis
 * współdzielony dla statycznych bloków systemu.
 */
interface CacheControl {
  type: "ephemeral";
  ttl?: CacheTtl;
  scope?: "global";
}

/** Blok tekstowy żądania. */
interface TextBlockParam {
  type: "text";
  text: string;
  cache_control?: CacheControl;
}

/** Źródło obrazu: dane base64 z typem mediów albo adres. */
interface ImageSource {
  type: "base64" | "url";
  media_type?: string;
  data?: string;
  url?: string;
}

/** Blok obrazu żądania. */
interface ImageBlockParam {
  type: "image";
  source: ImageSource;
  cache_control?: CacheControl;
}

/** Blok wywołania narzędzia odsyłany w historii rozmowy. */
interface ToolUseBlockParam {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
  cache_control?: CacheControl;
}

/** Blok wyniku narzędzia: treść tekstowa albo bloki, z opcjonalnym znacznikiem błędu. */
interface ToolResultBlockParam {
  type: "tool_result";
  tool_use_id: string;
  content?: string | Array<TextBlockParam | ImageBlockParam>;
  is_error?: boolean;
  cache_control?: CacheControl;
}

/** Blok myślenia odsyłany w historii wraz z podpisem. */
interface ThinkingBlockParam {
  type: "thinking";
  thinking: string;
  signature: string;
}

/** Blok myślenia zredagowanego: nieprzejrzyste dane odsyłane bez zmian. */
interface RedactedThinkingBlockParam {
  type: "redacted_thinking";
  data: string;
}

/** Dowolny blok treści żądania. */
type ContentBlockParam =
  | TextBlockParam
  | ImageBlockParam
  | ToolUseBlockParam
  | ToolResultBlockParam
  | ThinkingBlockParam
  | RedactedThinkingBlockParam;

// --- Wiadomość, narzędzia, wybór narzędzia, myślenie i metadane żądania ---
/** Wiadomość rozmowy: rola i treść jako tekst albo lista bloków. */
interface MessageParam {
  role: "user" | "assistant";
  content: string | ContentBlockParam[];
}

/** Definicja narzędzia: nazwa, opis i schemat wejścia w postaci JSON Schema. */
interface ToolDefinition {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
  cache_control?: CacheControl;
}

/** Sposób wyboru narzędzia: automatyczny, dowolne, wskazane albo żadne. */
type ToolChoice =
  | { type: "auto"; disable_parallel_tool_use?: boolean }
  | { type: "any"; disable_parallel_tool_use?: boolean }
  | { type: "tool"; name: string; disable_parallel_tool_use?: boolean }
  | { type: "none" };

/** Ustawienie myślenia: włączone z budżetem tokenów, adaptacyjne albo wyłączone. */
type ThinkingConfig = { type: "enabled"; budget_tokens: number } | { type: "adaptive" } | { type: "disabled" };

/** Metadane żądania przekazywane dostawcy. */
interface Metadata {
  user_id?: string;
}

// --- Parametry tworzenia wiadomości ---
/**
 * Parametry tworzenia wiadomości. Pole `betas` nie trafia do treści żądania — jest przenoszone
 * do nagłówka; pozostałe pola są serializowane w stałej kolejności.
 */
interface MessageCreateParams {
  model: string;
  max_tokens: number;
  messages: MessageParam[];
  system?: string | TextBlockParam[];
  tools?: ToolDefinition[];
  tool_choice?: ToolChoice;
  thinking?: ThinkingConfig;
  stop_sequences?: string[];
  temperature?: number;
  top_p?: number;
  top_k?: number;
  metadata?: Metadata;
  stream?: boolean;
  betas?: string[];
  output_config?: OutputConfig;
  /** Pole wycofane: klient przenosi je do `output_config.format` przed wysłaniem, jak pierwowzór. */
  output_format?: Record<string, unknown>;
}

/** Ustawienia odpowiedzi; `format` opisuje wymuszony format odpowiedzi (np. schemat JSON). */
interface OutputConfig {
  format?: Record<string, unknown>;
  [key: string]: unknown;
}

// --- Zużycie tokenów zwracane przez dostawcę ---
/** Podział tokenów zapisu cache na koszyki czasu życia. */
interface CacheCreation {
  ephemeral_5m_input_tokens: number;
  ephemeral_1h_input_tokens: number;
}

/**
 * Zużycie tokenów dokładnie w kształcie z drutu, bez przetwarzania: wejście, wyjście, zapis
 * i odczyt cache, podział zapisu na koszyki, warstwa usługi i użycie narzędzi serwerowych.
 */
interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number | null;
  cache_read_input_tokens: number | null;
  cache_creation?: CacheCreation | null;
  service_tier?: string | null;
  server_tool_use?: { web_search_requests: number } | null;
  iterations?: number | null;
}

// --- Bloki treści odpowiedzi, powód zakończenia i finalna wiadomość ---
/** Blok tekstowy odpowiedzi z opcjonalnymi cytowaniami. */
interface TextBlock {
  type: "text";
  text: string;
  citations?: unknown[] | null;
}

/** Blok wywołania narzędzia w odpowiedzi. */
interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** Blok myślenia w odpowiedzi wraz z podpisem. */
interface ThinkingBlock {
  type: "thinking";
  thinking: string;
  signature: string;
}

/** Blok myślenia zredagowanego w odpowiedzi. */
interface RedactedThinkingBlock {
  type: "redacted_thinking";
  data: string;
}

/** Dowolny blok treści odpowiedzi. */
type ContentBlock = TextBlock | ToolUseBlock | ThinkingBlock | RedactedThinkingBlock;

/** Powód zakończenia generowania; `null` przed zakończeniem strumienia. */
type StopReason = "end_turn" | "max_tokens" | "stop_sequence" | "tool_use" | "pause_turn" | "refusal" | null;

/**
 * Finalna wiadomość. `model` to nazwa użyta na drucie (alias klienta), `model_upstream` nazwa
 * po stronie dostawcy używana do cennika.
 */
interface Message {
  id: string;
  type: "message";
  role: "assistant";
  model: string;
  model_upstream: string;
  content: ContentBlock[];
  stop_reason: StopReason;
  stop_sequence: string | null;
  usage: Usage;
}

export type {
  CacheTtl,
  CacheControl,
  TextBlockParam,
  ImageSource,
  ImageBlockParam,
  ToolUseBlockParam,
  ToolResultBlockParam,
  ThinkingBlockParam,
  RedactedThinkingBlockParam,
  ContentBlockParam,
  MessageParam,
  ToolDefinition,
  ToolChoice,
  ThinkingConfig,
  Metadata,
  MessageCreateParams,
  CacheCreation,
  Usage,
  TextBlock,
  ToolUseBlock,
  ThinkingBlock,
  RedactedThinkingBlock,
  ContentBlock,
  StopReason,
  Message,
  OutputConfig,
};
