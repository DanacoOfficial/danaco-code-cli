// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/operator/usage.ts
// Responsibility:   moduł wczytuje i normalizuje zapisy zużycia modeli, odczytuje ustawienia kosztów, wyznacza ceny modeli oraz koszt i oszczędność pamięci podręcznej.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułu common programu sesji.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { METRICS_FILE, parseMetrics } from "../../core/index.ts";
import type { CallMetric, EnvSource, ToolContext } from "../../core/index.ts";
import { AREA, isRecord, numberOf, optionalService, parseJsonLines, readSessionFile, settingNumber, settingObject, textOf } from "./common.ts";

/** Plik zużycia modeli w obszarze programu, używany, gdy usługa `usage` nie jest podłączona. */
const USAGE_FILE = "usage.jsonl";
/** To nazwa agenta głównego w zestawieniach zużycia. */
const MAIN_AGENT = "main";
const DEFAULT_PRICE_KEY = "*";
/** Liczba tokenów, względem której podawane są ceny modeli. */
const MILLION = 1_000_000;

/** Zużycie jednego żądania do modelu; `costUsd` równe `null` oznacza koszt liczony z cennika. */
interface UsageRecord {
  at: number;
  model: string;
  agent: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
}

/** Wąski interfejs księgi zużycia Code CLI (usługa `usage`); wpisy w kluczach snake_case albo camelCase. */
interface UsageSource {
  records(): readonly unknown[] | Promise<readonly unknown[]>;
}

/** To cena modelu w USD za milion tokenów. */
interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** To limity kosztów: limit sesji oraz limity według modeli, agentów i narzędzi. */
interface CostLimits {
  session: number | null;
  model: Record<string, number>;
  agent: Record<string, number>;
  tool: Record<string, number>;
  warnRatio: number;
}

/** To ustawienia kosztów: ceny modeli i limity. */
interface CostSettings {
  prices: Record<string, ModelPrice>;
  limits: CostLimits;
  charsPerToken: number;
  contextModel: string;
  problems: string[];
}

/** To wynik wczytania zużycia: zapisy oraz pochodzenie danych (usługa, plik albo brak). */
interface UsageLoad {
  records: UsageRecord[];
  origin: "service" | "file" | "none";
}

function pick(record: Record<string, unknown>, snake: string, camel: string): unknown {
  return record[snake] ?? record[camel];
}

function momentOf(value: unknown): number {
  if (typeof value === "number") return value;
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Sprowadza wpis księgi do postaci wewnętrznej; wpis bez nazwy modelu jest odrzucany. */
function normalizeUsage(raw: unknown): UsageRecord | null {
  if (!isRecord(raw)) return null;
  const model = textOf(raw["model"]).trim();
  if (model === "") return null;
  const cost = pick(raw, "cost_usd", "costUsd");
  return {
    at: momentOf(raw["at"] ?? raw["ts"]),
    model,
    agent: textOf(raw["agent"]).trim() || MAIN_AGENT,
    inputTokens: numberOf(pick(raw, "input_tokens", "inputTokens")),
    outputTokens: numberOf(pick(raw, "output_tokens", "outputTokens")),
    cacheReadTokens: numberOf(pick(raw, "cache_read_tokens", "cacheReadTokens")),
    cacheWriteTokens: numberOf(pick(raw, "cache_write_tokens", "cacheWriteTokens")),
    costUsd: typeof cost === "number" && Number.isFinite(cost) ? cost : null,
  };
}

/** Wczytuje zużycie modeli: z usługi `usage`, a bez niej z pliku `usage.jsonl` obszaru programu w katalogu sesji. */
async function loadUsage(context: ToolContext): Promise<UsageLoad> {
  const source = optionalService<UsageSource>(context, "usage");
  if (source !== null) {
    const raw = await source.records();
    return { records: raw.flatMap((item) => normalizeUsage(item) ?? []), origin: "service" };
  }
  const text = readSessionFile(context, AREA, USAGE_FILE);
  if (text === "") return { records: [], origin: "none" };
  return { records: parseJsonLines(text).flatMap((item) => normalizeUsage(item) ?? []), origin: "file" };
}

/** Wczytuje pomiary wywołań narzędzi zapisane przez rdzeń. */
function loadMetrics(context: ToolContext): CallMetric[] {
  return parseMetrics(readSessionFile(context, METRICS_FILE));
}

function priceOf(raw: unknown): ModelPrice | null {
  if (!isRecord(raw)) return null;
  const input = numberOf(raw["input"], -1);
  if (input < 0) return null;
  return { input, output: numberOf(raw["output"], input), cacheRead: numberOf(pick(raw, "cache_read", "cacheRead"), input), cacheWrite: numberOf(pick(raw, "cache_write", "cacheWrite"), input) };
}

function limitMap(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([key, value]) => (typeof value === "number" && value >= 0 ? [[key, value] as const] : [])));
}

/** Czyta cennik i limity Operatora ze zmiennych `DANACO_CODE_CLI_TOOLS_SESSION_COST_*`; agent ich nie zmienia. */
function readCostSettings(env: EnvSource): CostSettings {
  const problems: string[] = [];
  const prices: Record<string, ModelPrice> = {};
  for (const [model, raw] of Object.entries(settingObject(env, "COST_PRICES", problems) ?? {})) {
    const price = priceOf(raw);
    if (price === null) problems.push("cennik modelu " + model + " nie ma pola input");
    else prices[model] = price;
  }
  const limits = settingObject(env, "COST_LIMITS", problems) ?? {};
  const budget = settingNumber(env, "COST_BUDGET_USD", -1);
  const sessionLimit = budget >= 0 ? budget : numberOf(limits["session"], -1);
  return {
    prices,
    limits: {
      session: sessionLimit >= 0 ? sessionLimit : null,
      model: limitMap(limits["model"]),
      agent: limitMap(limits["agent"]),
      tool: limitMap(limits["tool"]),
      warnRatio: Math.min(1, settingNumber(env, "COST_WARN_RATIO", 0.8)),
    },
    charsPerToken: settingNumber(env, "COST_CHARS_PER_TOKEN", 4, 0.5),
    contextModel: (env["DANACO_CODE_CLI_TOOLS_SESSION_COST_CONTEXT_MODEL"] ?? "").trim(),
    problems,
  };
}

/** To cena modelu: wpis dokładny, najdłuższy wpis z gwiazdką na końcu, na końcu wpis domyślny `*`. */
function findPrice(prices: Record<string, ModelPrice>, model: string): ModelPrice | null {
  const exact = prices[model];
  if (exact !== undefined) return exact;
  const prefixes = Object.keys(prices)
    .filter((key) => key.length > 1 && key.endsWith("*") && model.startsWith(key.slice(0, -1)))
    .sort((left, right) => right.length - left.length);
  const best = prefixes[0];
  return (best === undefined ? prices[DEFAULT_PRICE_KEY] : prices[best]) ?? null;
}

/** To koszt wpisu: wartość podana przez księgę albo wyliczona z cennika; `null`, gdy brak obu. */
function recordCost(record: UsageRecord, price: ModelPrice | null): number | null {
  if (record.costUsd !== null) return record.costUsd;
  if (price === null) return null;
  return (record.inputTokens * price.input + record.outputTokens * price.output + record.cacheReadTokens * price.cacheRead + record.cacheWriteTokens * price.cacheWrite) / MILLION;
}

/** To oszczędność netto z pamięci podręcznej: tańszy odczyt pomniejszony o dopłatę za zapis. */
function cacheSaving(record: UsageRecord, price: ModelPrice | null): number {
  if (price === null) return 0;
  return (record.cacheReadTokens * (price.input - price.cacheRead) - record.cacheWriteTokens * Math.max(0, price.cacheWrite - price.input)) / MILLION;
}

export { USAGE_FILE, MAIN_AGENT, MILLION, normalizeUsage, loadUsage, loadMetrics, readCostSettings, findPrice, recordCost, cacheSaving };
export type { UsageRecord, UsageSource, ModelPrice, CostLimits, CostSettings, UsageLoad };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
