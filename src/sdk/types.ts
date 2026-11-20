// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: types (sektor SDK Danaco Code).
// Odpowiedzialność: moduł definiuje typy protokołu API wiadomości, obejmujące bloki treści,
//   parametry tworzenia wiadomości, definicje narzędzi, sterowanie pamięcią podręczną, zużycie
//   tokenów oraz finalną wiadomość.
// Zależności: brak zależności modułowych; moduł zawiera wyłącznie deklaracje typów.

type CacheTtl = "5m" | "1h";

/** Znacznik punktu cache na bloku; `scope` równe `global` oznacza wpis współdzielony dla statycznych bloków systemu. */
interface CacheControl {
  type: "ephemeral";
  ttl?: CacheTtl;
  scope?: "global";
}

interface RequestCacheControl {
  type: "ephemeral";
  ttl?: CacheTtl;
  evict_on_complete: true;
}

interface TextBlockParam {
  type: "text";
  text: string;
  cache_control?: CacheControl;
}

interface ImageSource {
  type: "base64" | "url";
  media_type?: string;
  data?: string;
  url?: string;
}

interface ImageBlockParam {
  type: "image";
  source: ImageSource;
  cache_control?: CacheControl;
}

interface ToolUseBlockParam {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
  cache_control?: CacheControl;
}

interface ToolResultBlockParam {
  type: "tool_result";
  tool_use_id: string;
  content?: string | Array<TextBlockParam | ImageBlockParam>;
  is_error?: boolean;
  cache_control?: CacheControl;
}

interface ThinkingBlockParam {
  type: "thinking";
  thinking: string;
  signature: string;
}

interface RedactedThinkingBlockParam {
  type: "redacted_thinking";
  data: string;
}

type ContentBlockParam =
  | TextBlockParam
  | ImageBlockParam
  | ToolUseBlockParam
  | ToolResultBlockParam
  | ThinkingBlockParam
  | RedactedThinkingBlockParam;

interface MessageParam {
  role: "user" | "assistant";
  content: string | ContentBlockParam[];
}

interface ToolDefinition {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
  cache_control?: CacheControl;
}

type ToolChoice =
  | { type: "auto"; disable_parallel_tool_use?: boolean }
  | { type: "any"; disable_parallel_tool_use?: boolean }
  | { type: "tool"; name: string; disable_parallel_tool_use?: boolean }
  | { type: "none" };

/** Ustawienie myślenia: włączone z budżetem tokenów, adaptacyjne albo wyłączone. */
type ThinkingConfig = { type: "enabled"; budget_tokens: number } | { type: "adaptive" } | { type: "disabled" };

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
  /** Pole wycofane: przenoszone do `output_config.format` przed wysłaniem. */
  output_format?: Record<string, unknown>;
  context_management?: ContextManagement;
}

/** Edycja kontekstu po stronie serwera udostępniana przez funkcję beta zarządzania kontekstem. */
type ContextEdit =
  | {
      type: "clear_tool_uses_20250919";
      trigger: { type: "tool_uses"; value: number };
      keep: { type: "tool_uses"; value: number };
      clear_at_least: { type: "input_tokens"; value: number };
      exclude_tools: string[];
    }
  | { type: "clear_thinking_20251015"; keep: "all" };

interface ContextManagement {
  edits: ContextEdit[];
}

/** Ustawienia odpowiedzi; `format` opisuje wymuszony format odpowiedzi (np. schemat JSON). */
interface OutputConfig {
  format?: Record<string, unknown>;
  [key: string]: unknown;
}

interface CacheCreation {
  ephemeral_5m_input_tokens: number;
  ephemeral_1h_input_tokens: number;
}

/** Zużycie tokenów w kształcie z drutu, bez przetwarzania. */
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

interface TextBlock {
  type: "text";
  text: string;
  citations?: unknown[] | null;
}

interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
}

interface ThinkingBlock {
  type: "thinking";
  thinking: string;
  signature: string;
}

interface RedactedThinkingBlock {
  type: "redacted_thinking";
  data: string;
}

type ContentBlock = TextBlock | ToolUseBlock | ThinkingBlock | RedactedThinkingBlock;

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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
