// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/sdk/src/types.ts
// Responsibility:   moduł definiuje typy protokołu API wiadomości, obejmujące bloki treści, parametry tworzenia wiadomości, definicje narzędzi, sterowanie pamięcią podręczną, zużycie tokenów oraz finalną wiadomość.
// Dependencies:     brak zależności modułowych; moduł zawiera wyłącznie deklaracje typów.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Czas ważności wpisu pamięci podręcznej żądania: pięć minut albo godzina. */
type CacheTtl = "5m" | "1h";

/** Znacznik punktu cache na bloku; `scope` równe `global` oznacza wpis współdzielony dla statycznych bloków systemu. */
interface CacheControl {
  type: "ephemeral";
  ttl?: CacheTtl;
  scope?: "global";
}

/**
 * To sterowanie pamięcią podręczną na poziomie żądania: czas ważności oraz wywłaszczenie po
 * zakończeniu.
 */
interface RequestCacheControl {
  type: "ephemeral";
  ttl?: CacheTtl;
  evict_on_complete: true;
}

/** To blok tekstowy w parametrach wiadomości, z opcjonalnym znacznikiem pamięci podręcznej. */
interface TextBlockParam {
  type: "text";
  text: string;
  cache_control?: CacheControl;
}

/** To źródło obrazu w bloku obrazu: dane zakodowane w formacie base64 albo adres URL. */
interface ImageSource {
  type: "base64" | "url";
  media_type?: string;
  data?: string;
  url?: string;
}

/** To blok obrazu w parametrach wiadomości, z opcjonalnym znacznikiem pamięci podręcznej. */
interface ImageBlockParam {
  type: "image";
  source: ImageSource;
  cache_control?: CacheControl;
}

/**
 * To blok wywołania narzędzia w parametrach wiadomości asystenta: identyfikator, nazwa i dane
 * wejściowe.
 */
interface ToolUseBlockParam {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
  cache_control?: CacheControl;
}

/**
 * To blok wyniku narzędzia w parametrach wiadomości użytkownika, powiązany z wywołaniem przez
 * identyfikator.
 */
interface ToolResultBlockParam {
  type: "tool_result";
  tool_use_id: string;
  content?: string | Array<TextBlockParam | ImageBlockParam>;
  is_error?: boolean;
  cache_control?: CacheControl;
}

/** To blok rozumowania w parametrach wiadomości wraz z podpisem potwierdzającym jego pochodzenie. */
interface ThinkingBlockParam {
  type: "thinking";
  thinking: string;
  signature: string;
}

/** To zredagowany blok rozumowania w parametrach wiadomości, przenoszony jako dane nieprzejrzyste. */
interface RedactedThinkingBlockParam {
  type: "redacted_thinking";
  data: string;
}

/** To suma typów bloków treści dopuszczalnych w parametrach wiadomości. */
type ContentBlockParam =
  | TextBlockParam
  | ImageBlockParam
  | ToolUseBlockParam
  | ToolResultBlockParam
  | ThinkingBlockParam
  | RedactedThinkingBlockParam;

/** To pojedyncza wiadomość żądania: rola oraz treść w postaci tekstu albo listy bloków. */
interface MessageParam {
  role: "user" | "assistant";
  content: string | ContentBlockParam[];
}

/** To definicja narzędzia przekazywana modelowi: nazwa, opis oraz schemat danych wejściowych. */
interface ToolDefinition {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
  cache_control?: CacheControl;
}

/**
 * Sposób wyboru narzędzia przez model: automatyczny, dowolne narzędzie albo narzędzie wskazane
 * nazwą.
 */
type ToolChoice =
  | { type: "auto"; disable_parallel_tool_use?: boolean }
  | { type: "any"; disable_parallel_tool_use?: boolean }
  | { type: "tool"; name: string; disable_parallel_tool_use?: boolean }
  | { type: "none" };

/** To ustawienie myślenia: włączone z budżetem tokenów, adaptacyjne albo wyłączone. */
type ThinkingConfig = { type: "enabled"; budget_tokens: number } | { type: "adaptive" } | { type: "disabled" };

/** To metadane żądania, w tym opcjonalny identyfikator użytkownika. */
interface Metadata {
  user_id?: string;
}

/** Parametry tworzenia wiadomości; `betas` trafia do nagłówka, pozostałe pola są serializowane w stałej kolejności. */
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
  cache_control?: RequestCacheControl;
  output_config?: OutputConfig;
  /** To pole wycofane: przenoszone do `output_config.format` przed wysłaniem. */
  output_format?: Record<string, unknown>;
  context_management?: ContextManagement;
}

/** To edycja kontekstu po stronie serwera udostępniana przez funkcję beta zarządzania kontekstem. */
type ContextEdit =
  | {
      type: "clear_tool_uses_20250919";
      trigger: { type: "tool_uses"; value: number };
      keep: { type: "tool_uses"; value: number };
      clear_at_least: { type: "input_tokens"; value: number };
      exclude_tools: string[];
    }
  | { type: "clear_thinking_20251015"; keep: "all" };

/** To ustawienia zarządzania kontekstem: lista edycji kontekstu wykonywanych po stronie dostawcy. */
interface ContextManagement {
  edits: ContextEdit[];
}

/** Ustawienia odpowiedzi; `format` opisuje wymuszony format odpowiedzi (na przykład schemat JSON). */
interface OutputConfig {
  format?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Liczba tokenów zapisanych w pamięci podręcznej z podziałem na czas ważności pięciu minut i
 * jednej godziny.
 */
interface CacheCreation {
  ephemeral_5m_input_tokens: number;
  ephemeral_1h_input_tokens: number;
}

/** To zużycie tokenów w kształcie z drutu, bez przetwarzania. */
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

/** To blok tekstowy w odpowiedzi modelu, z opcjonalnymi cytowaniami. */
interface TextBlock {
  type: "text";
  text: string;
  citations?: unknown[] | null;
}

/** To blok wywołania narzędzia w odpowiedzi modelu: identyfikator, nazwa i dane wejściowe. */
interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** To blok rozumowania w odpowiedzi modelu wraz z podpisem. */
interface ThinkingBlock {
  type: "thinking";
  thinking: string;
  signature: string;
}

/** To zredagowany blok rozumowania w odpowiedzi modelu. */
interface RedactedThinkingBlock {
  type: "redacted_thinking";
  data: string;
}

/** To suma typów bloków treści występujących w odpowiedzi modelu. */
type ContentBlock = TextBlock | ToolUseBlock | ThinkingBlock | RedactedThinkingBlock;

/**
 * Przyczyna zakończenia generowania odpowiedzi; wartość `null` oznacza odpowiedź niezakończoną.
 */
type StopReason = "end_turn" | "max_tokens" | "stop_sequence" | "tool_use" | "pause_turn" | "refusal" | null;

/** Finalna wiadomość: `model` to nazwa z drutu (alias klienta), `model_upstream` nazwa dostawcy do cennika. */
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
  RequestCacheControl,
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
  ContextEdit,
  ContextManagement,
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
