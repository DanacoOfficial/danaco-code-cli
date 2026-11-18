// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów protokołu trybu usługi. Odpowiada za kształt wierszy JSON wymienianych z klientem
// po standardowym wejściu i wyjściu: wiersze wejścia (wiadomość użytkownika, żądania i odpowiedzi
// sterujące), wiersze wyjścia (inicjalizacja, zdarzenia strumienia, wiadomości, wynik tury) oraz
// treść żądań sterujących rdzenia protokołu. Kształty zgadzają się z pierwowzorem, a nazwy z
// nazwą produktu zastąpiono nazwami Danaco.

import type { Message, MessageParam } from "../sdk/types.ts";
import type { StreamEvent } from "../sdk/stream-events.ts";
import type { ViewModel } from "../view/index.ts";

// --- Pojęcia wspólne ---
/** Tryb uprawnień sesji: sposób traktowania wywołań narzędzi wymagających zgody. */
type PermissionMode = "default" | "acceptEdits" | "bypassPermissions" | "plan" | "dontAsk" | "auto";

/** Dozwolone tryby uprawnień w kolejności z pierwowzoru. */
const PERMISSION_MODES: readonly PermissionMode[] = [
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
  "dontAsk",
  "auto",
];

/** Podtyp wiersza wyniku tury. */
type ResultSubtype =
  | "success"
  | "error_during_execution"
  | "error_max_turns"
  | "error_max_budget_usd"
  | "error_max_structured_output_retries";

/** Dozwolone podtypy wyniku tury. */
const RESULT_SUBTYPES: readonly ResultSubtype[] = [
  "success",
  "error_during_execution",
  "error_max_turns",
  "error_max_budget_usd",
  "error_max_structured_output_retries",
];

/** Przyczyny zakończenia pętli zapytania podawane w polu `terminal_reason`. */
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

/** Przyczyna zakończenia pętli zapytania. */
type TerminalReason = (typeof TERMINAL_REASONS)[number];

/** Pochodzenie wiadomości użytkownika; wartość nieznana jest przenoszona bez zmian. */
type MessageOrigin = Record<string, unknown>;

/** Priorytet wiadomości użytkownika w kolejce tury. */
type MessagePriority = "now" | "next" | "later";

// --- Wiersze wejścia ---
/** Wiersz z wiadomością użytkownika; `priority` ustala kolejność względem trwającej tury. */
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

/** Koperta żądania sterującego wysyłanego przez dowolną ze stron. */
interface ControlRequestRow<Body = ControlRequestBody> {
  type: "control_request";
  request_id: string;
  request: Body;
}

/** Odpowiedź pozytywna na żądanie sterujące. */
interface ControlSuccess {
  subtype: "success";
  request_id: string;
  response?: Record<string, unknown>;
}

/** Odpowiedź odmowna na żądanie sterujące z opisem błędu dla człowieka. */
interface ControlFailure {
  subtype: "error";
  request_id: string;
  error: string;
  error_code?: string;
}

/** Koperta odpowiedzi na żądanie sterujące. */
interface ControlResponseRow {
  type: "control_response";
  response: ControlSuccess | ControlFailure;
  uuid?: string;
}

/** Wycofanie własnego żądania sterującego, na którego odpowiedź nadawca już nie czeka. */
interface ControlCancelRow {
  type: "control_cancel_request";
  request_id: string;
}

/** Puls żywotności wysyłany przez dowolną ze stron; odbiorca go pomija. */
interface KeepAliveRow {
  type: "keep_alive";
}

/** Aktualizacja zmiennych środowiska w trakcie sesji; wartości muszą być napisami. */
interface UpdateEnvironmentRow {
  type: "update_environment_variables";
  variables: Record<string, string>;
  request_id?: string;
}

/** Wiersz wejścia o typie znanym protokołowi, lecz nieobsługiwanym przez rdzeń trybu usługi. */
interface PassthroughInputRow {
  type: "assistant" | "system" | "bash_command" | "queued_notification" | "session_notice";
  [key: string]: unknown;
}

/** Wiersz wejścia, który czytnik zwraca pętli trybu usługi. */
type InputRow =
  | UserInputRow
  | ControlRequestRow<Record<string, unknown>>
  | ControlCancelRow
  | ControlResponseRow
  | UpdateEnvironmentRow
  | PassthroughInputRow;

// --- Wiersze wyjścia ---
/** Tokeny jednej odpowiedzi modelu zapisywane w wyniku tury. */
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

/** Odmowa uprawnienia zapisywana w wyniku tury. */
interface PermissionDenial {
  tool_name: string;
  tool_use_id: string;
  tool_input: Record<string, unknown>;
}

/** Pola wspólne wierszy wyniku tury. */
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

/** Wynik udanej tury z tekstem odpowiedzi. */
interface SuccessResultRow extends ResultBase {
  subtype: "success";
  result: string;
  structured_output?: unknown;
}

/** Wynik tury zakończonej błędem; `errors` zawiera opisy błędów. */
interface ErrorResultRow extends ResultBase {
  subtype: Exclude<ResultSubtype, "success">;
  errors: string[];
}

/** Wiersz wyniku tury. */
type ResultRow = SuccessResultRow | ErrorResultRow;

/** Serwer MCP w wierszu inicjalizacji: nazwa i stan połączenia. */
interface InitMcpServer {
  name: string;
  status: string;
  source?: string;
}

/** Wtyczka w wierszu inicjalizacji. */
interface InitPlugin {
  name: string;
  path: string;
  source?: string;
  version?: string;
}

/**
 * Wiersz `system/init` zapowiadający sesję. Pole `protocol_version` jest rozszerzeniem względem
 * pierwowzoru: klient porównuje je z własną wersją protokołu.
 */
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

/** Zdarzenie strumienia API przekazywane klientowi w trakcie odpowiedzi modelu. */
interface StreamEventRow {
  type: "stream_event";
  event: StreamEvent;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
}

/** Pełna wiadomość asystenta po zakończeniu odpowiedzi modelu. */
interface AssistantRow {
  type: "assistant";
  message: Message;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
}

/** Wiersz użytkownika zapisywany przez silnik: wyniki narzędzi albo powtórzona wiadomość. */
interface UserOutputRow {
  type: "user";
  message: MessageParam;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
  isSynthetic?: boolean;
  tool_use_result?: unknown;
}

/**
 * Wiersz `system/tool_view` niosący widok narzędzia: rozszerzenie względem pierwowzoru, którego
 * wiersz `assistant` pozostaje bez zmian. Klient łączy widok z wywołaniem po `tool_use_id`.
 */
interface ToolViewRow {
  type: "system";
  subtype: "tool_view";
  tool_use_id: string;
  view: ViewModel;
  uuid: string;
  session_id: string;
}

/** Wiersz systemowy o podtypie nieopisanym osobno, np. `status` albo `compact_boundary`. */
interface SystemRow {
  type: "system";
  subtype: string;
  uuid: string;
  session_id: string;
  [key: string]: unknown;
}

/** Wiersz wyjścia zapisywany przez silnik na standardowe wyjście. */
type OutputRow =
  | InitRow
  | ToolViewRow
  | SystemRow
  | StreamEventRow
  | AssistantRow
  | UserOutputRow
  | ResultRow
  | ControlRequestRow<OutboundRequestBody>
  | ControlResponseRow
  | ControlCancelRow
  | KeepAliveRow;

// --- Treść żądań sterujących klienta do silnika ---
/** Inicjalizacja sesji: hooki, serwery MCP, schemat wyniku, prompty i agenci. */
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

/** Przerwanie trwającej tury. */
interface InterruptRequest {
  subtype: "interrupt";
  reason?: string;
  cancel_queued?: boolean;
  send_now?: boolean;
  message_uuid?: string;
}

/** Zakończenie sesji. */
interface EndSessionRequest {
  subtype: "end_session";
}

/** Zmiana trybu uprawnień. */
interface SetPermissionModeRequest {
  subtype: "set_permission_mode";
  mode: PermissionMode;
}

/** Zmiana modelu sesji. */
interface SetModelRequest {
  subtype: "set_model";
  model?: string;
}

/** Zmiana budżetu myślenia. */
interface SetMaxThinkingTokensRequest {
  subtype: "set_max_thinking_tokens";
  max_thinking_tokens?: number | null;
  thinking_display?: string | null;
}

/** Wynik wywołania zwrotnego hooka zwrócony przez klienta. */
interface HookCallbackRequest {
  subtype: "hook_callback";
  callback_id: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
}

/** Wiadomość JSON-RPC serwera MCP hostowanego przez klienta; płynie w obu kierunkach. */
interface McpMessageRequest {
  subtype: "mcp_message";
  server_name: string;
  message: Record<string, unknown>;
}

/** Zastąpienie zestawu serwerów MCP hostowanych przez klienta. */
interface McpSetServersRequest {
  subtype: "mcp_set_servers";
  servers: Record<string, Record<string, unknown>>;
}

/**
 * Wykonanie narzędzia z rejestru na żądanie klienta (panele klienta okienkowego): rozszerzenie
 * względem pierwowzoru. Narzędzie przechodzi tę samą bramkę uprawnień co wywołania modelu.
 */
interface RunToolRequest {
  subtype: "run_tool";
  name: string;
  input: Record<string, unknown>;
}

/** Wynik `run_tool` w odpowiedzi pozytywnej: widok, tekst, dane i znacznik błędu narzędzia. */
interface RunToolResult {
  view: ViewModel;
  text?: string;
  data?: unknown;
  isError?: boolean;
}

/** Żądanie bez parametrów albo z parametrami zapytania o stan. */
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
    | "rewind_files"
    | "set_cwd"
    | "reload_plugins";
  [key: string]: unknown;
}

/** Treść żądania sterującego wysyłanego przez klienta do silnika. */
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
  | RunToolRequest
  | QueryRequest;

// --- Treść żądań sterujących silnika do klienta ---
/** Prośba o decyzję w sprawie wywołania narzędzia; klient odpowiada `PermissionResult`. */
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

/** Wywołanie hooka zarejestrowanego przez klienta w `initialize`. */
interface HookCallbackOutbound {
  subtype: "hook_callback";
  callback_id: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
}

/** Treść żądania sterującego silnika do klienta. */
type OutboundRequestBody = CanUseToolRequest | HookCallbackOutbound | McpMessageRequest;

/** Klasyfikacja decyzji o uprawnieniu przekazywana do telemetrii. */
type DecisionClassification = "user_temporary" | "user_permanent" | "user_reject";

/** Decyzja klienta o wywołaniu narzędzia: zgoda z ewentualnie zmienionym wejściem albo odmowa. */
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
  RunToolRequest,
  RunToolResult,
  QueryRequest,
  ControlRequestBody,
  CanUseToolRequest,
  HookCallbackOutbound,
  OutboundRequestBody,
  DecisionClassification,
  PermissionResult,
};
