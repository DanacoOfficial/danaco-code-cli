// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: core/cost-ledger.
// Odpowiedzialność: Księga kosztów sesji: rozliczenie zużycia per żądanie i model, wycena z cennika, budżet z progiem
//   ostrzeżenia, czasy trwania, zmienione wiersze oraz przywracanie stanu z migawki.
// Zależności: moduły shared/index, keys, event, pricing, store.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";
import type { ModelPricing, OrgPricing, Usage, CostBreakdown } from "./pricing.ts";
import { UNPRICED, cacheWriteSplit, resolveCost } from "./pricing.ts";
import type { ContentBlob, HealthReport, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { HEALTH_OK, violations } from "./store.ts";

/** Zużycie jednego modelu narasta przez całą sesję. */
interface ModelUsage {
  readonly model: string;
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly thinkingTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly cacheCreationEphemeral5mInputTokens: number;
  readonly cacheCreationEphemeral1hInputTokens: number;
  readonly webSearchRequests: number;
  readonly costUSD: number;
  readonly costBasis: CostBasis;
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly canonicalModel: string;
  readonly provider: string;
}

/**
 * Podstawa kosztu: `managed` (wiersz lub mnożnik organizacji), `unknown` (wycena zastępcza),
 * `list`.
 */
type CostBasis = "managed" | "unknown" | "list";

/** Dostawca przyjmowany przy połączeniu bezpośrednim, gdy rozliczenie go nie podaje. */
const DEFAULT_PROVIDER = "firstParty";

/**
 * Sumy zużycia tokenów: wejściowych, wyjściowych oraz odczytanych i zapisanych w pamięci
 * podręcznej.
 */
interface TokenTotals {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
}

/** Rozliczone zużycie pojedynczego żądania: identyfikator żądania, model oraz liczba tokenów. */
interface UsageSettled {
  readonly requestId: string;
  readonly model: string;
  readonly modelCode: string;
  readonly attempt: number;
  readonly usage: Usage;
  readonly contextWindow?: number;
  readonly canonicalModel?: string;
  readonly provider?: string;
  readonly maxOutputTokens?: number;
  readonly apiDurationMs?: number;
  readonly apiDurationWithoutRetriesMs?: number;
}

/** Wpis księgi kosztów: rozliczone zużycie uzupełnione o numer kolejny, czas i wyliczony koszt. */
interface CostEntry extends UsageSettled {
  readonly seq: number;
  readonly at: number;
  readonly cost: CostBreakdown;
}

/**
 * Stan księgi kosztów sesji: wpisy rozliczeń, budżet, cennik, czasy trwania oraz wartości
 * przywrócone z migawki.
 */
interface CostState {
  readonly ownerSessionId: string;
  readonly startedAt: number;
  readonly logicalStartAt: number | undefined;
  readonly pricing: Readonly<Record<string, ModelPricing>>;
  readonly aliases: Readonly<Record<string, string>>;
  readonly orgPricing: OrgPricing | undefined;
  readonly defaultModel: string | undefined;
  readonly entries: Readonly<Record<string, CostEntry>>;
  readonly restoredCostUSD: number;
  readonly restoredTokens: TokenTotals;
  readonly restoredModelUsage: Readonly<Record<string, ModelUsage>>;
  readonly sideQueryCostUSD: number;
  readonly totalAPIDurationMs: number;
  readonly totalAPIDurationWithoutRetriesMs: number;
  readonly totalToolDurationMs: number;
  readonly totalLinesAdded: number;
  readonly totalLinesRemoved: number;
  readonly safetyStops: number;
  readonly hasUnknownModelCost: boolean;
  readonly sinceLastResult: Readonly<Record<string, ModelUsage>> | undefined;
  readonly budgetUsd: number;
  readonly warnRatio: number;
}

/**
 * Zdarzenia księgi kosztów: rozliczenie zużycia oraz aktualizacje cennika, budżetu i znaczników
 * czasu.
 */
type CostEvent =
  | (StoreEvent<UsageSettled> & { type: "usage.settled" })
  | (StoreEvent<{ pricing: Record<string, ModelPricing>; aliases?: Record<string, string>; defaultModel?: string }> & { type: "pricing.updated" })
  | (StoreEvent<{ org: OrgPricing | undefined }> & { type: "pricing.org.updated" })
  | (StoreEvent<{ budgetUsd: number; warnRatio: number }> & { type: "cost.budget.changed" })
  | (StoreEvent<{ usd: number }> & { type: "cost.side_query" })
  | (StoreEvent<{ ms: number }> & { type: "cost.tool_duration" })
  | (StoreEvent<{ added: number; removed: number }> & { type: "cost.lines_changed" })
  | (StoreEvent<null> & { type: "cost.safety_stop" })
  | (StoreEvent<null> & { type: "cost.track_since_result" })
  | (StoreEvent<null> & { type: "cost.take_since_result" })
  | (StoreEvent<{ sessionId: string }> & { type: "cost.scoped" })
  | (StoreEvent<{ snapshot: CostSnapshot; sessionId: string; lastDurationMs?: number }> & { type: "cost.restored" })
  | (StoreEvent<{ logicalStartAt: number | undefined }> & { type: "cost.clock.anchored" })
  | (StoreEvent<null> & { type: "cost.clock.restarted" })
  | (StoreEvent<{ sessionId: string }> & { type: "cost.reset" });

/**
 * Polecenia księgi kosztów: ustawienie budżetu, wczytanie cennika i pokrewne operacje na stanie.
 */
type CostCommand =
  | (StoreCommand<{ budgetUsd: number; warnRatio?: number }> & { type: "cost.setBudget" })
  | (StoreCommand<{ pricing: Record<string, ModelPricing>; aliases?: Record<string, string>; defaultModel?: string }> & { type: "cost.loadPricing" })
  | (StoreCommand<{ org: OrgPricing | undefined }> & { type: "cost.setOrgPricing" })
  | (StoreCommand<{ usd: number }> & { type: "cost.recordSideQuery" })
  | (StoreCommand<{ ms: number }> & { type: "cost.recordToolDuration" })
  | (StoreCommand<{ added: number; removed: number }> & { type: "cost.recordLinesChanged" })
  | (StoreCommand<null> & { type: "cost.recordSafetyStop" })
  | (StoreCommand<null> & { type: "cost.trackSinceResult" })
  | (StoreCommand<null> & { type: "cost.takeSinceResult" })
  | (StoreCommand<{ sessionId: string }> & { type: "cost.scopeTo" })
  | (StoreCommand<{ snapshot: CostSnapshot; sessionId: string; lastDurationMs?: number }> & { type: "cost.restore" })
  | (StoreCommand<{ logicalStartAt: number | undefined }> & { type: "cost.anchorLogicalStart" })
  | (StoreCommand<null> & { type: "cost.restartClock" })
  | (StoreCommand<{ sessionId: string }> & { type: "cost.reset" });

/** Migawka księgi kosztów w postaci zapisywanej i przywracanej między sesjami. */
interface CostSnapshot {
  readonly ownerSessionId: string;
  readonly totalCostUSD: number;
  readonly totalAPIDuration: number;
  readonly totalAPIDurationWithoutRetries: number;
  readonly totalToolDuration: number;
  readonly startTime: number;
  readonly sessionLogicalStartTime: number | undefined;
  readonly totalLinesAdded: number;
  readonly totalLinesRemoved: number;
  readonly restoredCostUSD: number;
  readonly restoredTokens: TokenTotals;
  readonly hasUnknownModelCost: boolean;
  readonly safetyStops: number;
  readonly modelUsage: Readonly<Record<string, ModelUsage>>;
}

/**
 * Widok księgi kosztów udostępniany warstwie prezentacji: sumy, zużycie według modeli i stan
 * budżetu.
 */
interface CostView extends ViewModel {
  readonly kind: "cost";
  readonly ownerSessionId: string;
  readonly totalUsd: number;
  readonly restoredUsd: number;
  readonly sideQueryUsd: number;
  readonly requests: number;
  readonly budgetUsd: number;
  readonly budgetRatio: number | null;
  readonly level: "ok" | "warn" | "over";
  readonly perModel: readonly ModelUsage[];
  readonly totals: TokenTotals & { webSearchRequests: number };
  readonly cacheReadShare: number;
  readonly unpricedModels: readonly string[];
  readonly durations: { apiMs: number; apiWithoutRetriesMs: number; toolMs: number; sessionMs: number };
  readonly lines: { added: number; removed: number };
  readonly safetyStops: number;
}

/** Górna granica liczby tokenów akceptowanej w pojedynczym rozliczeniu. */
const MAX_TOKENS = 1e15;
/** Górna granica kosztu w dolarach amerykańskich akceptowanego w pojedynczym rozliczeniu. */
const MAX_COST_USD = 1e9;
/** Nazwa zdarzenia zakończenia wiadomości, na które reaguje księga kosztów. */
const MESSAGE_STOP = "sdk.message_stop";
const MODEL_KEY = /^[^\p{Cc}\p{Cf}]+$/u;
const ZERO_TOTALS: TokenTotals = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };

function emptyUsage(model: string): ModelUsage {
  return {
    model,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheCreationEphemeral5mInputTokens: 0,
    cacheCreationEphemeral1hInputTokens: 0,
    webSearchRequests: 0,
    costUSD: 0,
    costBasis: "list",
    contextWindow: 0,
    maxOutputTokens: 0,
    canonicalModel: model,
    provider: DEFAULT_PROVIDER,
  };
}

function accumulate(previous: ModelUsage, entry: CostEntry): ModelUsage {
  const writes = cacheWriteSplit(entry.usage);
  return {
    model: entry.model,
    requests: previous.requests + 1,
    inputTokens: previous.inputTokens + entry.usage.input_tokens,
    outputTokens: previous.outputTokens + entry.usage.output_tokens,
    thinkingTokens: previous.thinkingTokens + (entry.usage.output_tokens_details?.thinking_tokens ?? 0),
    cacheReadInputTokens: previous.cacheReadInputTokens + (entry.usage.cache_read_input_tokens ?? 0),
    cacheCreationInputTokens: previous.cacheCreationInputTokens + (entry.usage.cache_creation_input_tokens ?? 0),
    cacheCreationEphemeral5mInputTokens: previous.cacheCreationEphemeral5mInputTokens + writes.fiveMinute,
    cacheCreationEphemeral1hInputTokens: previous.cacheCreationEphemeral1hInputTokens + writes.oneHour,
    webSearchRequests: previous.webSearchRequests + (entry.usage.server_tool_use?.web_search_requests ?? 0),
    costUSD: previous.costUSD + entry.cost.totalUsd,
    costBasis: costBasisOf(entry.cost),
    contextWindow: entry.contextWindow ?? previous.contextWindow,
    maxOutputTokens: entry.maxOutputTokens ?? previous.maxOutputTokens,
    canonicalModel: entry.canonicalModel ?? previous.canonicalModel,
    provider: entry.provider ?? previous.provider,
  };
}

/**
 * Wyznacza podstawę wyceny wpisu: `unknown` dla modelu nieznanego, `managed` dla cennika
 * skonfigurowanego albo `list` dla cennika katalogowego.
 */
function costBasisOf(cost: CostBreakdown): CostBasis {
  if (cost.unknownModel) return "unknown";
  return cost.basis === "configured" ? "managed" : "list";
}

/**
 * Agreguje wpisy księgi według modeli, w kolejności numerów wpisów, na podstawie opcjonalnego
 * stanu bazowego.
 */
function modelUsage(entries: Readonly<Record<string, CostEntry>>, base: Readonly<Record<string, ModelUsage>> = {}): Record<string, ModelUsage> {
  const byModel: Record<string, ModelUsage> = { ...base };
  const ordered = Object.values(entries).sort((a, b) => a.seq - b.seq);
  for (const entry of ordered) byModel[entry.model] = accumulate(byModel[entry.model] ?? emptyUsage(entry.model), entry);
  return byModel;
}

/**
 * Sumuje zużycie wszystkich modeli: liczby tokenów, zapytań wyszukiwania oraz koszt w dolarach
 * amerykańskich.
 */
function totalsOf(usages: Readonly<Record<string, ModelUsage>>): TokenTotals & { webSearchRequests: number; costUSD: number } {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadInputTokens = 0;
  let cacheCreationInputTokens = 0;
  let webSearchRequests = 0;
  let costUSD = 0;
  for (const usage of Object.values(usages)) {
    inputTokens += usage.inputTokens;
    outputTokens += usage.outputTokens;
    cacheReadInputTokens += usage.cacheReadInputTokens;
    cacheCreationInputTokens += usage.cacheCreationInputTokens;
    webSearchRequests += usage.webSearchRequests;
    costUSD += usage.costUSD;
  }
  return { inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens, webSearchRequests, costUSD };
}

/**
 * Zapis z pierwowzoru nie zawiera liczby żądań, nazwy kanonicznej ani dostawcy, więc są one
 * uzupełniane wartościami domyślnymi.
 */
function normalizedUsage(records: Readonly<Record<string, ModelUsage>>): Record<string, ModelUsage> {
  const out: Record<string, ModelUsage> = {};
  for (const [model, record] of Object.entries(records)) out[model] = { ...emptyUsage(model), ...record, model };
  return out;
}

function priceEntry(state: CostState, settled: UsageSettled): CostBreakdown {
  return resolveCost(
    {
      catalog: (model) => state.pricing[model],
      canonical: (model) => state.aliases[model] ?? (state.pricing[model] ? model : undefined),
      org: state.orgPricing,
      ...(state.defaultModel !== undefined && { defaultModel: state.defaultModel }),
    },
    settled.model,
    settled.usage,
  );
}

function repriced(state: CostState): Record<string, CostEntry> {
  const next: Record<string, CostEntry> = {};
  for (const [requestId, entry] of Object.entries(state.entries)) next[requestId] = { ...entry, cost: priceEntry(state, entry) };
  return next;
}

function isUsageSettled(payload: unknown): payload is UsageSettled {
  if (typeof payload !== "object" || payload === null) return false;
  const candidate = payload as Record<string, unknown>;
  return (
    typeof candidate.requestId === "string" &&
    candidate.requestId !== "" &&
    typeof candidate.model === "string" &&
    typeof candidate.modelCode === "string" &&
    typeof candidate.attempt === "number" &&
    typeof candidate.usage === "object" &&
    candidate.usage !== null
  );
}

/** Zwraca sumę kosztów wpisów zarejestrowanych w bieżącej sesji. */
function liveCostUsd(state: CostState): number {
  let sum = 0;
  for (const entry of Object.values(state.entries)) sum += entry.cost.totalUsd;
  return sum;
}

/** Zwraca łączny koszt sesji: koszt przywrócony z migawki powiększony o koszt wpisów bieżących. */
function totalCostUsd(state: CostState): number {
  return state.restoredCostUSD + liveCostUsd(state);
}

/** Magazyn stanu księgi kosztów: reduktory zdarzeń, obsługa poleceń i budowa widoku. */
const costLedgerStore: StateStore<CostState, CostEvent, CostCommand, CostView> = {
  id: "cost",
  schemaVersion: 2,

  init(config: CoreConfig): CostState {
    return {
      ownerSessionId: "",
      startedAt: 0,
      logicalStartAt: undefined,
      pricing: {},
      aliases: {},
      orgPricing: undefined,
      defaultModel: undefined,
      entries: {},
      restoredCostUSD: 0,
      restoredTokens: ZERO_TOTALS,
      restoredModelUsage: {},
      sideQueryCostUSD: 0,
      totalAPIDurationMs: 0,
      totalAPIDurationWithoutRetriesMs: 0,
      totalToolDurationMs: 0,
      totalLinesAdded: 0,
      totalLinesRemoved: 0,
      safetyStops: 0,
      hasUnknownModelCost: false,
      sinceLastResult: undefined,
      budgetUsd: config.costBudgetUsd,
      warnRatio: config.costWarnRatio,
    };
  },

  reduce(state: CostState, event: EnvelopedEvent): CostState {
    const started = state.startedAt === 0 ? { ...state, startedAt: event.wallTs } : state;
    switch (event.type) {
      case MESSAGE_STOP:
      case "usage.settled": {
        if (!isUsageSettled(event.payload)) return started;
        const settled = event.payload;
        const previous = started.entries[settled.requestId];
        if (previous && previous.attempt > settled.attempt) return started;
        const cost = priceEntry(started, settled);
        const entry: CostEntry = { ...settled, seq: event.seq, at: event.wallTs, cost };
        const entries = { ...started.entries, [settled.requestId]: entry };
        const apiMs = settled.apiDurationMs ?? 0;
        const apiNoRetryMs = settled.apiDurationWithoutRetriesMs ?? apiMs;
        const sinceLastResult = started.sinceLastResult === undefined ? undefined : { ...started.sinceLastResult, [settled.model]: accumulate(started.sinceLastResult[settled.model] ?? emptyUsage(settled.model), entry) };
        return {
          ...started,
          entries,
          totalAPIDurationMs: started.totalAPIDurationMs + apiMs - (previous?.apiDurationMs ?? 0),
          totalAPIDurationWithoutRetriesMs: started.totalAPIDurationWithoutRetriesMs + apiNoRetryMs - (previous?.apiDurationWithoutRetriesMs ?? previous?.apiDurationMs ?? 0),
          hasUnknownModelCost: started.hasUnknownModelCost || cost.unknownModel,
          sinceLastResult,
        };
      }
      case "pricing.updated": {
        const payload = event.payload as { pricing: Record<string, ModelPricing>; aliases?: Record<string, string>; defaultModel?: string };
        const next = { ...started, pricing: { ...started.pricing, ...payload.pricing }, aliases: { ...started.aliases, ...(payload.aliases ?? {}) }, defaultModel: payload.defaultModel ?? started.defaultModel };
        const entries = repriced(next);
        return { ...next, entries };
      }
      case "pricing.org.updated": {
        const next = { ...started, orgPricing: (event.payload as { org: OrgPricing | undefined }).org };
        return { ...next, entries: repriced(next) };
      }
      case "cost.budget.changed": {
        const payload = event.payload as { budgetUsd: number; warnRatio: number };
        return { ...started, budgetUsd: payload.budgetUsd, warnRatio: payload.warnRatio };
      }
      case "cost.side_query":
        return { ...started, sideQueryCostUSD: started.sideQueryCostUSD + (event.payload as { usd: number }).usd };
      case "cost.tool_duration":
        return { ...started, totalToolDurationMs: started.totalToolDurationMs + (event.payload as { ms: number }).ms };
      case "cost.lines_changed": {
        const payload = event.payload as { added: number; removed: number };
        return { ...started, totalLinesAdded: started.totalLinesAdded + payload.added, totalLinesRemoved: started.totalLinesRemoved + payload.removed };
      }
      case "cost.safety_stop":
        return { ...started, safetyStops: started.safetyStops + 1 };
      case "cost.track_since_result":
        return started.sinceLastResult === undefined ? { ...started, sinceLastResult: {} } : started;
      case "cost.take_since_result":
        return started.sinceLastResult === undefined ? started : { ...started, sinceLastResult: {} };
      case "cost.scoped":
        return { ...started, ownerSessionId: (event.payload as { sessionId: string }).sessionId };
      case "cost.clock.anchored": {
        const at = (event.payload as { logicalStartAt: number | undefined }).logicalStartAt;
        return { ...started, logicalStartAt: at === undefined ? undefined : Math.min(at, started.startedAt) };
      }
      case "cost.clock.restarted":
        return { ...started, startedAt: event.wallTs, logicalStartAt: undefined };
      case "cost.restored": {
        const payload = event.payload as { snapshot: CostSnapshot; sessionId: string; lastDurationMs?: number };
        const snapshot = payload.snapshot;
        const totals = totalsOf(snapshot.modelUsage);
        const startedAt = payload.lastDurationMs === undefined ? snapshot.startTime : event.wallTs - payload.lastDurationMs;
        return {
          ...started,
          ownerSessionId: payload.sessionId,
          entries: {},
          restoredCostUSD: snapshot.totalCostUSD,
          restoredTokens: { inputTokens: totals.inputTokens, outputTokens: totals.outputTokens, cacheReadInputTokens: totals.cacheReadInputTokens, cacheCreationInputTokens: totals.cacheCreationInputTokens },
          restoredModelUsage: normalizedUsage(snapshot.modelUsage),
          totalAPIDurationMs: snapshot.totalAPIDuration,
          totalAPIDurationWithoutRetriesMs: snapshot.totalAPIDurationWithoutRetries,
          totalToolDurationMs: snapshot.totalToolDuration,
          totalLinesAdded: snapshot.totalLinesAdded,
          totalLinesRemoved: snapshot.totalLinesRemoved,
          hasUnknownModelCost: snapshot.hasUnknownModelCost ?? false,
          startedAt,
          logicalStartAt: Math.min(snapshot.startTime, startedAt),
        };
      }
      case "cost.reset":
        return {
          ...costLedgerStore.init({ costBudgetUsd: started.budgetUsd, costWarnRatio: started.warnRatio } as CoreConfig),
          ownerSessionId: (event.payload as { sessionId: string }).sessionId,
          startedAt: event.wallTs,
          pricing: started.pricing,
          aliases: started.aliases,
          orgPricing: started.orgPricing,
          defaultModel: started.defaultModel,
        };
      default:
        return started;
    }
  },

  apply(state: CostState, command: CostCommand): Result<readonly CostEvent[], Error> {
    switch (command.type) {
      case "cost.setBudget": {
        if (!Number.isFinite(command.payload.budgetUsd) || command.payload.budgetUsd < 0) return err(new Error("budgetUsd must be a finite number >= 0 (0 means no limit)"));
        const warnRatio = command.payload.warnRatio ?? state.warnRatio;
        if (!(warnRatio > 0 && warnRatio <= 1)) return err(new Error("warnRatio must be within (0, 1]"));
        return ok([{ type: "cost.budget.changed", payload: { budgetUsd: command.payload.budgetUsd, warnRatio } }]);
      }
      case "cost.loadPricing":
        for (const key of Object.keys(command.payload.pricing)) if (!MODEL_KEY.test(key)) return err(new Error(`model key contains control characters: ${JSON.stringify(key)}`));
        return ok([{ type: "pricing.updated", payload: { pricing: command.payload.pricing, ...(command.payload.aliases && { aliases: command.payload.aliases }), ...(command.payload.defaultModel !== undefined && { defaultModel: command.payload.defaultModel }) } }]);
      case "cost.setOrgPricing":
        return ok([{ type: "pricing.org.updated", payload: { org: command.payload.org } }]);
      case "cost.recordSideQuery":
        if (!Number.isFinite(command.payload.usd) || command.payload.usd < 0) return err(new Error("side query cost must be a finite number >= 0"));
        return ok([{ type: "cost.side_query", payload: { usd: command.payload.usd } }]);
      case "cost.recordToolDuration":
        if (!Number.isFinite(command.payload.ms) || command.payload.ms < 0) return err(new Error("tool duration must be a finite number >= 0"));
        return ok([{ type: "cost.tool_duration", payload: { ms: command.payload.ms } }]);
      case "cost.recordLinesChanged":
        if (!Number.isFinite(command.payload.added) || !Number.isFinite(command.payload.removed) || command.payload.added < 0 || command.payload.removed < 0) return err(new Error("line counts must be finite numbers >= 0"));
        return ok([{ type: "cost.lines_changed", payload: command.payload }]);
      case "cost.recordSafetyStop":
        return ok([{ type: "cost.safety_stop", payload: null }]);
      case "cost.trackSinceResult":
        return ok([{ type: "cost.track_since_result", payload: null }]);
      case "cost.takeSinceResult":
        return ok([{ type: "cost.take_since_result", payload: null }]);
      case "cost.scopeTo":
        if (command.payload.sessionId === "") return err(new Error("sessionId must not be empty"));
        return ok([{ type: "cost.scoped", payload: { sessionId: command.payload.sessionId } }]);
      case "cost.restore": {
        const snapshot = command.payload.snapshot;
        if (!Number.isFinite(snapshot.totalCostUSD) || snapshot.totalCostUSD < 0 || snapshot.totalCostUSD > MAX_COST_USD) return err(new Error("snapshot.totalCostUSD out of range"));
        for (const key of Object.keys(snapshot.modelUsage)) if (!MODEL_KEY.test(key)) return err(new Error(`snapshot model key contains control characters: ${JSON.stringify(key)}`));
        return ok([{ type: "cost.restored", payload: command.payload }]);
      }
      case "cost.anchorLogicalStart":
        return ok([{ type: "cost.clock.anchored", payload: { logicalStartAt: command.payload.logicalStartAt } }]);
      case "cost.restartClock":
        return ok([{ type: "cost.clock.restarted", payload: null }]);
      case "cost.reset":
        return ok([{ type: "cost.reset", payload: { sessionId: command.payload.sessionId } }]);
    }
  },

  selectView(state: CostState, _config: CoreConfig, seq: number): CostView {
    const usages = modelUsage(state.entries, state.restoredModelUsage);
    const totals = totalsOf(usages);
    const total = state.restoredCostUSD + liveCostUsd(state);
    const ratio = state.budgetUsd > 0 ? total / state.budgetUsd : null;
    const level = ratio === null ? "ok" : ratio >= 1 ? "over" : ratio >= state.warnRatio ? "warn" : "ok";
    const promptTokens = totals.inputTokens + totals.cacheReadInputTokens + totals.cacheCreationInputTokens;
    const unpriced = [...new Set(Object.values(state.entries).filter((entry) => entry.cost.unknownModel).map((entry) => entry.model))].sort();
    return {
      kind: "cost",
      title: "Session cost",
      updatedSeq: seq,
      ownerSessionId: state.ownerSessionId,
      totalUsd: total,
      restoredUsd: state.restoredCostUSD,
      sideQueryUsd: state.sideQueryCostUSD,
      requests: Object.keys(state.entries).length,
      budgetUsd: state.budgetUsd,
      budgetRatio: ratio,
      level,
      perModel: Object.values(usages).sort((a, b) => b.costUSD - a.costUSD),
      totals: {
        inputTokens: totals.inputTokens,
        outputTokens: totals.outputTokens,
        cacheReadInputTokens: totals.cacheReadInputTokens,
        cacheCreationInputTokens: totals.cacheCreationInputTokens,
        webSearchRequests: totals.webSearchRequests,
      },
      cacheReadShare: promptTokens === 0 ? 0 : totals.cacheReadInputTokens / promptTokens,
      unpricedModels: unpriced,
      durations: {
        apiMs: state.totalAPIDurationMs,
        apiWithoutRetriesMs: state.totalAPIDurationWithoutRetriesMs,
        toolMs: state.totalToolDurationMs,
        sessionMs: 0,
      },
      lines: { added: state.totalLinesAdded, removed: state.totalLinesRemoved },
      safetyStops: state.safetyStops,
    };
  },

  snapshot(state: CostState): ContentBlob {
    return { schemaVersion: 2, data: state };
  },

  restore(blob: ContentBlob): CostState {
    return blob.data as CostState;
  },

  invariants(state: CostState) {
    const list: string[] = [];
    if (state.budgetUsd < 0) list.push("budgetUsd below zero");
    if (totalCostUsd(state) > MAX_COST_USD) list.push("total cost exceeds the schema ceiling");
    const totals = totalsOf(modelUsage(state.entries, state.restoredModelUsage));
    for (const [field, value] of Object.entries(totals)) if (value < 0 || value > MAX_TOKENS) list.push(`${field} out of range`);
    for (const entry of Object.values(state.entries)) if (entry.cost.totalUsd < 0) list.push(`negative cost for request ${entry.requestId}`);
    for (const model of Object.keys(modelUsage(state.entries, state.restoredModelUsage))) if (!MODEL_KEY.test(model)) list.push(`model key contains control characters: ${JSON.stringify(model)}`);
    return violations(list);
  },

  healthProbe(state: CostState): HealthReport {
    const unpriced = [...new Set(Object.values(state.entries).filter((entry) => entry.cost.unknownModel).map((entry) => entry.model))];
    if (unpriced.length === 0) return HEALTH_OK;
    return { level: "degraded", details: unpriced.map((model) => `no pricing for model ${model}; billed at the default model rate`) };
  },
};

/** Buduje migawkę księgi kosztów na podany moment. */
function toSnapshot(state: CostState, now: number): CostSnapshot {
  return {
    ownerSessionId: state.ownerSessionId,
    totalCostUSD: totalCostUsd(state),
    totalAPIDuration: state.totalAPIDurationMs,
    totalAPIDurationWithoutRetries: state.totalAPIDurationWithoutRetriesMs,
    totalToolDuration: state.totalToolDurationMs,
    startTime: state.startedAt === 0 ? now : state.startedAt,
    sessionLogicalStartTime: state.logicalStartAt,
    totalLinesAdded: state.totalLinesAdded,
    totalLinesRemoved: state.totalLinesRemoved,
    restoredCostUSD: state.restoredCostUSD,
    restoredTokens: state.restoredTokens,
    hasUnknownModelCost: state.hasUnknownModelCost,
    safetyStops: state.safetyStops,
    modelUsage: modelUsage(state.entries, state.restoredModelUsage),
  };
}

/** Zwraca czas trwania sesji w milisekundach; wartość zero, gdy sesja nie została rozpoczęta. */
function sessionDurationMs(state: CostState, now: number): number {
  return state.startedAt === 0 ? 0 : Math.max(0, now - state.startedAt);
}

/**
 * Zwraca moment rozpoczęcia sesji, z uwzględnieniem początku logicznego przywróconego z migawki.
 */
function sessionStartTime(state: CostState): number {
  return state.logicalStartAt ?? state.startedAt;
}

export { DEFAULT_PROVIDER, costBasisOf, costLedgerStore, modelUsage, totalsOf, totalCostUsd, liveCostUsd, toSnapshot, sessionDurationMs, sessionStartTime, MESSAGE_STOP, MAX_TOKENS, MAX_COST_USD, UNPRICED };
export type { CostBasis, ModelUsage, TokenTotals, UsageSettled, CostEntry, CostState, CostEvent, CostCommand, CostSnapshot, CostView };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
