// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł katalogu modeli. Odpowiada za rekordy modeli: cennik, zdolności, okno kontekstu z opcją
// 1M, limity tokenów wyjścia (domyślny i górny), aliasy i nazwę kanoniczną, oraz za ładowanie
// katalogu z pliku JSON i jego walidację. Bez pól specyficznych dla chmur.

import { readFile } from "node:fs/promises";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { ModelPricing } from "./pricing.ts";

// --- Rekord modelu: zdolności, okno, limity wyjścia, cennik, status ---
interface ModelCaps {
  readonly thinking: boolean;
  readonly interleavedThinking: boolean;
  readonly context1m: boolean;
  readonly structuredOutputs: boolean;
  readonly effort: boolean;
  readonly cache1h: boolean;
}

interface ModelWindow {
  readonly window: number;
  readonly maximumWindow?: number;
  readonly clampLongContextWithoutBeta?: boolean;
}

interface MaxOutput {
  readonly default: number;
  readonly upper: number;
}

type ModelStatus = "active" | "deprecated" | "preview";

interface ModelRecord {
  readonly id: string;
  readonly family: string;
  readonly contextWindow: ModelWindow;
  readonly maxOutput: MaxOutput;
  readonly caps: ModelCaps;
  readonly pricing: ModelPricing;
  readonly status: ModelStatus;
  readonly aliases?: readonly string[];
}

// --- Stałe okna i wyjścia przeniesione z pierwowzoru ---
const WINDOW_STANDARD = 200000;
const WINDOW_LONG = 1000000;
const OUTPUT_DEFAULT = 32000;
const OUTPUT_UPPER = 128000;
const OUTPUT_LEGACY_SMALL = 4096;
const OUTPUT_LEGACY_MEDIUM = 8192;
const OUTPUT_FLOOR = 4096;

// --- Walidacja rekordu wczytanego z JSON ---
const PRICING_FIELDS: readonly (keyof ModelPricing)[] = ["inputPerM", "outputPerM", "cacheWrite5mPerM", "cacheReadPerM", "webSearchPerRequest"];
const CAP_FIELDS: readonly (keyof ModelCaps)[] = ["thinking", "interleavedThinking", "context1m", "structuredOutputs", "effort", "cache1h"];
const STATUSES: readonly ModelStatus[] = ["active", "deprecated", "preview"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function validatePricing(id: string, value: unknown): Result<ModelPricing, Error> {
  if (!isRecord(value)) return err(new Error(`${id}: pricing required`));
  for (const field of PRICING_FIELDS) if (!isNonNegativeNumber(value[field])) return err(new Error(`${id}: pricing.${field} must be a non-negative number`));
  if (value.cacheWrite1hPerM !== undefined && !isNonNegativeNumber(value.cacheWrite1hPerM)) return err(new Error(`${id}: pricing.cacheWrite1hPerM must be a non-negative number`));
  if (value.longPrompt !== undefined) {
    if (!isRecord(value.longPrompt) || !isNonNegativeNumber(value.longPrompt.abovePromptTokens)) return err(new Error(`${id}: pricing.longPrompt.abovePromptTokens required`));
    for (const field of PRICING_FIELDS) if (!isNonNegativeNumber(value.longPrompt[field])) return err(new Error(`${id}: pricing.longPrompt.${field} must be a non-negative number`));
  }
  return ok(value as unknown as ModelPricing);
}

function validateRecord(value: unknown, index: number): Result<ModelRecord, Error> {
  if (!isRecord(value)) return err(new Error(`models[${index}]: expected object`));
  if (typeof value.id !== "string" || value.id === "") return err(new Error(`models[${index}]: id required`));
  const id = value.id;
  if (typeof value.family !== "string") return err(new Error(`${id}: family required`));
  if (!isRecord(value.contextWindow) || !isNonNegativeNumber(value.contextWindow.window)) return err(new Error(`${id}: contextWindow.window required`));
  if (value.contextWindow.maximumWindow !== undefined && !isNonNegativeNumber(value.contextWindow.maximumWindow)) return err(new Error(`${id}: contextWindow.maximumWindow must be a number`));
  if (!isRecord(value.maxOutput) || !isNonNegativeNumber(value.maxOutput.default) || !isNonNegativeNumber(value.maxOutput.upper)) return err(new Error(`${id}: maxOutput.default and maxOutput.upper required`));
  if (value.maxOutput.default > value.maxOutput.upper) return err(new Error(`${id}: maxOutput.default exceeds maxOutput.upper`));
  if (!isRecord(value.caps)) return err(new Error(`${id}: caps required`));
  for (const field of CAP_FIELDS) if (typeof value.caps[field] !== "boolean") return err(new Error(`${id}: caps.${field} required`));
  const pricing = validatePricing(id, value.pricing);
  if (!pricing.ok) return pricing;
  if (!STATUSES.includes(value.status as ModelStatus)) return err(new Error(`${id}: status must be one of ${STATUSES.join(", ")}`));
  if (value.aliases !== undefined && (!Array.isArray(value.aliases) || !value.aliases.every((alias) => typeof alias === "string"))) return err(new Error(`${id}: aliases must be an array of strings`));
  return ok(value as unknown as ModelRecord);
}

// --- Katalog: rejestr rekordów, aliasy, nazwa kanoniczna, okno i limity wyjścia ---
interface WindowOptions {
  readonly optIn1m?: boolean;
  readonly forcedWindow?: number;
}

interface OutputOptions {
  readonly requested?: number;
  readonly requestedUpper?: number;
}

class ModelCatalog {
  readonly #records = new Map<string, ModelRecord>();
  readonly #aliases = new Map<string, string>();

  constructor(records: readonly ModelRecord[] = []) {
    for (const record of records) this.upsert(record);
  }

  get size(): number {
    return this.#records.size;
  }

  upsert(record: ModelRecord): void {
    const previous = this.#records.get(record.id);
    if (previous?.aliases) for (const alias of previous.aliases) this.#aliases.delete(alias);
    this.#records.set(record.id, record);
    if (record.aliases) for (const alias of record.aliases) this.#aliases.set(alias, record.id);
  }

  remove(id: string): boolean {
    const record = this.#records.get(id);
    if (!record) return false;
    if (record.aliases) for (const alias of record.aliases) this.#aliases.delete(alias);
    return this.#records.delete(id);
  }

  get(id: string): ModelRecord | undefined {
    return this.#records.get(id);
  }

  canonical(idOrAlias: string): string | undefined {
    if (this.#records.has(idOrAlias)) return idOrAlias;
    return this.#aliases.get(idOrAlias);
  }

  resolve(idOrAlias: string): ModelRecord | undefined {
    const id = this.canonical(idOrAlias);
    return id === undefined ? undefined : this.#records.get(id);
  }

  pricingOf(idOrAlias: string): ModelPricing | undefined {
    return this.resolve(idOrAlias)?.pricing;
  }

  list(status?: ModelStatus): readonly ModelRecord[] {
    const all = [...this.#records.values()];
    return status ? all.filter((record) => record.status === status) : all;
  }

  pricingTable(): Record<string, ModelPricing> {
    const table: Record<string, ModelPricing> = {};
    for (const record of this.#records.values()) table[record.id] = record.pricing;
    return table;
  }

  contextWindowOf(idOrAlias: string, options: WindowOptions = {}): number {
    if (options.forcedWindow !== undefined && options.forcedWindow > 0) return options.forcedWindow;
    const record = this.resolve(idOrAlias);
    if (!record) return WINDOW_STANDARD;
    const { window, maximumWindow, clampLongContextWithoutBeta } = record.contextWindow;
    if (maximumWindow === undefined) return window;
    if (options.optIn1m && record.caps.context1m) return maximumWindow;
    return clampLongContextWithoutBeta ? window : Math.min(window, maximumWindow);
  }

  maxOutputOf(idOrAlias: string, options: OutputOptions = {}): MaxOutput {
    const record = this.resolve(idOrAlias);
    let fallback: MaxOutput = { default: OUTPUT_DEFAULT, upper: OUTPUT_UPPER };
    if (!record && idOrAlias.includes("claude-3-")) {
      fallback = idOrAlias.includes("sonnet") ? { default: OUTPUT_LEGACY_MEDIUM, upper: OUTPUT_LEGACY_MEDIUM } : { default: OUTPUT_LEGACY_SMALL, upper: OUTPUT_LEGACY_SMALL };
    }
    let { default: value, upper } = record ? record.maxOutput : fallback;
    if (options.requestedUpper !== undefined && options.requestedUpper >= OUTPUT_FLOOR) {
      upper = options.requestedUpper;
      value = Math.min(value, upper);
    }
    if (options.requested !== undefined && options.requested > 0) value = Math.min(options.requested, upper);
    return { default: value, upper };
  }

  static parse(text: string): Result<ModelCatalog, Error> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (failure) {
      return err(new Error("Model catalog: invalid JSON", { cause: failure }));
    }
    const list = isRecord(parsed) && Array.isArray(parsed.models) ? parsed.models : parsed;
    if (!Array.isArray(list)) return err(new Error("Model catalog: expected an array or an object with a models array"));
    const records: ModelRecord[] = [];
    const seen = new Set<string>();
    for (const [index, value] of list.entries()) {
      const result = validateRecord(value, index);
      if (!result.ok) return result;
      if (seen.has(result.value.id)) return err(new Error(`Model catalog: duplicate model id ${result.value.id}`));
      seen.add(result.value.id);
      records.push(result.value);
    }
    return ok(new ModelCatalog(records));
  }

  static async load(path: string): Promise<Result<ModelCatalog, Error>> {
    if (path === "") return ok(new ModelCatalog());
    try {
      return ModelCatalog.parse(await readFile(path, "utf8"));
    } catch (failure) {
      return err(new Error(`Model catalog: cannot read ${path}`, { cause: failure }));
    }
  }
}

export { ModelCatalog, validateRecord, validatePricing, WINDOW_STANDARD, WINDOW_LONG, OUTPUT_DEFAULT, OUTPUT_UPPER, OUTPUT_FLOOR };
export type { ModelCaps, ModelWindow, MaxOutput, ModelStatus, ModelRecord, WindowOptions, OutputOptions };
