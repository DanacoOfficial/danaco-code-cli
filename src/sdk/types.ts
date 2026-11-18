// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów drutu. Odpowiada za kształt żądania i odpowiedzi API wiadomości: bloki treści,
// parametry tworzenia wiadomości, narzędzia, sterowanie cache, zużycie tokenów i finalną wiadomość.

// --- Sterowanie cache i bloki treści żądania ---
type CacheTtl = "5m" | "1h";

interface CacheControl {
  type: "ephemeral";
  ttl?: CacheTtl;
  scope?: "global";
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

// --- Wiadomość, narzędzia, wybór narzędzia, myślenie i metadane żądania ---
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

type ThinkingConfig = { type: "enabled"; budget_tokens: number } | { type: "disabled" };

interface Metadata {
  user_id?: string;
}

// --- Parametry tworzenia wiadomości (pole betas trafia do nagłówka, nie do treści) ---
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
}

// --- Zużycie tokenów zwracane przez dostawcę, przekazywane bez przetwarzania ---
interface CacheCreation {
  ephemeral_5m_input_tokens: number;
  ephemeral_1h_input_tokens: number;
}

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
};
