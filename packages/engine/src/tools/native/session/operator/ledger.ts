// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/operator/ledger.ts
// Responsibility:   moduł buduje zestawienia zużycia modeli i narzędzi, ocenia limity kosztów oraz wyznacza prognozę wydatków sesji.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów common i usage programu sesji.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { CallMetric, ToolContext } from "../../core/index.ts";
import { parseMoment, textOf } from "./common.ts";
import { MILLION, cacheSaving, findPrice, loadMetrics, loadUsage, readCostSettings, recordCost } from "./usage.ts";
import type { CostLimits, CostSettings, ModelPrice, UsageRecord } from "./usage.ts";

/** To wiersz zestawienia zużycia modeli (według modelu albo agenta). */
interface UsageRow {
  key: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  cacheSavedUsd: number;
  unpriced: number;
}

/** Wiersz zestawienia narzędzi; koszt jest szacunkiem jednokrotnego wczytania wyniku do kontekstu. */
interface ToolRow {
  key: string;
  calls: number;
  errors: number;
  chars: number;
  delivered: number;
  omitted: number;
  tokens: number;
  costUsd: number;
  savedUsd: number;
  totalMs: number;
}

/** To raport kosztów: pochodzenie danych, przedział czasu, zestawienia zużycia oraz pozostałe dane. */
interface CostReport {
  origin: "service" | "file" | "none";
  from: number | null;
  to: number | null;
  totalUsd: number;
  requests: number;
  cacheSavedUsd: number;
  toolsUsd: number;
  truncationSavedUsd: number;
  contextModel: string;
  models: UsageRow[];
  agents: UsageRow[];
  tools: ToolRow[];
  commands: ToolRow[];
  unpricedModels: string[];
  problems: string[];
}

/** To stan limitu kosztów: w normie, ostrzeżenie albo przekroczony. */
type LimitState = "ok" | "warn" | "exceeded";

/** To wiersz oceny limitu kosztów: zakres, klucz, wartość limitu, zużycie i stan. */
interface LimitRow {
  scope: "session" | "model" | "agent" | "tool";
  key: string;
  limitUsd: number;
  spentUsd: number;
  remainingUsd: number;
  state: LimitState;
}

/** To prognoza wydatków sesji: koszt na godzinę i czas do wyczerpania budżetu. */
interface Forecast {
  perHourUsd: number;
  /** Czas do wyczerpania budżetu sesji w ms albo `null`, gdy budżet nie jest ustawiony. */
  exhaustedInMs: number | null;
}

/** To filtr zestawienia kosztów: przedział czasu oraz pozostałe warunki wyboru. */
interface CostFilter {
  since: number;
  until: number;
  model: string;
  agent: string;
  tool: string;
}

/** To księga kosztów: ustawienia, raport i pozostałe dane potrzebne do oceny limitów. */
interface Ledger {
  settings: CostSettings;
  report: CostReport;
  usage: UsageRecord[];
}

function emptyUsageRow(key: string): UsageRow {
  return { key, requests: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, cacheSavedUsd: 0, unpriced: 0 };
}

function emptyToolRow(key: string): ToolRow {
  return { key, calls: 0, errors: 0, chars: 0, delivered: 0, omitted: 0, tokens: 0, costUsd: 0, savedUsd: 0, totalMs: 0 };
}

function rowIn<T>(rows: Map<string, T>, key: string, create: (key: string) => T): T {
  let row = rows.get(key);
  if (row === undefined) {
    row = create(key);
    rows.set(key, row);
  }
  return row;
}

function addUsage(row: UsageRow, record: UsageRecord, cost: number | null, saved: number): void {
  row.requests += 1;
  row.inputTokens += record.inputTokens;
  row.outputTokens += record.outputTokens;
  row.cacheReadTokens += record.cacheReadTokens;
  row.cacheWriteTokens += record.cacheWriteTokens;
  row.cacheSavedUsd += saved;
  if (cost === null) row.unpriced += 1;
  else row.costUsd += cost;
}

function addMetric(row: ToolRow, metric: CallMetric, price: ModelPrice | null, charsPerToken: number): void {
  const perChar = price === null ? 0 : price.input / MILLION / charsPerToken;
  row.calls += 1;
  if (metric.state !== "done") row.errors += 1;
  row.chars += metric.chars;
  row.delivered += metric.delivered;
  row.omitted += metric.omitted;
  row.tokens += metric.delivered / charsPerToken;
  row.costUsd += metric.delivered * perChar;
  row.savedUsd += metric.omitted * perChar;
  row.totalMs += metric.totalMs;
}

/** Odczytuje filtr okresu i wymiarów z parametrów wywołania. */
function readFilter(input: Record<string, unknown>, now: number): CostFilter {
  return {
    since: parseMoment(input["since"], "since", now, 0),
    until: parseMoment(input["until"], "until", now, Number.MAX_SAFE_INTEGER),
    model: textOf(input["model"]),
    agent: textOf(input["agent"]),
    tool: textOf(input["tool"]),
  };
}

function usageMatches(record: UsageRecord, filter: CostFilter): boolean {
  if (record.at < filter.since || record.at > filter.until) return false;
  return (filter.model === "" || record.model === filter.model) && (filter.agent === "" || record.agent === filter.agent);
}

function metricMatches(metric: CallMetric, filter: CostFilter): boolean {
  return metric.at >= filter.since && metric.at <= filter.until && (filter.tool === "" || metric.tool === filter.tool);
}

/** Model, którego ceną wejścia wycenia się wyniki narzędzi: ustawienie Operatora albo model o największym wejściu. */
function contextModelOf(settings: CostSettings, models: UsageRow[]): string {
  if (settings.contextModel !== "") return settings.contextModel;
  const busiest = [...models].sort((left, right) => right.inputTokens + right.cacheReadTokens - (left.inputTokens + left.cacheReadTokens))[0];
  return busiest?.key ?? "*";
}

/**
 * Sumuje wartości liczbowe wyznaczone dla wierszy.
 *
 * @param rows Wiersze zestawienia.
 * @param value Funkcja wyznaczająca wartość wiersza.
 * @returns Suma wartości.
 */
function sum<T>(rows: readonly T[], value: (row: T) => number): number {
  return rows.reduce((total, row) => total + value(row), 0);
}

function span(usage: readonly UsageRecord[]): [number | null, number | null] {
  const moments = usage.map((record) => record.at).filter((at) => at > 0);
  return moments.length === 0 ? [null, null] : [Math.min(...moments), Math.max(...moments)];
}

/** Składa zestawienie kosztu z wpisów zużycia i pomiarów wywołań. */
function buildReport(usage: readonly UsageRecord[], metrics: readonly CallMetric[], settings: CostSettings, origin: CostReport["origin"]): CostReport {
  const models = new Map<string, UsageRow>();
  const agents = new Map<string, UsageRow>();
  for (const record of usage) {
    const price = findPrice(settings.prices, record.model);
    const cost = recordCost(record, price);
    const saved = cacheSaving(record, price);
    addUsage(rowIn(models, record.model, emptyUsageRow), record, cost, saved);
    addUsage(rowIn(agents, record.agent, emptyUsageRow), record, cost, saved);
  }
  const modelRows = [...models.values()];
  const contextModel = contextModelOf(settings, modelRows);
  const contextPrice = findPrice(settings.prices, contextModel);
  const tools = new Map<string, ToolRow>();
  const commands = new Map<string, ToolRow>();
  for (const metric of metrics) {
    addMetric(rowIn(tools, metric.tool, emptyToolRow), metric, contextPrice, settings.charsPerToken);
    if (metric.command !== null) addMetric(rowIn(commands, metric.tool + "." + metric.command, emptyToolRow), metric, contextPrice, settings.charsPerToken);
  }
  const toolRows = [...tools.values()];
  const [from, to] = span(usage);
  return {
    origin,
    from,
    to,
    totalUsd: sum(modelRows, (row) => row.costUsd),
    requests: usage.length,
    cacheSavedUsd: sum(modelRows, (row) => row.cacheSavedUsd),
    toolsUsd: sum(toolRows, (row) => row.costUsd),
    truncationSavedUsd: sum(toolRows, (row) => row.savedUsd),
    contextModel,
    models: modelRows,
    agents: [...agents.values()],
    tools: toolRows,
    commands: [...commands.values()],
    unpricedModels: modelRows.filter((row) => row.unpriced > 0).map((row) => row.key),
    problems: [...settings.problems],
  };
}

/** Wczytuje dane sesji i składa zestawienie; filtr zawęża okres, model, agenta i narzędzie. */
async function openLedger(context: ToolContext, filter: CostFilter | null = null): Promise<Ledger> {
  const settings = readCostSettings(context.env);
  const loaded = await loadUsage(context);
  const usage = filter === null ? loaded.records : loaded.records.filter((record) => usageMatches(record, filter));
  const metrics = filter === null ? loadMetrics(context) : loadMetrics(context).filter((metric) => metricMatches(metric, filter));
  return { settings, usage, report: buildReport(usage, metrics, settings, loaded.origin) };
}

function limitState(spent: number, limit: number, warnRatio: number): LimitState {
  if (spent >= limit) return "exceeded";
  return spent >= limit * warnRatio ? "warn" : "ok";
}

function limitRows(scope: LimitRow["scope"], limits: Record<string, number>, spent: Map<string, number>, warnRatio: number): LimitRow[] {
  return Object.entries(limits).map(([key, limitUsd]) => {
    const spentUsd = spent.get(key) ?? 0;
    return { scope, key, limitUsd, spentUsd, remainingUsd: limitUsd - spentUsd, state: limitState(spentUsd, limitUsd, warnRatio) };
  });
}

function spentBy(rows: readonly { key: string; costUsd: number }[]): Map<string, number> {
  return new Map(rows.map((row) => [row.key, row.costUsd]));
}

/** Zestawia limity Operatora z wydatkami całej sesji; pierwszy wiersz to budżet sesji, gdy jest ustawiony. */
function evaluateLimits(report: CostReport, limits: CostLimits): LimitRow[] {
  const rows: LimitRow[] = [];
  if (limits.session !== null)
    rows.push({ scope: "session", key: "session", limitUsd: limits.session, spentUsd: report.totalUsd, remainingUsd: limits.session - report.totalUsd, state: limitState(report.totalUsd, limits.session, limits.warnRatio) });
  rows.push(...limitRows("model", limits.model, spentBy(report.models), limits.warnRatio));
  rows.push(...limitRows("agent", limits.agent, spentBy(report.agents), limits.warnRatio));
  rows.push(...limitRows("tool", limits.tool, spentBy(report.tools), limits.warnRatio));
  return rows;
}

/** Tempo wydatków i czas do wyczerpania budżetu sesji; `null`, gdy okres pomiaru jest krótszy niż minuta. */
function forecast(report: CostReport, limits: CostLimits, now: number): Forecast | null {
  if (report.from === null || report.totalUsd <= 0) return null;
  const elapsed = now - report.from;
  if (elapsed < 60_000) return null;
  const perHourUsd = (report.totalUsd / elapsed) * 3_600_000;
  if (limits.session === null) return { perHourUsd, exhaustedInMs: null };
  return { perHourUsd, exhaustedInMs: Math.max(0, ((limits.session - report.totalUsd) / perHourUsd) * 3_600_000) };
}

export { readFilter, buildReport, openLedger, evaluateLimits, forecast, sum };
export type { UsageRow, ToolRow, CostReport, LimitRow, LimitState, Forecast, CostFilter, Ledger };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
