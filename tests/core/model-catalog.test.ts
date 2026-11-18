// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ModelCatalog, OUTPUT_DEFAULT, OUTPUT_UPPER, WINDOW_STANDARD } from "../../src/core/model-catalog.ts";
import type { ModelRecord } from "../../src/core/model-catalog.ts";

const opus: ModelRecord = {
  id: "claude-opus-4-8",
  family: "opus",
  contextWindow: { window: 200000, maximumWindow: 1000000 },
  maxOutput: { default: 32000, upper: 128000 },
  caps: { thinking: true, interleavedThinking: true, context1m: true, structuredOutputs: true, effort: true, cache1h: true },
  pricing: { inputPerM: 10, outputPerM: 50, cacheWrite5mPerM: 12.5, cacheWrite1hPerM: 20, cacheReadPerM: 1, webSearchPerRequest: 0.01 },
  status: "active",
  aliases: ["opus", "o1"],
};

test("records resolve by id and by alias and expose a canonical id", () => {
  const catalog = new ModelCatalog([opus]);
  expect(catalog.size).toBe(1);
  expect(catalog.canonical("o1")).toBe("claude-opus-4-8");
  expect(catalog.canonical("claude-opus-4-8")).toBe("claude-opus-4-8");
  expect(catalog.canonical("missing")).toBeUndefined();
  expect(catalog.resolve("opus")?.family).toBe("opus");
  expect(catalog.pricingOf("o1")?.inputPerM).toBe(10);
});

test("upsert replaces the aliases of the previous record and remove drops both record and aliases", () => {
  const catalog = new ModelCatalog([opus]);
  catalog.upsert({ ...opus, aliases: ["big"] });
  expect(catalog.resolve("opus")).toBeUndefined();
  expect(catalog.resolve("big")?.id).toBe("claude-opus-4-8");
  expect(catalog.remove("claude-opus-4-8")).toBe(true);
  expect(catalog.remove("claude-opus-4-8")).toBe(false);
  expect(catalog.resolve("big")).toBeUndefined();
  expect(Object.keys(catalog.pricingTable())).toEqual([]);
});

test("the context window honours the 1m opt-in, the clamp flag and a forced override", () => {
  const catalog = new ModelCatalog([opus, { ...opus, id: "clamped", aliases: [], contextWindow: { window: 200000, maximumWindow: 1000000, clampLongContextWithoutBeta: true } }]);
  expect(catalog.contextWindowOf("claude-opus-4-8")).toBe(200000);
  expect(catalog.contextWindowOf("claude-opus-4-8", { optIn1m: true })).toBe(1000000);
  expect(catalog.contextWindowOf("clamped")).toBe(200000);
  expect(catalog.contextWindowOf("clamped", { forcedWindow: 150000 })).toBe(150000);
  expect(catalog.contextWindowOf("unknown-model")).toBe(WINDOW_STANDARD);
});

test("max output uses the record limits, legacy defaults for claude-3 models and clamps requests to the upper limit", () => {
  const catalog = new ModelCatalog([opus]);
  expect(catalog.maxOutputOf("claude-opus-4-8")).toEqual({ default: 32000, upper: 128000 });
  expect(catalog.maxOutputOf("claude-opus-4-8", { requested: 999999 })).toEqual({ default: 128000, upper: 128000 });
  expect(catalog.maxOutputOf("claude-opus-4-8", { requestedUpper: 64000 })).toEqual({ default: 32000, upper: 64000 });
  expect(catalog.maxOutputOf("claude-opus-4-8", { requestedUpper: 100 })).toEqual({ default: 32000, upper: 128000 });
  expect(catalog.maxOutputOf("claude-3-haiku")).toEqual({ default: 4096, upper: 4096 });
  expect(catalog.maxOutputOf("claude-3-sonnet")).toEqual({ default: 8192, upper: 8192 });
  expect(catalog.maxOutputOf("something-new")).toEqual({ default: OUTPUT_DEFAULT, upper: OUTPUT_UPPER });
});

test("parse accepts a models array, rejects incomplete records and rejects duplicate ids", () => {
  expect(ModelCatalog.parse(JSON.stringify({ models: [opus] })).ok).toBe(true);
  expect(ModelCatalog.parse(JSON.stringify([opus, opus])).ok).toBe(false);
  expect(ModelCatalog.parse(JSON.stringify([{ ...opus, pricing: { inputPerM: 1 } }])).ok).toBe(false);
  expect(ModelCatalog.parse(JSON.stringify([{ ...opus, maxOutput: { default: 9, upper: 1 } }])).ok).toBe(false);
  expect(ModelCatalog.parse(JSON.stringify([{ ...opus, status: "retired" }])).ok).toBe(false);
  expect(ModelCatalog.parse("{").ok).toBe(false);
  expect(ModelCatalog.parse("42").ok).toBe(false);
});

test("load reads a catalog file, treats an empty path as an empty catalog and reports a missing file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-models-"));
  const path = join(dir, "models.json");
  await writeFile(path, JSON.stringify([opus]), "utf8");
  const loaded = await ModelCatalog.load(path);
  expect(loaded.ok && loaded.value.size).toBe(1);
  const empty = await ModelCatalog.load("");
  expect(empty.ok && empty.value.size).toBe(0);
  expect((await ModelCatalog.load(join(dir, "none.json"))).ok).toBe(false);
  await rm(dir, { recursive: true, force: true });
});

test("prompt cache is disabled by the record flag, by a disabled family or by a disabled model name or alias", () => {
  const catalog = new ModelCatalog([opus, { ...opus, id: "claude-haiku-4-5", family: "haiku", aliases: ["h1"], caps: { ...opus.caps, cache1h: false } }, { ...opus, id: "nocache", family: "x", aliases: [], caps: { ...opus.caps, promptCache: false } }]);
  const none = { disabledFamilies: [], disabledModels: [] };
  expect(catalog.cacheDecision("o1", none)).toEqual({ enabled: true, allow1h: true, reason: undefined });
  expect(catalog.cacheDecision("h1", none)).toEqual({ enabled: true, allow1h: false, reason: undefined });
  expect(catalog.cacheDecision("nocache", none).reason).toBe("record");
  expect(catalog.cacheDecision("o1", { disabledFamilies: ["OPUS"], disabledModels: [] }).reason).toBe("family");
  expect(catalog.cacheDecision("claude-opus-4-8", { disabledFamilies: [], disabledModels: ["o1"] }).reason).toBe("model");
  expect(catalog.cacheDecision("unknown-model", { disabledFamilies: [], disabledModels: ["unknown-model"] }).reason).toBe("model");
  expect(catalog.cacheDecision("unknown-model", none)).toEqual({ enabled: true, allow1h: false, reason: undefined });
  expect(ModelCatalog.parse(JSON.stringify([{ ...opus, caps: { ...opus.caps, promptCache: "no" } }])).ok).toBe(false);
});
