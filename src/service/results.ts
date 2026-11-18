// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wierszy wyniku i inicjalizacji trybu usługi. Odpowiada za sumowanie zużycia tokenów w
// turze, za zbudowanie wiersza wyniku dla każdego zakończenia tury (sukces, limit tur, przerwanie,
// błąd wykonania, błąd uruchomienia) oraz za wiersz `system/init` zapowiadający turę.

import type { ContentBlock, Message, Usage } from "../sdk/types.ts";
import type {
  ErrorResultRow,
  InitRow,
  ModelUsage,
  PermissionDenial,
  PermissionMode,
  ResultRow,
  SuccessResultRow,
  TerminalReason,
} from "./protocol.ts";

// --- Zużycie tokenów ---
/** Sumy tokenów jednej tury w podziale na model. */
interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  webSearch: number;
  costUsd: number;
  byModel: Record<string, ModelUsage>;
}

/** Granice modelu potrzebne w wierszu wyniku: okno kontekstu i największa odpowiedź. */
interface ModelLimits {
  contextWindow: number;
  maxOutputTokens: number;
}

/** Tworzy puste sumy zużycia. */
function emptyUsage(): UsageTotals {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreation: 0,
    webSearch: 0,
    costUsd: 0,
    byModel: {},
  };
}

/** Zwraca model ze zużyciem zapisanym w sumach; brakujący wpis tworzy z granicami modelu. */
function modelEntry(totals: UsageTotals, model: string, limits: ModelLimits): ModelUsage {
  const existing = totals.byModel[model];
  if (existing) return existing;
  const created: ModelUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    webSearchRequests: 0,
    costUSD: 0,
    contextWindow: limits.contextWindow,
    maxOutputTokens: limits.maxOutputTokens,
  };
  totals.byModel[model] = created;
  return created;
}

/** Dolicza zużycie i koszt jednej odpowiedzi modelu do sum tury i do wpisu jej modelu. */
function addUsage(
  totals: UsageTotals,
  model: string,
  usage: Usage,
  limits: ModelLimits,
  costUsd = 0,
): void {
  const read = usage.cache_read_input_tokens ?? 0;
  const created = usage.cache_creation_input_tokens ?? 0;
  const searches = usage.server_tool_use?.web_search_requests ?? 0;
  totals.input += usage.input_tokens;
  totals.output += usage.output_tokens;
  totals.cacheRead += read;
  totals.cacheCreation += created;
  totals.webSearch += searches;
  totals.costUsd += costUsd;
  const entry = modelEntry(totals, model, limits);
  entry.inputTokens += usage.input_tokens;
  entry.outputTokens += usage.output_tokens;
  entry.cacheReadInputTokens += read;
  entry.cacheCreationInputTokens += created;
  entry.webSearchRequests += searches;
  entry.costUSD += costUsd;
}

/** Zamienia sumy zużycia na obiekt `usage` wiersza wyniku. */
function usageObject(totals: UsageTotals): Record<string, unknown> {
  return {
    input_tokens: totals.input,
    output_tokens: totals.output,
    cache_creation_input_tokens: totals.cacheCreation,
    cache_read_input_tokens: totals.cacheRead,
    server_tool_use: { web_search_requests: totals.webSearch },
  };
}

// --- Wiersz wyniku ---
/** Sposób zakończenia tury podawany budowniczemu wiersza wyniku. */
type TurnEnd =
  | { kind: "completed" }
  | { kind: "max_turns"; maxTurns: number }
  | { kind: "aborted" }
  | { kind: "failed"; message: string };

/** Dane tury potrzebne do zbudowania wiersza wyniku. */
interface TurnSummary {
  end: TurnEnd;
  last: Message | undefined;
  turns: number;
  durationMs: number;
  apiMs: number;
  usage: UsageTotals;
  denials: PermissionDenial[];
  uuid: string;
  sessionId: string;
}

/** Zwraca tekst odpowiedzi: sklejone bloki tekstowe ostatniej wiadomości asystenta. */
function replyText(message: Message | undefined): string {
  if (!message) return "";
  return message.content
    .filter((block): block is Extract<ContentBlock, { type: "text" }> => block.type === "text")
    .map((block) => block.text)
    .join("");
}

/** Zwraca rodzaj ostatniego bloku wiadomości albo `none`, gdy wiadomość nie ma treści. */
function lastBlockType(message: Message | undefined): string {
  return message?.content.at(-1)?.type ?? "none";
}

/** Zwraca wiersz diagnostyczny przerwanej tury: typ wyniku, ostatni blok i powód zatrzymania. */
function interruptDiagnostic(message: Message | undefined): string {
  const type = message ? "assistant" : "undefined";
  const reason = message?.stop_reason ?? "null";
  const last = lastBlockType(message);
  return `[ede_diagnostic] result_type=${type} last_content_type=${last} stop_reason=${reason}`;
}

/** Zwraca przyczynę zakończenia pętli dla sposobu zakończenia tury. */
function terminalReasonOf(end: TurnEnd): TerminalReason {
  if (end.kind === "completed") return "completed";
  if (end.kind === "max_turns") return "max_turns";
  return end.kind === "aborted" ? "aborted_streaming" : "api_error";
}

/** Składa pola wspólne wierszy wyniku. */
function resultBase(summary: TurnSummary, isError: boolean) {
  return {
    type: "result" as const,
    duration_ms: summary.durationMs,
    duration_api_ms: summary.apiMs,
    is_error: isError,
    num_turns: summary.turns,
    stop_reason: summary.last?.stop_reason ?? null,
    total_cost_usd: summary.usage.costUsd,
    usage: usageObject(summary.usage),
    modelUsage: summary.usage.byModel,
    permission_denials: summary.denials,
    terminal_reason: terminalReasonOf(summary.end),
    uuid: summary.uuid,
    session_id: summary.sessionId,
  };
}

/** Lista błędów wiersza wyniku dla zakończenia tury innego niż sukces. */
function errorsOf(summary: TurnSummary): string[] {
  const end = summary.end;
  if (end.kind === "max_turns") return [`Reached maximum number of turns (${end.maxTurns})`];
  if (end.kind === "failed") return [end.message];
  return [interruptDiagnostic(summary.last)];
}

/**
 * Buduje wiersz wyniku tury. Odpowiedź końcowa daje sukces z tekstem; limit tur daje
 * `error_max_turns`; przerwanie i błąd wykonania dają `error_during_execution` z opisem błędu.
 */
function buildResult(summary: TurnSummary): ResultRow {
  const end = summary.end;
  if (end.kind === "completed") {
    const row: SuccessResultRow = {
      ...resultBase(summary, false),
      subtype: "success",
      result: replyText(summary.last),
    };
    return row;
  }
  const subtype = end.kind === "max_turns" ? "error_max_turns" : "error_during_execution";
  const row: ErrorResultRow = { ...resultBase(summary, true), subtype, errors: errorsOf(summary) };
  return row;
}

/** Wynik zerowy zapisywany przed zakończeniem procesu po znanym błędzie uruchomienia. */
function startupFailureResult(message: string, sessionId: string, uuid: string): ResultRow {
  const summary: TurnSummary = {
    end: { kind: "failed", message },
    last: undefined,
    turns: 0,
    durationMs: 0,
    apiMs: 0,
    usage: emptyUsage(),
    denials: [],
    uuid,
    sessionId,
  };
  return buildResult(summary);
}

// --- Wiersz inicjalizacji ---
/** Dane wiersza `system/init`. */
interface InitInfo {
  protocolVersion: string;
  version: string;
  apiKeySource: string;
  cwd: string;
  tools: string[];
  model: string;
  permissionMode: PermissionMode;
  mcpServers: { name: string; status: string }[];
  skills: string[];
  uuid: string;
  sessionId: string;
}

/** Buduje wiersz `system/init` zapowiadający turę. */
function buildInit(info: InitInfo): InitRow {
  return {
    type: "system",
    subtype: "init",
    protocol_version: info.protocolVersion,
    danaco_code_version: info.version,
    apiKeySource: info.apiKeySource,
    cwd: info.cwd,
    tools: info.tools,
    mcp_servers: info.mcpServers,
    model: info.model,
    permissionMode: info.permissionMode,
    slash_commands: [],
    output_style: "default",
    skills: info.skills,
    plugins: [],
    uuid: info.uuid,
    session_id: info.sessionId,
  };
}

export {
  emptyUsage,
  addUsage,
  usageObject,
  replyText,
  interruptDiagnostic,
  buildResult,
  startupFailureResult,
  buildInit,
};
export type { UsageTotals, ModelLimits, TurnEnd, TurnSummary, InitInfo };
