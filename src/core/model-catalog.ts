// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Katalog modeli: walidacja i wczytywanie rekordów, rozwiązywanie aliasów, okna kontekstu, limity
// wyjścia oraz decyzje o pamięci podręcznej promptu.

import { readFile } from "node:fs/promises";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { EnvSource } from "../config/index.ts";
import type { ModelPricing } from "./pricing.ts";
import { resolveCoreConfig } from "./keys.ts";
import type { CoreConfig } from "./keys.ts";

interface ModelCaps {
  readonly thinking: boolean;
  readonly interleavedThinking: boolean;
  readonly context1m: boolean;
  readonly structuredOutputs: boolean;
  readonly effort: boolean;
  readonly cache1h: boolean;
  readonly promptCache?: boolean;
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

/**
 * Dawne modele mają jeden limit wyjścia; są dopasowywane po dokładnej nazwie kanonicznej, zgodnie
 * z pierwowzorem.
 */
interface LegacyOutputGroup {
  readonly models: readonly string[];
  readonly tokens: number;
}

interface CatalogDefaults {
  readonly unknownWindow: number;
  readonly standardWindow: number;
  readonly outputDefault: number;
  readonly outputUpper: number;
  readonly outputFloor: number;
  readonly legacyOutputs: readonly LegacyOutputGroup[];
}

/**
 * Okno, natywne okno 1M i limit wyjścia rodziny modeli używanej przez Code CLI, gdy katalog nie ma
 * jej rekordu.
 */
interface FamilyLimits {
  readonly family: string;
  readonly window: ModelWindow;
  readonly native1m?: boolean;
  readonly output: MaxOutput;
}

// Wartości wbudowanego katalogu modeli pierwowzoru: `context` (window, maximum_window,
// clamp_long_context_without_beta, native_1m) i `max_output_tokens`.
const FAMILY_LIMITS: readonly FamilyLimits[] = [
  { family: "claude-haiku-4-5", window: { window: 200000 }, output: { default: 32000, upper: 64000 } },
  { family: "claude-sonnet-4-5", window: { window: 200000, maximumWindow: 1000000, clampLongContextWithoutBeta: true }, output: { default: 32000, upper: 64000 } },
  { family: "claude-sonnet-4-6", window: { window: 200000, maximumWindow: 1000000 }, output: { default: 32000, upper: 128000 } },
  { family: "claude-opus-4-1", window: { window: 200000 }, output: { default: 32000, upper: 32000 } },
  { family: "claude-opus-4-8", window: { window: 1000000 }, native1m: true, output: { default: 64000, upper: 128000 } },
  { family: "claude-fable-5-2", window: { window: 1000000 }, native1m: true, output: { default: 128000, upper: 128000 } },
];

const DANACO_PREFIX = "danaco-";

/** Nazwa z przedrostkiem `danaco-` odpowiada rodzinie `claude-`; przyrostek daty nie zmienia rodziny. */
function familyLimits(idOrAlias: string): FamilyLimits | undefined {
  const lower = idOrAlias.toLowerCase();
  const name = lower.startsWith(DANACO_PREFIX) ? "claude-" + lower.slice(DANACO_PREFIX.length) : lower;
  return FAMILY_LIMITS.find((entry) => name === entry.family || name.startsWith(entry.family + "-"));
}

function catalogDefaults(config: CoreConfig): CatalogDefaults {
  return {
    unknownWindow: config.modelUnknownWindowTokens,
    standardWindow: config.modelStandardWindowTokens,
    outputDefault: config.modelOutputDefaultTokens,
    outputUpper: config.modelOutputUpperTokens,
    outputFloor: config.modelOutputFloorTokens,
    legacyOutputs: [
      { models: config.modelLegacySmallOutputModels, tokens: config.modelLegacySmallOutputTokens },
      { models: config.modelLegacyMediumOutputModels, tokens: config.modelLegacyMediumOutputTokens },
    ],
  };
}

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
  if (value.caps.promptCache !== undefined && typeof value.caps.promptCache !== "boolean") return err(new Error(`${id}: caps.promptCache must be a boolean`));
  const pricing = validatePricing(id, value.pricing);
  if (!pricing.ok) return pricing;
  if (!STATUSES.includes(value.status as ModelStatus)) return err(new Error(`${id}: status must be one of ${STATUSES.join(", ")}`));
  if (value.aliases !== undefined && (!Array.isArray(value.aliases) || !value.aliases.every((alias) => typeof alias === "string"))) return err(new Error(`${id}: aliases must be an array of strings`));
  return ok(value as unknown as ModelRecord);
}

/** Polityka pamięci podręcznej: nazwy są porównywane bez względu na wielkość liter, a model spoza list jest dozwolony. */
interface CachePolicy {
  readonly disabledFamilies: readonly string[];
  readonly disabledModels: readonly string[];
}

interface CacheDecision {
  readonly enabled: boolean;
  readonly allow1h: boolean;
  readonly reason: "record" | "family" | "model" | undefined;
}

interface WindowOptions {
  readonly optIn1m?: boolean;
  readonly forcedWindow?: number;
  readonly disable1m?: boolean;
}

interface OutputOptions {
  readonly requested?: number;
  readonly requestedUpper?: number;
}

class ModelCatalog {
  readonly #records = new Map<string, ModelRecord>();
  readonly #aliases = new Map<string, string>();
  readonly #defaults: CatalogDefaults;

  constructor(records: readonly ModelRecord[], defaults: CatalogDefaults) {
    this.#defaults = defaults;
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

  cacheDecision(idOrAlias: string, policy: CachePolicy): CacheDecision {
    const record = this.resolve(idOrAlias);
    const lower = (value: string) => value.toLowerCase();
    const names = new Set([lower(idOrAlias), ...(record ? [lower(record.id), ...(record.aliases ?? []).map(lower)] : [])]);
    if (record && record.caps.promptCache === false) return { enabled: false, allow1h: false, reason: "record" };
    if (record && policy.disabledFamilies.map(lower).includes(lower(record.family))) return { enabled: false, allow1h: false, reason: "family" };
    if (policy.disabledModels.map(lower).some((name) => names.has(name))) return { enabled: false, allow1h: false, reason: "model" };
    return { enabled: true, allow1h: record ? record.caps.cache1h : false, reason: undefined };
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

  /**
   * Wymuszone okno ma pierwszeństwo. Model spoza katalogu dostaje okno długie, a przy wyłączonym
   * 1M standardowe. Okno maksymalne wymaga zgody i wsparcia 1M przez model.
   */
  contextWindowOf(idOrAlias: string, options: WindowOptions = {}): number {
    if (options.forcedWindow !== undefined && options.forcedWindow > 0) return options.forcedWindow;
    const record = this.resolve(idOrAlias);
    if (!record) return this.#windowWithoutRecord(idOrAlias, options.disable1m === true);
    const { window, maximumWindow, clampLongContextWithoutBeta } = record.contextWindow;
    if (maximumWindow === undefined) return window;
    if (options.optIn1m && record.caps.context1m) return maximumWindow;
    return clampLongContextWithoutBeta ? window : Math.min(window, maximumWindow);
  }

  /** Okno zadeklarowane w rekordzie albo w tabeli rodzin; model spoza obu nie ma deklaracji. */
  declaredWindow(idOrAlias: string): ModelWindow | undefined {
    return this.resolve(idOrAlias)?.contextWindow ?? familyLimits(idOrAlias)?.window;
  }

  /**
   * Limit pochodzi z rekordu; dla modelu spoza katalogu z grupy dawnych modeli albo z wartości
   * domyślnych. Żądana wartość jest ograniczana od góry limitem.
   */
  maxOutputOf(idOrAlias: string, options: OutputOptions = {}): MaxOutput {
    const record = this.resolve(idOrAlias);
    const name = this.canonical(idOrAlias) ?? idOrAlias;
    const legacy = this.#defaults.legacyOutputs.find((group) => group.models.includes(name));
    const family = familyLimits(name)?.output;
    const fallback: MaxOutput = family ?? (legacy ? { default: legacy.tokens, upper: legacy.tokens } : { default: this.#defaults.outputDefault, upper: this.#defaults.outputUpper });
    let { default: value, upper } = record ? record.maxOutput : fallback;
    if (options.requestedUpper !== undefined && options.requestedUpper >= this.#defaults.outputFloor) {
      upper = options.requestedUpper;
      value = Math.min(value, upper);
    }
    if (options.requested !== undefined && options.requested > 0) value = Math.min(options.requested, upper);
    return { default: value, upper };
  }

  /** Model bez rekordu: okno rodziny albo okno nieznanego modelu; wyłączony 1M ogranicza je do standardowego. */
  #windowWithoutRecord(idOrAlias: string, disable1m: boolean): number {
    const window = familyLimits(idOrAlias)?.window.window ?? this.#defaults.unknownWindow;
    return disable1m ? Math.min(window, this.#defaults.standardWindow) : window;
  }

  /** Przyjmuje tablicę albo obiekt z polem `models`; powtórzone identyfikatory są odrzucane. */
  static parse(text: string, defaults: CatalogDefaults): Result<ModelCatalog, Error> {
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
    return ok(new ModelCatalog(records, defaults));
  }

  static async load(path: string, defaults: CatalogDefaults): Promise<Result<ModelCatalog, Error>> {
    if (path === "") return ok(new ModelCatalog([], defaults));
    try {
      return ModelCatalog.parse(await readFile(path, "utf8"), defaults);
    } catch (failure) {
      return err(new Error(`Model catalog: cannot read ${path}`, { cause: failure }));
    }
  }
}

/**
 * Jedyne miejsce wczytania katalogu modeli sesji: plik `DANACO_MODEL_CATALOG_PATH` albo katalog
 * pusty z tabelą rodzin. Plik nieczytelny lub błędny daje katalog pusty i opis błędu.
 */
async function loadModelCatalog(env: EnvSource): Promise<{ catalog: ModelCatalog; error: Error | undefined }> {
  const config = resolveCoreConfig(env);
  const defaults = catalogDefaults(config);
  const loaded = await ModelCatalog.load(config.modelCatalogPath, defaults);
  if (loaded.ok) return { catalog: loaded.value, error: undefined };
  return { catalog: new ModelCatalog([], defaults), error: loaded.error };
}

export { FAMILY_LIMITS, ModelCatalog, catalogDefaults, familyLimits, loadModelCatalog, validateRecord, validatePricing };
export type { FamilyLimits, LegacyOutputGroup, CatalogDefaults, ModelCaps, ModelWindow, MaxOutput, ModelStatus, ModelRecord, WindowOptions, OutputOptions, CachePolicy, CacheDecision };
