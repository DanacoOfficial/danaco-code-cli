// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { CoreConfig } from "./keys.ts";
import type { EnvelopedEvent } from "./event.ts";
import type { ModelPricing } from "./model-catalog.ts";
import type { ContentBlob, HealthReport, StateStore, StoreCommand, StoreEvent, ViewModel } from "./store.ts";
import { HEALTH_OK, violations } from "./store.ts";

interface Usage {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_creation_input_tokens: number | null;
  readonly cache_read_input_tokens: number | null;
  readonly cache_creation?: { readonly ephemeral_5m_input_tokens: number; readonly ephemeral_1h_input_tokens: number };
  readonly service_tier?: string;
  readonly server_tool_use?: { readonly web_search_requests: number };
  readonly iterations?: number | null;
}

interface UsageSettled {
  readonly requestId: string;
  readonly model: string;
  readonly modelCode: string;
  readonly attempt: number;
  readonly usage: Usage;
}

interface CostBreakdown {
  readonly inputUsd: number;
  readonly outputUsd: number;
  readonly cacheReadUsd: number;
  readonly cacheWrite5mUsd: number;
  readonly cacheWrite1hUsd: number;
  readonly totalUsd: number;
  readonly priced: boolean;
}

interface CostEntry extends UsageSettled {
  readonly seq: number;
  readonly cost: CostBreakdown;
}

interface ModelTotals {
  readonly model: string;
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly totalUsd: number;
}

interface CostState {
  readonly pricing: Readonly<Record<string, ModelPricing>>;
  readonly entries: Readonly<Record<string, CostEntry>>;
  readonly budgetUsd: number;
  readonly warnRatio: number;
  readonly unpricedModels: readonly string[];
}

type CostEvent =
  | StoreEvent<UsageSettled> & { type: "usage.settled" }
  | StoreEvent<{ pricing: Record<string, ModelPricing> }> & { type: "pricing.updated" }
  | StoreEvent<{ budgetUsd: number; warnRatio: number }> & { type: "cost.budget.changed" }
  | StoreEvent<null> & { type: "cost.reset" };

type CostCommand =
  | StoreCommand<{ budgetUsd: number; warnRatio?: number }> & { type: "cost.setBudget" }
  | StoreCommand<null> & { type: "cost.reset" }
  | StoreCommand<{ pricing: Record<string, ModelPricing> }> & { type: "cost.loadPricing" };

interface CostView extends ViewModel {
  readonly kind: "cost";
  readonly totalUsd: number;
  readonly requests: number;
  readonly budgetUsd: number;
  readonly budgetRatio: number | null;
  readonly level: "ok" | "warn" | "over";
  readonly perModel: readonly ModelTotals[];
  readonly unpricedModels: readonly string[];
  readonly cacheReadShare: number;
}

const PER_MILLION = 1e-6;
const MESSAGE_STOP = "sdk.message_stop";

function cacheWriteTokens(usage: Usage): { fiveMinutes: number; oneHour: number } {
  if (usage.cache_creation) {
    return { fiveMinutes: usage.cache_creation.ephemeral_5m_input_tokens, oneHour: usage.cache_creation.ephemeral_1h_input_tokens };
  }
  return { fiveMinutes: usage.cache_creation_input_tokens ?? 0, oneHour: 0 };
}

function computeCost(usage: Usage, pricing: ModelPricing | undefined): CostBreakdown {
  if (!pricing) return { inputUsd: 0, outputUsd: 0, cacheReadUsd: 0, cacheWrite5mUsd: 0, cacheWrite1hUsd: 0, totalUsd: 0, priced: false };
  const writes = cacheWriteTokens(usage);
  const inputUsd = usage.input_tokens * pricing.inputPerM * PER_MILLION;
  const outputUsd = usage.output_tokens * pricing.outputPerM * PER_MILLION;
  const cacheReadUsd = (usage.cache_read_input_tokens ?? 0) * pricing.cacheReadPerM * PER_MILLION;
  const cacheWrite5mUsd = writes.fiveMinutes * pricing.cacheWrite5mPerM * PER_MILLION;
  const cacheWrite1hUsd = writes.oneHour * pricing.cacheWrite1hPerM * PER_MILLION;
  return {
    inputUsd,
    outputUsd,
    cacheReadUsd,
    cacheWrite5mUsd,
    cacheWrite1hUsd,
    totalUsd: inputUsd + outputUsd + cacheReadUsd + cacheWrite5mUsd + cacheWrite1hUsd,
    priced: true,
  };
}

function totalsByModel(entries: Readonly<Record<string, CostEntry>>): readonly ModelTotals[] {
  const byModel = new Map<string, ModelTotals>();
  for (const entry of Object.values(entries)) {
    const previous = byModel.get(entry.model) ?? {
      model: entry.model,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalUsd: 0,
    };
    const writes = cacheWriteTokens(entry.usage);
    byModel.set(entry.model, {
      model: entry.model,
      requests: previous.requests + 1,
      inputTokens: previous.inputTokens + entry.usage.input_tokens,
      outputTokens: previous.outputTokens + entry.usage.output_tokens,
      cacheReadTokens: previous.cacheReadTokens + (entry.usage.cache_read_input_tokens ?? 0),
      cacheWriteTokens: previous.cacheWriteTokens + writes.fiveMinutes + writes.oneHour,
      totalUsd: previous.totalUsd + entry.cost.totalUsd,
    });
  }
  return [...byModel.values()].sort((a, b) => b.totalUsd - a.totalUsd);
}

function totalUsd(entries: Readonly<Record<string, CostEntry>>): number {
  let sum = 0;
  for (const entry of Object.values(entries)) sum += entry.cost.totalUsd;
  return sum;
}

function repriced(entries: Readonly<Record<string, CostEntry>>, pricing: Readonly<Record<string, ModelPricing>>): Record<string, CostEntry> {
  const next: Record<string, CostEntry> = {};
  for (const [requestId, entry] of Object.entries(entries)) next[requestId] = { ...entry, cost: computeCost(entry.usage, pricing[entry.model]) };
  return next;
}

function unpriced(entries: Readonly<Record<string, CostEntry>>): readonly string[] {
  const set = new Set<string>();
  for (const entry of Object.values(entries)) if (!entry.cost.priced) set.add(entry.model);
  return [...set].sort();
}

function isUsageSettled(payload: unknown): payload is UsageSettled {
  if (typeof payload !== "object" || payload === null) return false;
  const candidate = payload as Record<string, unknown>;
  return (
    typeof candidate.requestId === "string" &&
    typeof candidate.model === "string" &&
    typeof candidate.modelCode === "string" &&
    typeof candidate.attempt === "number" &&
    typeof candidate.usage === "object" &&
    candidate.usage !== null
  );
}

const costLedgerStore: StateStore<CostState, CostEvent, CostCommand, CostView> = {
  id: "cost",
  schemaVersion: 1,

  init(config: CoreConfig): CostState {
    return { pricing: {}, entries: {}, budgetUsd: config.costBudgetUsd, warnRatio: config.costWarnRatio, unpricedModels: [] };
  },

  reduce(state: CostState, event: EnvelopedEvent): CostState {
    switch (event.type) {
      case MESSAGE_STOP:
      case "usage.settled": {
        if (!isUsageSettled(event.payload)) return state;
        const settled = event.payload;
        const previous = state.entries[settled.requestId];
        if (previous && previous.attempt > settled.attempt) return state;
        const entry: CostEntry = { ...settled, seq: event.seq, cost: computeCost(settled.usage, state.pricing[settled.model]) };
        const entries = { ...state.entries, [settled.requestId]: entry };
        return { ...state, entries, unpricedModels: unpriced(entries) };
      }
      case "pricing.updated": {
        const pricing = { ...state.pricing, ...(event.payload as { pricing: Record<string, ModelPricing> }).pricing };
        const entries = repriced(state.entries, pricing);
        return { ...state, pricing, entries, unpricedModels: unpriced(entries) };
      }
      case "cost.budget.changed": {
        const payload = event.payload as { budgetUsd: number; warnRatio: number };
        return { ...state, budgetUsd: payload.budgetUsd, warnRatio: payload.warnRatio };
      }
      case "cost.reset":
        return { ...state, entries: {}, unpricedModels: [] };
      default:
        return state;
    }
  },

  apply(state: CostState, command: CostCommand): Result<readonly CostEvent[], Error> {
    switch (command.type) {
      case "cost.setBudget": {
        if (command.payload.budgetUsd < 0) return err(new Error("budgetUsd must be >= 0 (0 = no limit)"));
        const warnRatio = command.payload.warnRatio ?? state.warnRatio;
        if (warnRatio <= 0 || warnRatio > 1) return err(new Error("warnRatio must be in (0, 1]"));
        return ok([{ type: "cost.budget.changed", payload: { budgetUsd: command.payload.budgetUsd, warnRatio } }]);
      }
      case "cost.reset":
        return ok([{ type: "cost.reset", payload: null }]);
      case "cost.loadPricing":
        return ok([{ type: "pricing.updated", payload: { pricing: command.payload.pricing } }]);
    }
  },

  selectView(state: CostState, _config: CoreConfig, seq: number): CostView {
    const total = totalUsd(state.entries);
    const perModel = totalsByModel(state.entries);
    const ratio = state.budgetUsd > 0 ? total / state.budgetUsd : null;
    const level = ratio === null ? "ok" : ratio >= 1 ? "over" : ratio >= state.warnRatio ? "warn" : "ok";
    let cacheRead = 0;
    let inputAll = 0;
    for (const totals of perModel) {
      cacheRead += totals.cacheReadTokens;
      inputAll += totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
    }
    return {
      kind: "cost",
      title: "Session cost",
      updatedSeq: seq,
      totalUsd: total,
      requests: Object.keys(state.entries).length,
      budgetUsd: state.budgetUsd,
      budgetRatio: ratio,
      level,
      perModel,
      unpricedModels: state.unpricedModels,
      cacheReadShare: inputAll === 0 ? 0 : cacheRead / inputAll,
    };
  },

  snapshot(state: CostState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  restore(blob: ContentBlob): CostState {
    return blob.data as CostState;
  },

  invariants(state: CostState) {
    const list: string[] = [];
    if (state.budgetUsd < 0) list.push("budgetUsd < 0");
    for (const entry of Object.values(state.entries)) if (entry.cost.totalUsd < 0) list.push(`negative cost for ${entry.requestId}`);
    return violations(list);
  },

  healthProbe(state: CostState): HealthReport {
    if (state.unpricedModels.length === 0) return HEALTH_OK;
    return { level: "degraded", details: state.unpricedModels.map((model) => `no pricing for model ${model}`) };
  },
};

export { costLedgerStore, computeCost, cacheWriteTokens, totalsByModel, MESSAGE_STOP };
export type { Usage, UsageSettled, CostBreakdown, CostEntry, ModelTotals, CostState, CostEvent, CostCommand, CostView };
