// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/results (sektor service Danaco Code).
// Odpowiedzialność: moduł buduje wiersze wyniku i inicjalizacji trybu usługi. Sumuje zużycie tokenów
//   w turze, tworzy wiersz wyniku dla każdego sposobu zakończenia tury — powodzenia, osiągnięcia
//   limitu tur, przerwania, błędu wykonania oraz błędu uruchomienia — a także wiersz `system/init`
//   zapowiadający turę.
// Zależności: typy `ContentBlock`, `Message` i `Usage` z sektora SDK; funkcja `normalizeUsage` z modułu
//   pamięci podręcznej zużycia; typy wierszy protokołu z modułu protokołu sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ContentBlock, Message, Usage } from "../sdk/types.ts";
import { normalizeUsage } from "../cache/usage.ts";
import type {
  ErrorResultRow,
  InitPlugin,
  InitRow,
  ModelUsage,
  PermissionDenial,
  PermissionMode,
  ResultRow,
  SuccessResultRow,
  TerminalReason,
} from "./protocol.ts";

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

/**
 * Tworzy puste sumy zużycia tokenów tury.
 *
 * @returns Struktura sum zużycia z wartościami zerowymi i pustym podziałem na modele.
 */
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

/**
 * Zwraca wpis zużycia modelu z sum tury, tworząc brakujący wpis z granicami modelu.
 *
 * @param totals Sumy zużycia tokenów tury.
 * @param model Identyfikator modelu.
 * @param limits Granice modelu wykorzystywane przy tworzeniu nowego wpisu.
 * @returns Wpis zużycia wskazanego modelu.
 */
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

/**
 * Dolicza zużycie odpowiedzi modelu do sum tury oraz do wpisu danego modelu.
 *
 * Zużycie jest normalizowane przed doliczeniem, w tym zapis pamięci podręcznej z koszyków czasu
 * życia. Koszt odpowiedzi jest doliczany do sumy kosztów oraz do wpisu modelu.
 *
 * @param totals Sumy zużycia tokenów tury aktualizowane w miejscu.
 * @param model Identyfikator modelu.
 * @param raw Surowe zużycie odpowiedzi modelu.
 * @param limits Granice modelu wykorzystywane przy tworzeniu wpisu.
 * @param costUsd Koszt odpowiedzi w dolarach amerykańskich; domyślnie zero.
 */
function addUsage(
  totals: UsageTotals,
  model: string,
  raw: Usage,
  limits: ModelLimits,
  costUsd = 0,
): void {
  const usage = normalizeUsage(raw);
  totals.input += usage.inputTokens;
  totals.output += usage.outputTokens;
  totals.cacheRead += usage.cacheReadTokens;
  totals.cacheCreation += usage.cacheCreationTokens;
  totals.webSearch += usage.webSearchRequests;
  totals.costUsd += costUsd;
  const entry = modelEntry(totals, model, limits);
  entry.inputTokens += usage.inputTokens;
  entry.outputTokens += usage.outputTokens;
  entry.cacheReadInputTokens += usage.cacheReadTokens;
  entry.cacheCreationInputTokens += usage.cacheCreationTokens;
  entry.webSearchRequests += usage.webSearchRequests;
  entry.costUSD += costUsd;
}

/**
 * Przekształca sumy zużycia tury na obiekt w kształcie pola `usage` wiersza wyniku.
 *
 * @param totals Sumy zużycia tokenów tury.
 * @returns Obiekt zużycia w kształcie oczekiwanym w wierszu wyniku.
 */
function usageObject(totals: UsageTotals): Record<string, unknown> {
  return {
    input_tokens: totals.input,
    output_tokens: totals.output,
    cache_creation_input_tokens: totals.cacheCreation,
    cache_read_input_tokens: totals.cacheRead,
    server_tool_use: { web_search_requests: totals.webSearch },
  };
}

/** Sposób zakończenia tury przekazywany do funkcji `buildResult`. */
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

/**
 * Zwraca rodzaj ostatniego bloku wiadomości.
 *
 * @param message Wiadomość albo wartość niezdefiniowana.
 * @returns Rodzaj ostatniego bloku wiadomości albo `none`, gdy wiadomość nie ma treści.
 */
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

/**
 * Wyznacza przyczynę zakończenia tury na podstawie sposobu jej zakończenia.
 *
 * @param end Sposób zakończenia tury.
 * @returns Przyczyna zakończenia tury właściwa dla wiersza wyniku.
 */
function terminalReasonOf(end: TurnEnd): TerminalReason {
  if (end.kind === "completed") return "completed";
  if (end.kind === "max_turns") return "max_turns";
  return end.kind === "aborted" ? "aborted_streaming" : "api_error";
}

/**
 * Buduje wspólną część wiersza wyniku niezależną od sposobu zakończenia tury.
 *
 * @param summary Dane tury potrzebne do zbudowania wiersza wyniku.
 * @param isError Znacznik wyniku błędnego.
 * @returns Wspólna część wiersza wyniku.
 */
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
  plugins?: InitPlugin[];
  slashCommands?: string[];
  uuid: string;
  sessionId: string;
}

/**
 * Buduje wiersz `system/init` zapowiadający turę.
 *
 * @param info Dane inicjalizacji sesji.
 * @returns Wiersz inicjalizacji przeznaczony dla klienta.
 */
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
    slash_commands: info.slashCommands ?? [],
    output_style: "default",
    skills: info.skills,
    plugins: info.plugins ?? [],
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
