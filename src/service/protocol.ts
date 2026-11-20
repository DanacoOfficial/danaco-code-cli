// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy protokołu trybu usługi: wiersze JSON wymieniane z klientem po standardowym wejściu i
// wyjściu (wejście: wiadomość użytkownika, żądania i odpowiedzi sterujące; wyjście:
// inicjalizacja, zdarzenia strumienia, wiadomości, wynik tury) oraz treść żądań sterujących.
// Kształty są zgodne z pierwowzorem, a nazwy produktu są nazwami Danaco.

import type { Message, MessageParam } from "../sdk/types.ts";
import type { StreamEvent } from "../sdk/stream-events.ts";
import type { ViewModel } from "../view/index.ts";

type PermissionMode = "default" | "acceptEdits" | "bypassPermissions" | "plan" | "dontAsk" | "auto";

const PERMISSION_MODES: readonly PermissionMode[] = [
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
  "dontAsk",
  "auto",
];

type ResultSubtype =
  | "success"
  | "error_during_execution"
  | "error_max_turns"
  | "error_max_budget_usd"
  | "error_max_structured_output_retries";

const RESULT_SUBTYPES: readonly ResultSubtype[] = [
  "success",
  "error_during_execution",
  "error_max_turns",
  "error_max_budget_usd",
  "error_max_structured_output_retries",
];

const TERMINAL_REASONS = [
  "blocking_limit",
  "rapid_refill_breaker",
  "prompt_too_long",
  "image_error",
  "model_error",
  "api_error",
  "malformed_tool_use_exhausted",
  "aborted_streaming",
  "aborted_tools",
  "stop_hook_prevented",
  "hook_stopped",
  "tool_deferred",
  "max_turns",
  "background_requested",
  "completed",
  "budget_exhausted",
  "structured_output_retry_exhausted",
  "tool_deferred_unavailable",
  "turn_setup_failed",
] as const;

type TerminalReason = (typeof TERMINAL_REASONS)[number];

type MessageOrigin = Record<string, unknown>;

type MessagePriority = "now" | "next" | "later";

interface UserInputRow {
  type: "user";
  message: MessageParam;
  parent_tool_use_id: string | null;
  uuid?: string;
  session_id?: string;
  isSynthetic?: boolean;
  priority?: MessagePriority;
  origin?: MessageOrigin;
  [key: string]: unknown;
}

interface ControlRequestRow<Body = ControlRequestBody> {
  type: "control_request";
  request_id: string;
  request: Body;
}

interface ControlSuccess {
  subtype: "success";
  request_id: string;
  response?: Record<string, unknown>;
}

interface ControlFailure {
  subtype: "error";
  request_id: string;
  error: string;
  error_code?: string;
}

interface ControlResponseRow {
  type: "control_response";
  response: ControlSuccess | ControlFailure;
  uuid?: string;
}

interface ControlCancelRow {
  type: "control_cancel_request";
  request_id: string;
}

interface KeepAliveRow {
  type: "keep_alive";
}

interface UpdateEnvironmentRow {
  type: "update_environment_variables";
  variables: Record<string, string>;
  request_id?: string;
}

interface PassthroughInputRow {
  type: "assistant" | "system" | "bash_command" | "queued_notification" | "session_notice";
  [key: string]: unknown;
}

type InputRow =
  | UserInputRow
  | ControlRequestRow<Record<string, unknown>>
  | ControlCancelRow
  | ControlResponseRow
  | UpdateEnvironmentRow
  | PassthroughInputRow;

interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  webSearchRequests: number;
  costUSD: number;
  contextWindow: number;
  maxOutputTokens: number;
  thinkingTokens?: number;
}

interface PermissionDenial {
  tool_name: string;
  tool_use_id: string;
  tool_input: Record<string, unknown>;
}

interface ResultBase {
  type: "result";
  duration_ms: number;
  duration_api_ms: number;
  is_error: boolean;
  num_turns: number;
  stop_reason: string | null;
  total_cost_usd: number;
  usage: Record<string, unknown>;
  modelUsage?: Record<string, ModelUsage>;
  permission_denials: PermissionDenial[];
  terminal_reason?: TerminalReason;
  uuid: string;
  session_id: string;
}

interface SuccessResultRow extends ResultBase {
  subtype: "success";
  result: string;
  structured_output?: unknown;
}

interface ErrorResultRow extends ResultBase {
  subtype: Exclude<ResultSubtype, "success">;
  errors: string[];
}

type ResultRow = SuccessResultRow | ErrorResultRow;

interface InitMcpServer {
  name: string;
  status: string;
  source?: string;
}

interface InitPlugin {
  name: string;
  path: string;
  source?: string;
  version?: string;
}

interface InitRow {
  type: "system";
  subtype: "init";
  protocol_version: string;
  danaco_code_version: string;
  apiKeySource: string;
  cwd: string;
  tools: string[];
  mcp_servers: InitMcpServer[];
  model: string;
  permissionMode: PermissionMode;
  slash_commands: string[];
  output_style: string;
  skills: string[];
  plugins: InitPlugin[];
  agents?: string[];
  betas?: string[];
  uuid: string;
  session_id: string;
}

interface StreamEventRow {
  type: "stream_event";
  event: StreamEvent;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
}

interface AssistantRow {
  type: "assistant";
  message: Message;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
}

interface UserOutputRow {
  type: "user";
  message: MessageParam;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
  isSynthetic?: boolean;
  tool_use_result?: unknown;
}

interface ToolViewRow {
  type: "system";
  subtype: "tool_view";
  tool_use_id: string;
  view: ViewModel;
  uuid: string;
  session_id: string;
}

/** Zdarzenie doręczenia narzędzia natywnego dla Operatora: zadanie `work-N`, rodzaj zdarzenia i widoku oraz model widoku. */
interface ToolDeliveryRow {
  type: "system";
  subtype: "tool_delivery";
  work_id: string;
  tool: string;
  command: string | null;
  event: "result" | "timer" | "status" | "notice" | "operator" | "definition" | "escalation" | "assistant";
  view_kind: string;
  state?: string;
  is_error?: boolean;
  result_path?: string;
  /** `false`: zdarzenie zadania Operatora albo okna asystenta, które nie wchodzi do kontekstu agenta. */
  in_context: boolean;
  at: number;
  view: ViewModel;
  uuid: string;
  session_id: string;
}

interface ToolUseSummaryRow {
  type: "tool_use_summary";
  summary: string;
  preceding_tool_use_ids: string[];
  uuid: string;
  session_id: string;
}

interface CompactMetadata {
  trigger: "manual" | "auto";
  pre_tokens: number;
  post_tokens?: number;
  duration_ms?: number;
}

interface CompactBoundaryRow {
  type: "system";
  subtype: "compact_boundary";
  compact_metadata: CompactMetadata;
  uuid: string;
  session_id: string;
}

interface SystemRow {
  type: "system";
  subtype: string;
  uuid: string;
  session_id: string;
  [key: string]: unknown;
}

type OutputRow =
  | InitRow
  | ToolViewRow
  | ToolDeliveryRow
  | ToolUseSummaryRow
  | CompactBoundaryRow
  | SystemRow
  | StreamEventRow
  | AssistantRow
  | UserOutputRow
  | ResultRow
  | ControlRequestRow<OutboundRequestBody>
  | ControlResponseRow
  | ControlCancelRow
  | KeepAliveRow;

interface InitializeRequest {
  subtype: "initialize";
  hooks?: Record<string, { matcher?: string; hookCallbackIds: string[]; timeout?: number }[]>;
  sdkMcpServers?: string[];
  webSearchIsolationExemptMcpServers?: string[];
  jsonSchema?: Record<string, unknown>;
  systemPrompt?: string[];
  appendSystemPrompt?: string;
  agents?: Record<string, unknown>;
  skills?: string[];
  title?: string;
  promptSuggestions?: boolean;
  managedSettings?: Record<string, unknown>;
}

interface InterruptRequest {
  subtype: "interrupt";
  reason?: string;
  cancel_queued?: boolean;
  send_now?: boolean;
  message_uuid?: string;
}

interface EndSessionRequest {
  subtype: "end_session";
}

interface SetPermissionModeRequest {
  subtype: "set_permission_mode";
  mode: PermissionMode;
}

interface SetModelRequest {
  subtype: "set_model";
  model?: string;
}

interface SetMaxThinkingTokensRequest {
  subtype: "set_max_thinking_tokens";
  max_thinking_tokens?: number | null;
  thinking_display?: string | null;
}

interface HookCallbackRequest {
  subtype: "hook_callback";
  callback_id: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
}

interface McpMessageRequest {
  subtype: "mcp_message";
  server_name: string;
  message: Record<string, unknown>;
}

interface McpSetServersRequest {
  subtype: "mcp_set_servers";
  servers: Record<string, Record<string, unknown>>;
}

interface McpReadResourceRequest {
  subtype: "mcp_read_resource";
  serverName: string;
  uri: string;
}

interface McpCallRequest {
  subtype: "mcp_call";
  tool: string;
  arguments?: Record<string, unknown>;
  timeout_ms?: number;
  result_not_for_model?: boolean;
}

interface SetMcpPermissionModeOverrideRequest {
  subtype: "set_mcp_permission_mode_override";
  serverName: string;
  mode: PermissionMode | null;
  askForTools?: { name: string }[] | null;
}

interface RewindConversationRequest {
  subtype: "rewind_conversation";
  target_message_uuid: string;
  last_seen_user_message_uuid?: string;
  expires_at?: number | string;
  allow_summarized_target?: boolean;
  allow_assistant_target?: boolean;
}

interface RewindFilesRequest {
  subtype: "rewind_files";
  user_message_id: string;
  dry_run?: boolean;
}

interface RunToolRequest {
  subtype: "run_tool";
  name: string;
  input: Record<string, unknown>;
}

interface RunToolResult {
  view: ViewModel;
  text?: string;
  data?: unknown;
  isError?: boolean;
}

interface QueryRequest {
  subtype:
    | "mcp_status"
    | "get_context_usage"
    | "get_session_cost"
    | "get_settings"
    | "get_status"
    | "list_models"
    | "get_plan"
    | "background_tasks"
    | "cancel_async_message"
    | "stop_task"
    | "mcp_toggle"
    | "mcp_reconnect"
    | "apply_flag_settings"
    | "set_cwd"
    | "reload_plugins";
  [key: string]: unknown;
}

type ControlRequestBody =
  | InitializeRequest
  | InterruptRequest
  | EndSessionRequest
  | SetPermissionModeRequest
  | SetModelRequest
  | SetMaxThinkingTokensRequest
  | HookCallbackRequest
  | McpMessageRequest
  | McpSetServersRequest
  | McpReadResourceRequest
  | McpCallRequest
  | SetMcpPermissionModeOverrideRequest
  | RewindConversationRequest
  | RewindFilesRequest
  | RunToolRequest
  | QueryRequest;

interface CanUseToolRequest {
  subtype: "can_use_tool";
  tool_name: string;
  input: Record<string, unknown>;
  tool_use_id: string;
  permission_suggestions?: Record<string, unknown>[];
  blocked_path?: string;
  decision_reason?: string;
  title?: string;
  display_name?: string;
  description?: string;
  agent_id?: string;
  view?: ViewModel;
}

interface ElicitationRequest {
  subtype: "elicitation";
  mcp_server_name: string;
  message: string;
  mode?: "form" | "url";
  url?: string;
  elicitation_id?: string;
  requested_schema?: Record<string, unknown>;
  property_order?: string[];
  title?: string;
  display_name?: string;
  description?: string;
}

interface HookCallbackOutbound {
  subtype: "hook_callback";
  callback_id: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
}

type OutboundRequestBody =
  | CanUseToolRequest
  | HookCallbackOutbound
  | McpMessageRequest
  | ElicitationRequest;

type ElicitationResult =
  | { action: "accept"; content?: Record<string, unknown> }
  | { action: "decline" }
  | { action: "cancel" };

type DecisionClassification = "user_temporary" | "user_permanent" | "user_reject";

type PermissionResult =
  | {
      behavior: "allow";
      updatedInput?: Record<string, unknown>;
      updatedPermissions?: Record<string, unknown>[];
      toolUseID?: string;
      decisionClassification?: DecisionClassification;
    }
  | {
      behavior: "deny";
      message: string;
      interrupt?: boolean;
      toolUseID?: string;
      decisionClassification?: DecisionClassification;
    };

export { PERMISSION_MODES, RESULT_SUBTYPES, TERMINAL_REASONS };
// Kontrakt okien Operatora (żądania `operator_*` i wiersz `operator_event`) opisuje moduł `./operator.ts`.
export type { OperatorEventRow, OperatorRequest } from "./operator.ts";
export type {
  PermissionMode,
  ResultSubtype,
  TerminalReason,
  MessageOrigin,
  MessagePriority,
  UserInputRow,
  ControlRequestRow,
  ControlSuccess,
  ControlFailure,
  ControlResponseRow,
  ControlCancelRow,
  KeepAliveRow,
  UpdateEnvironmentRow,
  PassthroughInputRow,
  InputRow,
  ModelUsage,
  PermissionDenial,
  ResultBase,
  SuccessResultRow,
  ErrorResultRow,
  ResultRow,
  InitMcpServer,
  InitPlugin,
  InitRow,
  StreamEventRow,
  AssistantRow,
  UserOutputRow,
  ToolViewRow,
  ToolDeliveryRow,
  ToolUseSummaryRow,
  CompactMetadata,
  CompactBoundaryRow,
  SystemRow,
  OutputRow,
  InitializeRequest,
  InterruptRequest,
  EndSessionRequest,
  SetPermissionModeRequest,
  SetModelRequest,
  SetMaxThinkingTokensRequest,
  HookCallbackRequest,
  McpMessageRequest,
  McpSetServersRequest,
  McpReadResourceRequest,
  McpCallRequest,
  SetMcpPermissionModeOverrideRequest,
  RewindConversationRequest,
  RewindFilesRequest,
  RunToolRequest,
  RunToolResult,
  QueryRequest,
  ControlRequestBody,
  CanUseToolRequest,
  HookCallbackOutbound,
  ElicitationRequest,
  ElicitationResult,
  OutboundRequestBody,
  DecisionClassification,
  PermissionResult,
};
