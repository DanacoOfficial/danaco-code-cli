// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Obsługa żądań sterujących klienta: inicjalizacja (z walidacją pól i komunikatami pierwowzoru),
// przerwanie tury, zakończenie sesji, zmiana trybu uprawnień, modelu i budżetu myślenia oraz
// zapytania o stan.

import type { Result } from "../shared/index.ts";
import type { ModeChangeError } from "../permissions/context.ts";
import { validateModeOverride } from "../permissions/mcp.ts";
import { parseExternalMode } from "../permissions/modes.ts";
import type { UpdateError } from "../permissions/types.ts";
import { PERMISSION_MODES } from "./protocol.ts";
import type { ControlRequestBody, PermissionMode } from "./protocol.ts";
import type { HookMatcher, SessionState } from "./state.ts";
import { setSdkServers } from "./sdk-mcp.ts";

/** Wynik obsługi żądania: odpowiedź pozytywna z ładunkiem albo odmowa z opisem i kodem. */
type ControlResult =
  | { ok: true; response?: Record<string, unknown> }
  | { ok: false; error: string; code?: string };

/** Zależności obsługi żądań: stan sesji oraz operacje na turach i modelu. */
interface ControlContext {
  state: SessionState;
  version: string;
  protocolVersion: string;
  isTurnRunning(): boolean;
  abortTurn(reason?: string): void;
  dropQueued(): string[];
  endSession(): void;
  setModel(model: string): void;
  setPermissionMode?(mode: string): Result<PermissionMode, ModeChangeError>;
  setMcpOverride?(server: string, mode: string | null): Result<void, UpdateError>;
  contextUsage(): Record<string, unknown>;
  sessionCost(): Record<string, unknown>;
  settings(): Record<string, unknown>;
  mcpStatus(): Record<string, unknown>[];
  /** Odpowiedź `rewind_conversation` w kształcie pierwowzoru, także przy odmowie (`rewound: false`). */
  rewind?(request: { target: string; expiresAt?: unknown }): Promise<Record<string, unknown>>;
  rewindFiles?(request: { messageId: string; dryRun: boolean }): Promise<{ canRewind: boolean; filesChanged: string[]; error?: string }>;
  mcpReadResource?(server: string, uri: string): Promise<Record<string, unknown>>;
  mcpCall?(
    tool: string,
    args: Record<string, unknown>,
    options: McpCallOptions,
  ): Promise<Record<string, unknown>>;
}

interface McpCallOptions {
  timeoutMs?: number;
  resultNotForModel?: boolean;
}

function refuse(error: string, code?: string): ControlResult {
  return code === undefined ? { ok: false, error } : { ok: false, error, code };
}

function accept(response?: Record<string, unknown>): ControlResult {
  return response === undefined ? { ok: true } : { ok: true, response };
}

/** Komunikat odmowy dla niepoprawnych list serwerów MCP. */
const MCP_LISTS_INVALID =
  "initialize: sdkMcpServers and webSearchIsolationExemptMcpServers must be arrays of strings";

/** Komunikat odmowy dla niepoprawnych hooków. */
const HOOKS_INVALID =
  "initialize: hooks must map hook events to arrays of matchers carrying hookCallbackIds " +
  "arrays and string matchers";

/** Komunikat odmowy dla niepoprawnej listy skilli. */
const SKILLS_INVALID = "initialize: skills must be an array of strings";

/** Zwraca, czy wartość jest tablicą napisów albo jej brakiem (`null` i `undefined`). */
function isOptionalStringArray(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Zwraca, czy jedno dopasowanie hooka ma tablicę identyfikatorów napisów i napisowy wzorzec. */
function isHookMatcher(value: unknown): value is HookMatcher {
  if (typeof value !== "object" || value === null) return false;
  const matcher = value as Record<string, unknown>;
  if (!Array.isArray(matcher.hookCallbackIds)) return false;
  if (!matcher.hookCallbackIds.every((id) => typeof id === "string")) return false;
  const pattern = matcher.matcher;
  return pattern === undefined || pattern === null || typeof pattern === "string";
}

/** Zwraca, czy hooki mapują zdarzenia na tablice poprawnych dopasowań. */
function areHooksValid(hooks: unknown): boolean {
  if (hooks === undefined || hooks === null) return true;
  if (typeof hooks !== "object" || Array.isArray(hooks)) return false;
  return Object.values(hooks).every((list) => Array.isArray(list) && list.every(isHookMatcher));
}

/** Odpowiedź na inicjalizację: polecenia, agenci, style, model, tryb i wersje. */
function initializeResponse(context: ControlContext): Record<string, unknown> {
  const state = context.state;
  return {
    commands: [],
    agents: [],
    output_style: "default",
    available_output_styles: ["default"],
    models: [{ value: state.model, displayName: state.model, description: "" }],
    current_model: state.model,
    current_permission_mode: state.permissionMode,
    session_state: "idle",
    danaco_code_version: context.version,
    protocol_version: context.protocolVersion,
  };
}

/**
 * Obsługuje inicjalizację. Błędny kształt list serwerów MCP, hooków albo skilli kończy się odmową
 * z komunikatem pierwowzoru; poprawne wartości trafiają do stanu sesji, a odpowiedź opisuje sesję.
 */
function initialize(
  request: Extract<ControlRequestBody, { subtype: "initialize" }>,
  context: ControlContext,
): ControlResult {
  const exempt = request.webSearchIsolationExemptMcpServers;
  if (!isOptionalStringArray(request.sdkMcpServers) || !isOptionalStringArray(exempt)) {
    return refuse(MCP_LISTS_INVALID);
  }
  if (!areHooksValid(request.hooks)) return refuse(HOOKS_INVALID);
  if (!isOptionalStringArray(request.skills)) return refuse(SKILLS_INVALID);
  const state = context.state;
  state.hooks = (request.hooks ?? {}) as Record<string, HookMatcher[]>;
  state.sdkMcpServers = request.sdkMcpServers ?? [];
  state.skills = request.skills ?? [];
  state.jsonSchema = request.jsonSchema;
  state.systemPrompt = request.systemPrompt;
  state.appendSystemPrompt = request.appendSystemPrompt;
  if (typeof request.title === "string") state.title = request.title;
  state.initialized = true;
  return accept(initializeResponse(context));
}

/** Komunikat odmowy dla niedozwolonego trybu uprawnień. */
const INVALID_MODE = `Cannot set permission mode: must be one of ${[...PERMISSION_MODES]
  .sort()
  .join(", ")}`;

/**
 * Zmienia tryb uprawnień; zapis `manual` oznacza `default`. Tryb spoza listy kończy się odmową z
 * kodem `invalid_mode`, a tryb wyłączony ustawieniami albo niedostępny kodem `mode_unavailable`.
 */
function setPermissionMode(mode: unknown, context: ControlContext): ControlResult {
  const parsed = typeof mode === "string" ? parseExternalMode(mode) : undefined;
  if (parsed === undefined) return refuse(INVALID_MODE, "invalid_mode");
  const changed = context.setPermissionMode?.(parsed);
  if (changed !== undefined && !changed.ok) {
    return refuse(`Cannot set permission mode to ${parsed}: ${changed.error.message}`, "mode_unavailable");
  }
  context.state.permissionMode = parsed;
  return accept({ mode: parsed });
}

/** Zmienia model sesji; pusty model kończy się odmową. */
function setModel(model: unknown, context: ControlContext): ControlResult {
  if (typeof model !== "string" || model === "") {
    return refuse("set_model failed", "internal_error");
  }
  context.setModel(model);
  context.state.model = model;
  return accept({ model });
}

/** Przerywa trwającą turę i, na życzenie, odrzuca kolejkę czekających wiadomości. */
function interrupt(
  request: Extract<ControlRequestBody, { subtype: "interrupt" }>,
  context: ControlContext,
): ControlResult {
  const running = context.isTurnRunning();
  if (running) context.abortTurn(request.reason);
  const cancelled = request.cancel_queued === true ? context.dropQueued() : [];
  return accept({ turn: running ? "stopped" : "idle", cancelled });
}

// Nadpisanie trybu uprawnień MCP per serwer; mode null zdejmuje nadpisanie (tylko zacieśnia kanał).
function setMcpOverride(
  body: Extract<ControlRequestBody, { subtype: "set_mcp_permission_mode_override" }>,
  context: ControlContext,
): ControlResult {
  if (typeof body.serverName !== "string" || body.serverName === "") {
    return refuse("set_mcp_permission_mode_override: serverName must be a non-empty string");
  }
  const checked = validateModeOverride(body.mode);
  if (!checked.ok) return refuse(INVALID_MODE, "invalid_mode");
  const applied = context.setMcpOverride?.(body.serverName, body.mode);
  if (applied !== undefined && !applied.ok) return refuse(applied.error.message, "invalid_mode");
  context.state.mcpPermissionOverrides[body.serverName] = checked.value ?? null;
  return accept();
}

// Cofnięcie rozmowy jest delegowane do sesji; odmowa sesji (np. wygasłe żądanie) jest odpowiedzią pozytywną z `rewound: false`.
function rewindConversation(
  body: Extract<ControlRequestBody, { subtype: "rewind_conversation" }>,
  context: ControlContext,
): ControlResult | Promise<ControlResult> {
  if (typeof body.target_message_uuid !== "string") {
    return refuse("rewind_conversation: target_message_uuid must be a string");
  }
  if (!context.rewind) return unsupported("rewind_conversation");
  return context.rewind({ target: body.target_message_uuid, expiresAt: body.expires_at }).then(accept);
}

// Pliki sprzed tury wiadomości: podgląd (`dry_run`) zawsze odpowiada wynikiem, wykonanie bez przywrócenia jest błędem.
function rewindFiles(
  body: Extract<ControlRequestBody, { subtype: "rewind_files" }>,
  context: ControlContext,
): ControlResult | Promise<ControlResult> {
  if (typeof body.user_message_id !== "string") return refuse("rewind_files: user_message_id must be a string");
  if (!context.rewindFiles) return unsupported("rewind_files");
  const dryRun = body.dry_run === true;
  return context.rewindFiles({ messageId: body.user_message_id, dryRun }).then((result) =>
    result.canRewind || dryRun ? accept({ ...result }) : refuse(result.error ?? "Unexpected error"),
  );
}

// Odczyt zasobu MCP i wywołanie narzędzia MCP są delegowane do klienta MCP; bez niego żądanie jest nieobsługiwane.
function unsupported(subtype: string): ControlResult {
  return refuse(`Unsupported control request subtype: ${subtype}`, "unsupported_request");
}

async function mcpReadResource(
  body: Extract<ControlRequestBody, { subtype: "mcp_read_resource" }>,
  context: ControlContext,
): Promise<ControlResult> {
  if (typeof body.serverName !== "string" || typeof body.uri !== "string") {
    return refuse("mcp_read_resource: serverName and uri must be strings");
  }
  if (!context.mcpReadResource) return unsupported("mcp_read_resource");
  try {
    return accept(await context.mcpReadResource(body.serverName, body.uri));
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : String(failure);
    return refuse(`mcp_read_resource: ${reason}`);
  }
}

async function mcpCall(
  body: Extract<ControlRequestBody, { subtype: "mcp_call" }>,
  context: ControlContext,
): Promise<ControlResult> {
  if (typeof body.tool !== "string" || body.tool === "") {
    return refuse("mcp_call: tool must be a non-empty string");
  }
  if (!context.mcpCall) return unsupported("mcp_call");
  const options: McpCallOptions = {
    ...(typeof body.timeout_ms === "number" ? { timeoutMs: body.timeout_ms } : {}),
    ...(body.result_not_for_model === true ? { resultNotForModel: true } : {}),
  };
  try {
    return accept(await context.mcpCall(body.tool, body.arguments ?? {}, options));
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : String(failure);
    return refuse(`mcp_call: ${reason}`);
  }
}

/**
 * Wykonuje żądanie sterujące klienta. Żądanie spoza obsługiwanych kończy się odmową z komunikatem
 * `Unsupported control request subtype: <podtyp>` i kodem `unsupported_request`.
 */
function handleControlRequest(
  body: ControlRequestBody,
  context: ControlContext,
): ControlResult | Promise<ControlResult> {
  switch (body.subtype) {
    case "initialize":
      return initialize(body, context);
    case "interrupt":
      return interrupt(body, context);
    case "end_session":
      context.endSession();
      return accept();
    case "set_permission_mode":
      return setPermissionMode(body.mode, context);
    case "set_model":
      return setModel(body.model, context);
    case "set_max_thinking_tokens":
      context.state.maxThinkingTokens = body.max_thinking_tokens ?? null;
      context.state.thinkingDisplay = body.thinking_display ?? null;
      return accept();
    case "mcp_set_servers":
      return setSdkServers(context.state, body.servers);
    case "set_mcp_permission_mode_override":
      return setMcpOverride(body, context);
    case "rewind_conversation":
      return rewindConversation(body, context);
    case "rewind_files":
      return rewindFiles(body, context);
    case "mcp_read_resource":
      return mcpReadResource(body, context);
    case "mcp_call":
      return mcpCall(body, context);
    case "mcp_status":
      return accept({ mcpServers: context.mcpStatus() });
    case "get_context_usage":
      return accept(context.contextUsage());
    case "get_session_cost":
      return accept(context.sessionCost());
    case "get_settings":
      return accept(context.settings());
    default:
      return refuse(`Unsupported control request subtype: ${body.subtype}`, "unsupported_request");
  }
}

export type { McpCallOptions };
export {
  MCP_LISTS_INVALID,
  HOOKS_INVALID,
  SKILLS_INVALID,
  INVALID_MODE,
  handleControlRequest,
};
export type { ControlResult, ControlContext };
