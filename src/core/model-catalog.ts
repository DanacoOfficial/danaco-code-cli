// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { readFile } from "node:fs/promises";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";

interface ModelPricing {
  readonly inputPerM: number;
  readonly outputPerM: number;
  readonly cacheReadPerM: number;
  readonly cacheWrite5mPerM: number;
  readonly cacheWrite1hPerM: number;
}

interface ModelCaps {
  readonly thinking: boolean;
  readonly interleavedThinking: boolean;
  readonly context1m: boolean;
  readonly structuredOutputs: boolean;
  readonly effort: boolean;
  readonly cache1h: boolean;
}

type ModelStatus = "active" | "deprecated" | "preview";

interface ModelRecord {
  readonly id: string;
  readonly family: string;
  readonly contextWindow: number;
  readonly maxOutput: number;
  readonly caps: ModelCaps;
  readonly pricing: ModelPricing;
  readonly status: ModelStatus;
  readonly aliases?: readonly string[];
}

const PRICING_FIELDS: readonly (keyof ModelPricing)[] = [
  "inputPerM",
  "outputPerM",
  "cacheReadPerM",
  "cacheWrite5mPerM",
  "cacheWrite1hPerM",
];

const CAP_FIELDS: readonly (keyof ModelCaps)[] = [
  "thinking",
  "interleavedThinking",
  "context1m",
  "structuredOutputs",
  "effort",
  "cache1h",
];

const STATUSES: readonly ModelStatus[] = ["active", "deprecated", "preview"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateRecord(value: unknown, index: number): Result<ModelRecord, Error> {
  if (!isRecord(value)) return err(new Error(`models[${index}]: expected object`));
  if (typeof value.id !== "string" || value.id === "") return err(new Error(`models[${index}]: id required`));
  if (typeof value.family !== "string") return err(new Error(`${value.id}: family required`));
  if (typeof value.contextWindow !== "number" || typeof value.maxOutput !== "number")
    return err(new Error(`${value.id}: contextWindow and maxOutput required`));
  if (!isRecord(value.pricing)) return err(new Error(`${value.id}: pricing required`));
  for (const field of PRICING_FIELDS)
    if (typeof value.pricing[field] !== "number") return err(new Error(`${value.id}: pricing.${field} required`));
  if (!isRecord(value.caps)) return err(new Error(`${value.id}: caps required`));
  for (const field of CAP_FIELDS)
    if (typeof value.caps[field] !== "boolean") return err(new Error(`${value.id}: caps.${field} required`));
  if (!STATUSES.includes(value.status as ModelStatus)) return err(new Error(`${value.id}: status invalid`));
  if (value.aliases !== undefined && !Array.isArray(value.aliases)) return err(new Error(`${value.id}: aliases must be array`));
  return ok(value as unknown as ModelRecord);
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

  get(id: string): ModelRecord | undefined {
    return this.#records.get(id);
  }

  resolve(idOrAlias: string): ModelRecord | undefined {
    return this.#records.get(idOrAlias) ?? this.#records.get(this.#aliases.get(idOrAlias) ?? "");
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

  static parse(text: string): Result<ModelCatalog, Error> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (failure) {
      return err(new Error("Model catalog: invalid JSON", { cause: failure }));
    }
    const list = isRecord(parsed) && Array.isArray(parsed.models) ? parsed.models : parsed;
    if (!Array.isArray(list)) return err(new Error("Model catalog: expected array or { models: [] }"));
    const records: ModelRecord[] = [];
    for (const [index, value] of list.entries()) {
      const result = validateRecord(value, index);
      if (!result.ok) return result;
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

export { ModelCatalog, validateRecord };
export type { ModelPricing, ModelCaps, ModelStatus, ModelRecord };
