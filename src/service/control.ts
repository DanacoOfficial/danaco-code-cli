// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/control (sektor service Danaco Code).
// Odpowiedzialność: moduł obsługuje żądania sterujące klienta: inicjalizację sesji wraz z walidacją
//   pól, przerwanie tury, zakończenie sesji, zmianę trybu uprawnień, modelu oraz budżetu myślenia,
//   obsługę serwerów MCP i zasobów MCP, cofanie rozmowy i plików, a także zapytania o stan sesji.
// Zależności: typ `Result` z sektora współdzielonego; typ `ModeChangeError` i funkcje walidacji trybu
//   z modułów uprawnień; stała `PERMISSION_MODES` i typy protokołu z modułu protokołu; typy `HookMatcher`
//   i `SessionState` z modułu stanu sesji; funkcja `setSdkServers` z modułu `service/sdk-mcp`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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
/**
 * Wynik obsługi żądania sterującego. Wariant pozytywny zawiera opcjonalny ładunek odpowiedzi, a
 * wariant negatywny opis błędu oraz opcjonalny kod błędu.
 */
type ControlResult =
  | { ok: true; response?: Record<string, unknown> }
  | { ok: false; error: string; code?: string };

/**
 * Kontekst obsługi żądań sterujących. Struktura udostępnia stan sesji, informacje o wersji oraz
 * operacje na turach, modelu, uprawnieniach, serwerach MCP i cofaniu rozmowy, a także funkcje
 * odczytu stanu sesji.
 */
interface ControlContext {
  state: SessionState;
  version: string;
  protocolVersion: string;
  isTurnRunning(): boolean;
  abortTurn(reason?: string): void;
  dropQueued(): string[];
  endSession(): void;
  setModel(model: string): void;
  /** Przełącza cel wykonania narzędzi sesji; wynik zawiera opis nowego celu albo przyczynę odmowy. */
  setTarget?(name: string): Result<Record<string, unknown>, string>;
  /** Wykaz celów wykonania narzędzi sesji z oznaczeniem celu bieżącego. */
  targets?(): Record<string, unknown>;
  setPermissionMode?(mode: string): Result<PermissionMode, ModeChangeError>;
  setMcpOverride?(server: string, mode: string | null): Result<void, UpdateError>;
  contextUsage(): Record<string, unknown>;
  sessionCost(): Record<string, unknown>;
  settings(): Record<string, unknown>;
  mcpStatus(): Record<string, unknown>[];
  /** Obsługa żądania `rewind_conversation`; odmowa sesji jest zwracana jako wynik z polem `rewound: false`. */
  rewind?(request: { target: string; expiresAt?: unknown }): Promise<Record<string, unknown>>;
  rewindFiles?(request: { messageId: string; dryRun: boolean }): Promise<{ canRewind: boolean; filesChanged: string[]; error?: string }>;
  mcpReadResource?(server: string, uri: string): Promise<Record<string, unknown>>;
  mcpCall?(
    tool: string,
    args: Record<string, unknown>,
    options: McpCallOptions,
  ): Promise<Record<string, unknown>>;
}

/**
 * Opcje wywołania narzędzia MCP. Pole `timeoutMs` ustala limit czasu wywołania, a pole
 * `resultNotForModel` wyklucza wynik z kontekstu modelu.
 */
interface McpCallOptions {
  timeoutMs?: number;
  resultNotForModel?: boolean;
}

/**
 * Buduje wynik negatywny obsługi żądania sterującego.
 *
 * @param error Opis błędu.
 * @param code Opcjonalny kod błędu.
 * @returns Wynik obsługi o wariancie negatywnym.
 */
function refuse(error: string, code?: string): ControlResult {
  return code === undefined ? { ok: false, error } : { ok: false, error, code };
}

/**
 * Buduje wynik pozytywny obsługi żądania sterującego.
 *
 * @param response Opcjonalny ładunek odpowiedzi.
 * @returns Wynik obsługi o wariancie pozytywnym.
 */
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

/**
 * Sprawdza, czy wartość jest tablicą łańcuchów znaków albo jej brakiem.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość jest tablicą łańcuchów znaków albo wartością pustą.
 */
function isOptionalStringArray(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * Sprawdza, czy wartość jest poprawnym dopasowaniem hooka.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość prawda, gdy wartość ma tablicę identyfikatorów łańcuchowych oraz opcjonalny
 *   wzorzec łańcuchowy.
 */
function isHookMatcher(value: unknown): value is HookMatcher {
  if (typeof value !== "object" || value === null) return false;
  const matcher = value as Record<string, unknown>;
  if (!Array.isArray(matcher.hookCallbackIds)) return false;
  if (!matcher.hookCallbackIds.every((id) => typeof id === "string")) return false;
  const pattern = matcher.matcher;
  return pattern === undefined || pattern === null || typeof pattern === "string";
}

/**
 * Sprawdza, czy zestaw hooków mapuje zdarzenia na tablice poprawnych dopasowań.
 *
 * @param hooks Zestaw hooków albo wartość pusta.
 * @returns Wartość prawda, gdy zestaw hooków jest poprawny albo pusty.
 */
function areHooksValid(hooks: unknown): boolean {
  if (hooks === undefined || hooks === null) return true;
  if (typeof hooks !== "object" || Array.isArray(hooks)) return false;
  return Object.values(hooks).every((list) => Array.isArray(list) && list.every(isHookMatcher));
}

/**
 * Buduje odpowiedź na żądanie inicjalizacji opisującą sesję: polecenia, agentów, style wyjścia, model,
 * tryb uprawnień oraz wersje.
 *
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Odpowiedź na żądanie inicjalizacji.
 */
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
 * Obsługuje żądanie inicjalizacji sesji.
 *
 * Błędny kształt list serwerów MCP, hooków albo skilli skutkuje odmową z odpowiednim komunikatem;
 * poprawne wartości są zapisywane w stanie sesji, a odpowiedź opisuje sesję.
 *
 * @param request Żądanie inicjalizacji.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik obsługi inicjalizacji.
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
 * Zmienia tryb uprawnień sesji.
 *
 * Zapis `manual` jest interpretowany jako tryb `default`. Tryb spoza dozwolonej listy skutkuje
 * odmową z kodem `invalid_mode`, a tryb wyłączony ustawieniami albo niedostępny odmową z kodem
 * `mode_unavailable`.
 *
 * @param mode Żądany tryb uprawnień.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik obsługi zmiany trybu uprawnień.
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

/**
 * Zmienia model sesji.
 *
 * @param model Żądany identyfikator modelu; wartość pusta skutkuje odmową.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik obsługi zmiany modelu.
 */
function setModel(model: unknown, context: ControlContext): ControlResult {
  if (typeof model !== "string" || model === "") {
    return refuse("set_model failed", "internal_error");
  }
  context.setModel(model);
  context.state.model = model;
  return accept({ model });
}

/**
 * Przełącza cel wykonania narzędzi sesji. Przełączenie obejmuje kolejne wywołania narzędzi; wywołania trwające dokończą
 * pracę na dotychczasowym celu.
 *
 * @param target Nazwa zarejestrowanego celu albo `local`; wartość pusta skutkuje odmową.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik przełączenia z opisem nowego celu albo odmowa z przyczyną.
 */
function setTarget(target: unknown, context: ControlContext): ControlResult {
  if (typeof target !== "string" || target === "" || context.setTarget === undefined) return refuse("set_target failed", "internal_error");
  const switched = context.setTarget(target);
  return switched.ok ? accept(switched.value) : refuse(switched.error, "invalid_request");
}

/**
 * Przerywa trwającą turę i opcjonalnie odrzuca kolejkę oczekujących wiadomości.
 *
 * @param request Żądanie przerwania tury.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik obsługi zawierający stan tury oraz listę odrzuconych wiadomości.
 */
function interrupt(
  request: Extract<ControlRequestBody, { subtype: "interrupt" }>,
  context: ControlContext,
): ControlResult {
  const running = context.isTurnRunning();
  if (running) context.abortTurn(request.reason);
  const cancelled = request.cancel_queued === true ? context.dropQueued() : [];
  return accept({ turn: running ? "stopped" : "idle", cancelled });
}

/**
 * Ustawia nadpisanie trybu uprawnień MCP dla pojedynczego serwera.
 *
 * Wartość pusta trybu zdejmuje nadpisanie; nadpisanie może jedynie zacieśnić kanał uprawnień.
 *
 * @param body Żądanie nadpisania trybu uprawnień MCP.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik obsługi nadpisania trybu uprawnień MCP.
 */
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

/**
 * Obsługuje żądanie cofnięcia rozmowy, delegując je do sesji.
 *
 * Odmowa sesji, na przykład z powodu wygasłego żądania, jest zwracana jako wynik pozytywny z polem
 * `rewound: false`. Brak obsługi cofania skutkuje wynikiem o kodzie `unsupported_request`.
 *
 * @param body Żądanie cofnięcia rozmowy.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik obsługi albo jego obietnica.
 */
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

/**
 * Obsługuje żądanie cofnięcia plików do stanu sprzed wskazanej wiadomości.
 *
 * Podgląd w trybie `dry_run` zawsze zwraca wynik; wykonanie bez możliwości przywrócenia skutkuje
 * odmową. Brak obsługi cofania plików skutkuje wynikiem o kodzie `unsupported_request`.
 *
 * @param body Żądanie cofnięcia plików.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik obsługi albo jego obietnica.
 */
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

/**
 * Buduje wynik odmowy dla żądania nieobsługiwanego w bieżącej konfiguracji.
 *
 * @param subtype Podtyp żądania sterującego.
 * @returns Wynik obsługi o kodzie `unsupported_request`.
 */
function unsupported(subtype: string): ControlResult {
  return refuse(`Unsupported control request subtype: ${subtype}`, "unsupported_request");
}

/**
 * Obsługuje żądanie odczytu zasobu serwera MCP, delegując je do klienta MCP.
 *
 * Brak klienta MCP skutkuje wynikiem o kodzie `unsupported_request`, a błąd odczytu odmową z opisem.
 *
 * @param body Żądanie odczytu zasobu MCP.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Obietnica wyniku obsługi odczytu zasobu MCP.
 */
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

/**
 * Obsługuje żądanie wywołania narzędzia serwera MCP, delegując je do klienta MCP.
 *
 * Pusta nazwa narzędzia skutkuje odmową, brak klienta MCP wynikiem o kodzie `unsupported_request`,
 * a błąd wywołania odmową z opisem.
 *
 * @param body Żądanie wywołania narzędzia MCP.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Obietnica wyniku obsługi wywołania narzędzia MCP.
 */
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
 * Wykonuje żądanie sterujące klienta, kierując je do właściwej obsługi według podtypu.
 *
 * Żądanie o podtypie spoza obsługiwanych skutkuje odmową z komunikatem
 * `Unsupported control request subtype: <podtyp>` i kodem `unsupported_request`.
 *
 * @param body Treść żądania sterującego.
 * @param context Kontekst obsługi żądań sterujących.
 * @returns Wynik obsługi żądania albo jego obietnica.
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
    case "set_target":
      return setTarget(body.target, context);
    case "get_targets":
      return context.targets === undefined ? refuse("get_targets failed", "internal_error") : accept(context.targets());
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
