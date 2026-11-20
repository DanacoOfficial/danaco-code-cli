// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: service/protocol (sektor service Danaco Code).
// Odpowiedzialność: moduł definiuje typy protokołu trybu usługi, czyli wiersze JSON wymieniane z
//   klientem po standardowym wejściu i wyjściu. Wejście obejmuje wiadomość użytkownika oraz żądania
//   i odpowiedzi sterujące, a wyjście inicjalizację, zdarzenia strumienia, wiadomości oraz wynik tury;
//   moduł definiuje także treść żądań sterujących.
// Zależności: typy `Message` i `MessageParam` z sektora SDK; typ `StreamEvent` z modułu zdarzeń
//   strumienia; typ `ViewModel` z modułu widoku.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Message, MessageParam } from "../sdk/types.ts";
import type { StreamEvent } from "../sdk/stream-events.ts";
import type { ViewModel } from "../view/index.ts";

/** Tryb uprawnień sesji określający sposób rozstrzygania żądań użycia narzędzi. */
type PermissionMode = "default" | "acceptEdits" | "bypassPermissions" | "plan" | "dontAsk" | "auto";

/** Lista wszystkich dozwolonych trybów uprawnień sesji. */
const PERMISSION_MODES: readonly PermissionMode[] = [
  "default",
  "acceptEdits",
  "bypassPermissions",
  "plan",
  "dontAsk",
  "auto",
];

/** Podtyp wiersza wyniku tury określający sposób jej zakończenia. */
type ResultSubtype =
  | "success"
  | "error_during_execution"
  | "error_max_turns"
  | "error_max_budget_usd"
  | "error_max_structured_output_retries";

/** Lista wszystkich podtypów wiersza wyniku tury. */
const RESULT_SUBTYPES: readonly ResultSubtype[] = [
  "success",
  "error_during_execution",
  "error_max_turns",
  "error_max_budget_usd",
  "error_max_structured_output_retries",
];

/** Lista przyczyn zakończenia tury raportowanych w wierszu wyniku. */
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

/** Przyczyna zakończenia tury należąca do listy przyczyn terminalnych. */
type TerminalReason = (typeof TERMINAL_REASONS)[number];

/** Opis pochodzenia wiadomości w postaci rekordu pól. */
type MessageOrigin = Record<string, unknown>;

/** Priorytet wiadomości w kolejce wejścia: natychmiastowy, następny albo późniejszy. */
type MessagePriority = "now" | "next" | "later";

/** Wiersz wejścia z wiadomością użytkownika wraz z metadanymi pochodzenia i priorytetu. */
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

/** Wiersz żądania sterującego z identyfikatorem żądania i jego treścią. */
interface ControlRequestRow<Body = ControlRequestBody> {
  type: "control_request";
  request_id: string;
  request: Body;
}

/** Pozytywna odpowiedź sterująca z opcjonalnym ładunkiem odpowiedzi. */
interface ControlSuccess {
  subtype: "success";
  request_id: string;
  response?: Record<string, unknown>;
}

/** Negatywna odpowiedź sterująca z opisem błędu i opcjonalnym kodem błędu. */
interface ControlFailure {
  subtype: "error";
  request_id: string;
  error: string;
  error_code?: string;
}

/** Wiersz odpowiedzi sterującej zawierający odpowiedź pozytywną albo negatywną. */
interface ControlResponseRow {
  type: "control_response";
  response: ControlSuccess | ControlFailure;
  uuid?: string;
}

/** Wiersz anulowania żądania sterującego o wskazanym identyfikatorze. */
interface ControlCancelRow {
  type: "control_cancel_request";
  request_id: string;
}

/** Wiersz podtrzymania połączenia niezawierający dodatkowej treści. */
interface KeepAliveRow {
  type: "keep_alive";
}

/** Wiersz aktualizacji konfiguracji zmiennych środowiskowych sesji. */
interface UpdateEnvironmentRow {
  type: "update_environment_variables";
  variables: Record<string, string>;
  request_id?: string;
}

/** Wiersz wejścia przekazywany bez zmian do dalszej obsługi sesji. */
interface PassthroughInputRow {
  type: "assistant" | "system" | "bash_command" | "queued_notification" | "session_notice";
  [key: string]: unknown;
}

/** Suma typów wierszy wejścia przyjmowanych z kanału wejściowego usługi. */
type InputRow =
  | UserInputRow
  | ControlRequestRow<Record<string, unknown>>
  | ControlCancelRow
  | ControlResponseRow
  | UpdateEnvironmentRow
  | PassthroughInputRow;

/** Zużycie tokenów i koszt pojedynczego modelu wraz z jego granicami. */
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

/** Zapis odmowy uprawnienia dla narzędzia wraz z jego danymi wejściowymi. */
interface PermissionDenial {
  tool_name: string;
  tool_use_id: string;
  tool_input: Record<string, unknown>;
}

/** Wspólna część wiersza wyniku tury niezależna od sposobu jej zakończenia. */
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

/** Wiersz wyniku tury zakończonej powodzeniem wraz z tekstem odpowiedzi. */
interface SuccessResultRow extends ResultBase {
  subtype: "success";
  result: string;
  structured_output?: unknown;
}

/** Wiersz wyniku tury zakończonej błędem wraz z listą komunikatów błędu. */
interface ErrorResultRow extends ResultBase {
  subtype: Exclude<ResultSubtype, "success">;
  errors: string[];
}

/** Wiersz wyniku tury: wariant powodzenia albo wariant błędu. */
type ResultRow = SuccessResultRow | ErrorResultRow;

/** Opis serwera MCP w wierszu inicjalizacji: nazwa, stan i opcjonalne źródło. */
interface InitMcpServer {
  name: string;
  status: string;
  source?: string;
}

/** Opis pluginu w wierszu inicjalizacji: nazwa, ścieżka oraz opcjonalne źródło i wersja. */
interface InitPlugin {
  name: string;
  path: string;
  source?: string;
  version?: string;
}

/** Wiersz inicjalizacji `system/init` zapowiadający turę i opisujący stan sesji. */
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

/** Wiersz zdarzenia strumienia przekazujący przyrostowe zdarzenie odpowiedzi modelu. */
interface StreamEventRow {
  type: "stream_event";
  event: StreamEvent;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
}

/** Wiersz wiadomości asystenta przekazywany do klienta. */
interface AssistantRow {
  type: "assistant";
  message: Message;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
}

/** Wiersz wiadomości użytkownika przekazywany na wyjściu wraz z wynikiem narzędzia. */
interface UserOutputRow {
  type: "user";
  message: MessageParam;
  parent_tool_use_id: string | null;
  uuid: string;
  session_id: string;
  isSynthetic?: boolean;
  tool_use_result?: unknown;
}

/** Wiersz modelu widoku narzędzia powiązany z użyciem narzędzia. */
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

/** Wiersz podsumowania użycia narzędzi wraz z identyfikatorami użyć poprzedzających. */
interface ToolUseSummaryRow {
  type: "tool_use_summary";
  summary: string;
  preceding_tool_use_ids: string[];
  uuid: string;
  session_id: string;
}

/** Metadane zagęszczania kontekstu: wyzwalacz oraz liczby tokenów przed i po operacji. */
interface CompactMetadata {
  trigger: "manual" | "auto";
  pre_tokens: number;
  post_tokens?: number;
  duration_ms?: number;
}

/** Wiersz granicy zagęszczania kontekstu wraz z metadanymi operacji. */
interface CompactBoundaryRow {
  type: "system";
  subtype: "compact_boundary";
  compact_metadata: CompactMetadata;
  uuid: string;
  session_id: string;
}

/** Ogólny wiersz systemowy o dowolnym podtypie i dodatkowych polach. */
interface SystemRow {
  type: "system";
  subtype: string;
  uuid: string;
  session_id: string;
  [key: string]: unknown;
}

/** Suma typów wierszy wyjścia wysyłanych do klienta kanałem wyjściowym usługi. */
type OutputRow =
  | InitRow
  | ToolViewRow
  | ToolDeliveryRow
  | LifecycleEventRow
  | RemoteTriggerRow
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

/** Żądanie inicjalizacji sesji wraz z konfiguracją hooków, serwerów MCP, skilli i treści sesji. */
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

/** Żądanie przerwania trwającej tury z opcjonalnym odrzuceniem kolejki wiadomości. */
interface InterruptRequest {
  subtype: "interrupt";
  reason?: string;
  cancel_queued?: boolean;
  send_now?: boolean;
  message_uuid?: string;
}

/** Żądanie zakończenia sesji. */
interface EndSessionRequest {
  subtype: "end_session";
}

/** Żądanie zmiany trybu uprawnień sesji. */
interface SetPermissionModeRequest {
  subtype: "set_permission_mode";
  mode: PermissionMode;
}

/** Żądanie zmiany modelu sesji. */
interface SetModelRequest {
  subtype: "set_model";
  model?: string;
}

/** Żądanie przełączenia celu wykonania narzędzi sesji na zarejestrowany cel o podanej nazwie (`local` to host lokalny). */
interface SetTargetRequest {
  subtype: "set_target";
  target?: string;
}

/** Żądanie wykazu celów wykonania narzędzi sesji wraz z celem bieżącym. */
interface GetTargetsRequest {
  subtype: "get_targets";
}

/** Żądanie ustawienia budżetu myślenia oraz sposobu jego prezentacji. */
interface SetMaxThinkingTokensRequest {
  subtype: "set_max_thinking_tokens";
  max_thinking_tokens?: number | null;
  thinking_display?: string | null;
}

/** Żądanie wywołania zwrotnego hooka klienta wraz z danymi zdarzenia. */
interface HookCallbackRequest {
  subtype: "hook_callback";
  callback_id: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
}

/** Żądanie przekazania wiadomości JSON-RPC do serwera MCP hostowanego przez klienta. */
interface McpMessageRequest {
  subtype: "mcp_message";
  server_name: string;
  message: Record<string, unknown>;
}

/** Żądanie wymiany całego zestawu serwerów MCP hostowanych przez klienta. */
interface McpSetServersRequest {
  subtype: "mcp_set_servers";
  servers: Record<string, Record<string, unknown>>;
}

/** Żądanie odczytu zasobu serwera MCP wskazanego nazwą i identyfikatorem zasobu. */
interface McpReadResourceRequest {
  subtype: "mcp_read_resource";
  serverName: string;
  uri: string;
}

/** Żądanie wywołania narzędzia serwera MCP wraz z argumentami i opcjami wywołania. */
interface McpCallRequest {
  subtype: "mcp_call";
  tool: string;
  arguments?: Record<string, unknown>;
  timeout_ms?: number;
  result_not_for_model?: boolean;
}

/** Żądanie nadpisania trybu uprawnień MCP dla pojedynczego serwera. */
interface SetMcpPermissionModeOverrideRequest {
  subtype: "set_mcp_permission_mode_override";
  serverName: string;
  mode: PermissionMode | null;
  askForTools?: { name: string }[] | null;
}

/** Żądanie cofnięcia rozmowy do wskazanej wiadomości. */
interface RewindConversationRequest {
  subtype: "rewind_conversation";
  target_message_uuid: string;
  last_seen_user_message_uuid?: string;
  expires_at?: number | string;
  allow_summarized_target?: boolean;
  allow_assistant_target?: boolean;
}

/** Żądanie cofnięcia plików do stanu sprzed wskazanej wiadomości użytkownika. */
interface RewindFilesRequest {
  subtype: "rewind_files";
  user_message_id: string;
  dry_run?: boolean;
}

/** Żądanie wykonania narzędzia wbudowanego na życzenie klienta. */
interface RunToolRequest {
  subtype: "run_tool";
  name: string;
  input: Record<string, unknown>;
}

/** Wynik wykonania narzędzia na życzenie klienta: model widoku oraz opcjonalny tekst i dane. */
interface RunToolResult {
  view: ViewModel;
  text?: string;
  data?: unknown;
  isError?: boolean;
}

/** Żądanie zapytania o stan sesji oraz operacji pomocniczych rozpoznawanych po podtypie. */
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

/** Suma typów treści żądań sterujących przyjmowanych od klienta. */
type ControlRequestBody =
  | InitializeRequest
  | InterruptRequest
  | EndSessionRequest
  | SetPermissionModeRequest
  | SetModelRequest
  | SetTargetRequest
  | GetTargetsRequest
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

/** Żądanie uprawnienia użycia narzędzia kierowane do klienta wraz z sugestiami i uzasadnieniem. */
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

/** Żądanie prośby serwera MCP o dane użytkownika kierowane do klienta. */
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

/** Wychodzące żądanie wywołania zwrotnego hooka kierowane do klienta. */
interface HookCallbackOutbound {
  subtype: "hook_callback";
  callback_id: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
}

/**
 * Żądanie dostarczenia pliku użytkownikowi kierowane do klienta. Zawartość jest przekazywana w kodowaniu
 * Base64; odpowiedź klienta zawiera pole `location` z miejscem zapisu pliku po stronie użytkownika.
 */
interface UserDeliveryRequest {
  subtype: "user_delivery";
  tool_use_id: string;
  name: string;
  size: number;
  content_base64: string;
  description?: string;
}

/** Suma typów treści żądań sterujących kierowanych z usługi do klienta. */
type OutboundRequestBody =
  | CanUseToolRequest
  | HookCallbackOutbound
  | McpMessageRequest
  | ElicitationRequest
  | UserDeliveryRequest;

/** Zdarzenie cyklu życia rozmowy przekazywane klientowi wierszem systemowym `conversation_lifecycle`. */
type LifecycleEventName = "goal_proposed" | "wrap_up" | "conversation_end";

/** Wiersz zdarzenia cyklu życia rozmowy: propozycja celu, podsumowanie pracy albo zakończenie rozmowy. */
interface LifecycleEventRow {
  type: "system";
  subtype: "conversation_lifecycle";
  event: LifecycleEventName;
  tool_use_id: string;
  payload: Record<string, unknown>;
  uuid: string;
  session_id: string;
}

/** Wiersz zgłoszenia wyzwalacza zdalnego przyjętego przez odbiornik webhooków i zakolejkowanego jako tura. */
interface RemoteTriggerRow {
  type: "system";
  subtype: "remote_trigger";
  trigger_id: string;
  trigger_name: string;
  payload_bytes: number;
  source?: string;
  received_at: number;
  uuid: string;
  session_id: string;
}

/** Wynik prośby o dane użytkownika: przyjęcie z treścią, odrzucenie albo anulowanie. */
type ElicitationResult =
  | { action: "accept"; content?: Record<string, unknown> }
  | { action: "decline" }
  | { action: "cancel" };

/** Klasyfikacja rozstrzygnięcia użytkownika: tymczasowe, trwałe albo odrzucające. */
type DecisionClassification = "user_temporary" | "user_permanent" | "user_reject";

/** Wynik uprawnienia użycia narzędzia: zgoda z ewentualnymi aktualizacjami albo odmowa z komunikatem. */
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
// Kontrakt okien Operatora, obejmujący żądania `operator_*` oraz wiersz `operator_event`, definiuje
// moduł `service/operator`.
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
  SetTargetRequest,
  GetTargetsRequest,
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
  UserDeliveryRequest,
  LifecycleEventName,
  LifecycleEventRow,
  RemoteTriggerRow,
  OutboundRequestBody,
  DecisionClassification,
  PermissionResult,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
