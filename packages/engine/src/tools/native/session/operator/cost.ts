// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/operator/cost.ts
// Responsibility:   moduł definiuje narzędzie, które zestawia koszt sesji, limity i prognozę, oraz udostępnia innym programom stan budżetu sesji.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów common, ledger i usage programu sesji.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineCommandTool, isoStamp } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { AREA, FORMAT_PROPERTY, SINCE_PROPERTY, UNTIL_PROPERTY, compact, numberOf, percent, render, textOf, usd } from "./common.ts";
import { sessionRef } from "../common.ts";
import { evaluateLimits, forecast, openLedger, readFilter, sum } from "./ledger.ts";
import type { CostReport, Forecast, Ledger, LimitRow, LimitState, ToolRow, UsageRow } from "./ledger.ts";
import { USAGE_FILE, findPrice, recordCost } from "./usage.ts";

const STATE_LABEL: Record<LimitState, string> = { ok: "ok", warn: "ostrzeżenie", exceeded: "przekroczony" };
const SUMMARY_TOP = 3;
/** Domyślna liczba wierszy polecenia breakdown; mieści wynik w limicie znaków rdzenia. */
const BREAKDOWN_ROWS = 8;
const TIMELINE_ROWS = 24;

/** Stan budżetu sesji dla innych programów (sekcja budżetu w narzędziu Status). */
interface SessionBudget {
  spentUsd: number;
  limitUsd: number | null;
  remainingUsd: number | null;
  state: LimitState | "unset";
}

/** Filtry zużycia modeli; polecenie `budget` ich nie przyjmuje, bo limity dotyczą zawsze całej sesji. */
const USAGE_FILTERS: Record<string, JsonSchemaProperty> = {
  since: SINCE_PROPERTY,
  until: UNTIL_PROPERTY,
  model: { type: "string", minLength: 1, maxLength: 120, description: "Zawęża zużycie do jednego modelu. Domyślnie wszystkie modele." },
  agent: { type: "string", minLength: 1, maxLength: 120, description: "Zawęża zużycie do jednego agenta (main albo identyfikator agenta w tle). Domyślnie wszyscy agenci." },
};

/** Filtry zużycia i pomiarów narzędzi; `timeline` liczy wyłącznie zużycie modeli, więc filtra `tool` nie przyjmuje. */
const FILTERS: Record<string, JsonSchemaProperty> = {
  ...USAGE_FILTERS,
  tool: { type: "string", minLength: 1, maxLength: 64, description: "Zawęża pomiary do jednego narzędzia. Domyślnie wszystkie narzędzia." },
};

const SHARED: Record<string, JsonSchemaProperty> = { format: FORMAT_PROPERTY };

function hours(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? minutes + " min" : Math.floor(minutes / 60) + " h " + (minutes % 60) + " min";
}

function byCost<T extends { costUsd: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => right.costUsd - left.costUsd);
}

function tokensOf(row: UsageRow): number {
  return row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens;
}

/** Pierwszy wiersz zestawienia; budżet dotyczy zawsze całej sesji, więc przy filtrze jest oznaczony jako budżet sesji. */
function headLine(report: CostReport, session: LimitRow | undefined, narrowed = false): string {
  if (report.origin === "none") return "koszt modeli: brak danych zużycia (usługa usage niepodłączona, brak pliku " + AREA + "/" + USAGE_FILE + " w katalogu sesji)";
  const cost = "koszt " + usd(report.totalUsd) + " (" + report.requests + " żądań)";
  if (session === undefined) return cost + " | budżet nieustawiony";
  return cost + " | budżet " + (narrowed ? "całej sesji " : "") + usd(session.limitUsd) + ", pozostało " + usd(session.remainingUsd) + " (" + percent(Math.max(0, session.remainingUsd), session.limitUsd) + "), stan " + STATE_LABEL[session.state];
}

function tokenLine(report: CostReport): string {
  if (report.requests === 0) return "";
  const total = (pick: (row: UsageRow) => number): string => compact(sum(report.models, pick));
  return (
    "tokeny: wejście " + total((row) => row.inputTokens) + ", wyjście " + total((row) => row.outputTokens) + ", pamięć odczyt " + total((row) => row.cacheReadTokens) + ", zapis " + total((row) => row.cacheWriteTokens) +
    " | oszczędność z pamięci podręcznej " + usd(report.cacheSavedUsd)
  );
}

function topLine(label: string, rows: readonly UsageRow[]): string {
  if (rows.length === 0) return "";
  const shown = byCost(rows).slice(0, SUMMARY_TOP).map((row) => row.key + " " + usd(row.costUsd));
  const rest = rows.length - shown.length;
  return label + ": " + shown.join("; ") + (rest > 0 ? "; +" + rest : "");
}

function toolLine(report: CostReport): string {
  if (report.tools.length === 0) return "";
  const shown = byCost(report.tools).slice(0, SUMMARY_TOP).map((row) => row.key + " " + usd(row.costUsd) + "/" + row.calls + " wyw.");
  return "narzędzia (szac., cena wejścia " + report.contextModel + "): " + shown.join("; ") + " | ucięcie wyników oszczędziło " + usd(report.truncationSavedUsd);
}

function forecastLine(outlook: Forecast | null): string {
  if (outlook === null) return "";
  return "tempo " + usd(outlook.perHourUsd) + "/h" + (outlook.exhaustedInMs === null ? "" : "; budżet wystarczy na " + hours(outlook.exhaustedInMs));
}

function limitLine(row: LimitRow): string {
  return row.scope + " " + row.key + ": " + STATE_LABEL[row.state] + ", " + usd(row.spentUsd) + " z " + usd(row.limitUsd) + ", pozostało " + usd(row.remainingUsd);
}

function notesOf(report: CostReport): string[] {
  const notes = [...report.problems];
  if (report.unpricedModels.length > 0) notes.push("brak cennika dla: " + report.unpricedModels.join(", ") + " (koszt tych żądań nie jest wliczony)");
  return notes;
}

function noteLine(report: CostReport): string {
  const notes = notesOf(report);
  return notes.length === 0 ? "" : "uwagi: " + notes.join("; ");
}

function filtered(input: Record<string, unknown>): boolean {
  return ["since", "until", "model", "agent", "tool"].some((name) => input[name] !== undefined);
}

/** Zestawienie całej sesji oraz, gdy podano filtr, zestawienie zawężone; limity dotyczą zawsze całej sesji. */
async function ledgers(input: Record<string, unknown>, context: ToolContext): Promise<{ whole: Ledger; view: Ledger }> {
  const whole = await openLedger(context);
  const view = filtered(input) ? await openLedger(context, readFilter(input, context.clock.now())) : whole;
  return { whole, view };
}

async function summary(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { whole, view } = await ledgers(input, context);
  const limits = evaluateLimits(whole.report, whole.settings.limits);
  const outlook = forecast(whole.report, whole.settings.limits, context.clock.now());
  const alerts = limits.filter((row) => row.scope !== "session" && row.state !== "ok");
  const lines = [
    headLine(view.report, limits.find((row) => row.scope === "session"), view !== whole),
    tokenLine(view.report),
    topLine("modele", view.report.models),
    topLine("agenci", view.report.agents),
    toolLine(view.report),
    forecastLine(outlook),
    alerts.length === 0 ? "" : "limity: " + alerts.map(limitLine).join("; "),
    noteLine(view.report),
  ];
  const report = view.report;
  const brief = {
    costUsd: report.totalUsd,
    requests: report.requests,
    budget: limits.find((row) => row.scope === "session") ?? null,
    cacheSavedUsd: report.cacheSavedUsd,
    toolsUsd: report.toolsUsd,
    truncationSavedUsd: report.truncationSavedUsd,
    forecast: outlook,
    alerts,
    notes: notesOf(report),
  };
  return render(input, lines, { report, limits, forecast: outlook }, brief);
}

/** Wiersz modelu albo agenta; pamięć podręczna i jej oszczędność tylko przy wartościach niezerowych. */
function usageRowLine(row: UsageRow): string {
  const unpriced = row.unpriced > 0 ? " | bez cennika " + row.unpriced : "";
  const cached = row.cacheReadTokens > 0 || row.cacheWriteTokens > 0 ? " odczyt " + compact(row.cacheReadTokens) + " zapis " + compact(row.cacheWriteTokens) : "";
  const saved = row.cacheSavedUsd > 0 ? " | pamięć " + usd(row.cacheSavedUsd) : "";
  return row.key + " " + usd(row.costUsd) + " | żądań " + row.requests + " | wej " + compact(row.inputTokens) + " wyj " + compact(row.outputTokens) + cached + saved + unpriced;
}

/** Wiersz narzędzia albo polecenia; znaki pełne i oszczędność ucięcia tylko wtedy, gdy wynik był ucinany. */
function toolRowLine(row: ToolRow): string {
  const errors = row.errors > 0 ? " (błędy " + row.errors + ")" : "";
  const size = row.delivered === row.chars ? compact(row.chars) + " zn." : "kontekst " + compact(row.delivered) + " zn. z " + compact(row.chars);
  const saved = row.savedUsd > 0 ? " | ucięcie " + usd(row.savedUsd) : "";
  return row.key + " " + usd(row.costUsd) + " | wyw. " + row.calls + errors + " | " + size + saved + " | czas " + compact(row.totalMs) + " ms";
}

function sortRows<T>(rows: readonly T[], order: string, cost: (row: T) => number, tokens: (row: T) => number, calls: (row: T) => number): T[] {
  const value = order === "tokens" ? tokens : order === "calls" ? calls : cost;
  return [...rows].sort((left, right) => value(right) - value(left));
}

async function breakdown(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { view } = await ledgers(input, context);
  const dimension = textOf(input["by"], "model");
  const order = textOf(input["sort"], "cost");
  const top = numberOf(input["top"], BREAKDOWN_ROWS);
  const lines: string[] = [];
  let rows: readonly (UsageRow | ToolRow)[];
  if (dimension === "model" || dimension === "agent") {
    const sorted = sortRows(dimension === "model" ? view.report.models : view.report.agents, order, (row) => row.costUsd, tokensOf, (row) => row.requests);
    rows = sorted;
    lines.push(...sorted.slice(0, top).map(usageRowLine));
  } else {
    const sorted = sortRows(dimension === "tool" ? view.report.tools : view.report.commands, order, (row) => row.costUsd, (row) => row.tokens, (row) => row.calls);
    rows = sorted;
    lines.push(...sorted.slice(0, top).map(toolRowLine));
  }
  if (rows.length === 0) lines.push("brak danych dla wymiaru " + dimension);
  if (rows.length > top) lines.push("+" + (rows.length - top) + " dalszych (parametr top)");
  lines.push(noteLine(view.report));
  return render(input, lines, { by: dimension, sort: order, rows });
}

async function budget(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { report, settings } = await openLedger(context);
  const limits = evaluateLimits(report, settings.limits);
  const outlook = forecast(report, settings.limits, context.clock.now());
  const lines = limits.length === 0 ? ["limity nieustawione; wydano " + usd(report.totalUsd)] : limits.map(limitLine);
  lines.push(forecastLine(outlook), "próg ostrzeżenia " + percent(settings.limits.warnRatio, 1) + " limitu; limity ustawia Operator", noteLine(report));
  return render(input, lines, { spentUsd: report.totalUsd, limits, forecast: outlook, warnRatio: settings.limits.warnRatio });
}

interface TimeBucket {
  at: number;
  requests: number;
  costUsd: number;
  tokens: number;
}

async function timeline(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { view } = await ledgers(input, context);
  const size = numberOf(input["bucket_min"], 10) * 60_000;
  const buckets = new Map<number, TimeBucket>();
  for (const record of view.usage) {
    const at = Math.floor(record.at / size) * size;
    const bucket = buckets.get(at) ?? { at, requests: 0, costUsd: 0, tokens: 0 };
    bucket.requests += 1;
    bucket.costUsd += recordCost(record, findPrice(view.settings.prices, record.model)) ?? 0;
    bucket.tokens += record.inputTokens + record.outputTokens + record.cacheReadTokens + record.cacheWriteTokens;
    buckets.set(at, bucket);
  }
  const rows = [...buckets.values()].sort((left, right) => left.at - right.at);
  const peak = Math.max(0, ...rows.map((row) => row.costUsd));
  const shown = rows.slice(-TIMELINE_ROWS);
  const lines = shown.map((row) => isoStamp(row.at) + " " + usd(row.costUsd) + " | żądań " + row.requests + " | tokeny " + compact(row.tokens) + (row.costUsd === peak && peak > 0 ? " | szczyt" : ""));
  if (rows.length === 0) lines.push("brak wpisów zużycia w okresie");
  if (rows.length > shown.length) lines.unshift("pominięto " + (rows.length - shown.length) + " wcześniejszych przedziałów (parametr since)");
  return render(input, lines, { bucketMin: size / 60_000, buckets: rows });
}

function csvRows(report: CostReport): string {
  const lines = ["dimension,key,calls,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,context_chars,cost_usd,saved_usd"];
  const usageLine = (dimension: string, row: UsageRow): string =>
    [dimension, JSON.stringify(row.key), row.requests, row.inputTokens, row.outputTokens, row.cacheReadTokens, row.cacheWriteTokens, 0, row.costUsd.toFixed(6), row.cacheSavedUsd.toFixed(6)].join(",");
  const toolLineOf = (dimension: string, row: ToolRow): string => [dimension, JSON.stringify(row.key), row.calls, 0, 0, 0, 0, row.delivered, row.costUsd.toFixed(6), row.savedUsd.toFixed(6)].join(",");
  lines.push(...report.models.map((row) => usageLine("model", row)), ...report.agents.map((row) => usageLine("agent", row)));
  lines.push(...report.tools.map((row) => toolLineOf("tool", row)), ...report.commands.map((row) => toolLineOf("command", row)));
  return lines.join("\n") + "\n";
}

async function exportReport(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { whole, view } = await ledgers(input, context);
  const limits = evaluateLimits(whole.report, whole.settings.limits);
  const kind = textOf(input["file_format"], "json");
  const body = kind === "csv" ? csvRows(view.report) : JSON.stringify({ generatedAt: isoStamp(context.clock.now()), report: view.report, limits }, null, 2) + "\n";
  const path = context.session.write(AREA + "/cost-" + context.call.id + "." + kind, body);
  context.audit({ event: "cost_export", chars: body.length });
  const lines = [sessionRef(context.session.dir, path), "wierszy: modele " + view.report.models.length + ", agenci " + view.report.agents.length + ", narzędzia " + view.report.tools.length + ", polecenia " + view.report.commands.length + " | koszt " + usd(view.report.totalUsd)];
  return render(input, lines, { path, chars: body.length });
}

/** Stan budżetu całej sesji; funkcja dla integratora łączącego usługę kosztu z narzędziem Status. */
async function sessionBudget(context: ToolContext): Promise<SessionBudget> {
  const { report, settings } = await openLedger(context);
  const session = evaluateLimits(report, settings.limits).find((row) => row.scope === "session");
  if (session === undefined) return { spentUsd: report.totalUsd, limitUsd: null, remainingUsd: null, state: "unset" };
  return { spentUsd: session.spentUsd, limitUsd: session.limitUsd, remainingUsd: session.remainingUsd, state: session.state };
}

/**
 * Definicja narzędzia SessionCost, które zestawia koszt sesji według modeli, agentów i narzędzi, ocenia limity kosztów i podaje prognozę. Narzędzie jest tylko do odczytu; błędy argumentów są zgłaszane jako `ToolError`.
 */
const sessionCost = defineCommandTool({
  name: "SessionCost",
  title: "Koszt sesji",
  description:
    "Rozlicza koszt sesji według modelu, agenta i narzędzia: wydatki w USD, tokeny, oszczędność z pamięci podręcznej, pozostały budżet i limity ustawione przez Operatora. Koszt narzędzi jest szacunkiem wyniku wczytanego do kontekstu. Niczego nie zmienia poza plikiem polecenia export w katalogu sesji.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  control: true,
  defaultCommand: "summary",
  shared: SHARED,
  commands: {
    summary: { description: "koszt, tokeny, budżet i najdroższe pozycje w kilku wierszach", properties: FILTERS, run: summary },
    breakdown: {
      description: "pełny podział według wybranego wymiaru",
      properties: {
        ...FILTERS,
        by: { type: "string", enum: ["model", "agent", "tool", "command"], description: "Wymiar podziału: model, agent, tool albo command (narzędzie z poleceniem). Domyślnie model." },
        sort: { type: "string", enum: ["cost", "tokens", "calls"], description: "Kolejność malejąca: cost, tokens albo calls. Domyślnie cost." },
        top: { type: "integer", minimum: 1, maximum: 200, description: "Największa liczba wierszy. Domyślnie " + BREAKDOWN_ROWS + "." },
      },
      run: breakdown,
    },
    budget: { description: "limity Operatora ze stanem, wydatkiem i prognozą wyczerpania dla całej sesji", run: budget },
    timeline: {
      description: "koszt w przedziałach czasu ze wskazaniem szczytu",
      properties: { ...USAGE_FILTERS, bucket_min: { type: "integer", minimum: 1, maximum: 1440, description: "Długość przedziału w minutach. Domyślnie 10." } },
      run: timeline,
    },
    export: {
      description: "zapis pełnego zestawienia do pliku w katalogu sesji",
      sideEffects: "write",
      properties: { ...FILTERS, file_format: { type: "string", enum: ["json", "csv"], description: "Format pliku zestawienia: json albo csv. Domyślnie json." } },
      run: exportReport,
    },
  },
});

export { sessionCost, sessionBudget };
export type { SessionBudget };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
