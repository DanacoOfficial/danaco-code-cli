// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/core/model-catalog.test.ts
// Responsibility:   Testy katalogu modeli: aliasy, okna kontekstu, limity wyjścia, walidacja, wczytywanie z pliku oraz decyzje o pamięci podręcznej.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ModelCatalog, catalogDefaults, familyLimits, loadModelCatalog } from "@danaco-code-cli/engine/core/model-catalog.ts";
import type { ModelRecord } from "@danaco-code-cli/engine/core/model-catalog.ts";
import { resolveCoreConfig } from "@danaco-code-cli/engine/core/keys.ts";

const defaults = catalogDefaults(resolveCoreConfig({}));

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
  const catalog = new ModelCatalog([opus], defaults);
  expect(catalog.size).toBe(1);
  expect(catalog.canonical("o1")).toBe("claude-opus-4-8");
  expect(catalog.canonical("claude-opus-4-8")).toBe("claude-opus-4-8");
  expect(catalog.canonical("missing")).toBeUndefined();
  expect(catalog.resolve("opus")?.family).toBe("opus");
  expect(catalog.pricingOf("o1")?.inputPerM).toBe(10);
});

test("upsert replaces the aliases of the previous record and remove drops both record and aliases", () => {
  const catalog = new ModelCatalog([opus], defaults);
  catalog.upsert({ ...opus, aliases: ["big"] });
  expect(catalog.resolve("opus")).toBeUndefined();
  expect(catalog.resolve("big")?.id).toBe("claude-opus-4-8");
  expect(catalog.remove("claude-opus-4-8")).toBe(true);
  expect(catalog.remove("claude-opus-4-8")).toBe(false);
  expect(catalog.resolve("big")).toBeUndefined();
  expect(Object.keys(catalog.pricingTable())).toEqual([]);
});

test("the context window honours the 1m opt-in, the clamp flag and a forced override", () => {
  const catalog = new ModelCatalog([opus, { ...opus, id: "clamped", aliases: [], contextWindow: { window: 200000, maximumWindow: 1000000, clampLongContextWithoutBeta: true } }], defaults);
  expect(catalog.contextWindowOf("claude-opus-4-8")).toBe(200000);
  expect(catalog.contextWindowOf("claude-opus-4-8", { optIn1m: true })).toBe(1000000);
  expect(catalog.contextWindowOf("clamped")).toBe(200000);
  expect(catalog.contextWindowOf("clamped", { forcedWindow: 150000 })).toBe(150000);
  expect(catalog.contextWindowOf("unknown-model")).toBe(1000000);
  expect(catalog.contextWindowOf("unknown-model", { disable1m: true })).toBe(200000);
});

test("max output uses the record limits, legacy defaults for third-generation provider models and clamps requests to the upper limit", () => {
  const catalog = new ModelCatalog([opus], defaults);
  expect(catalog.maxOutputOf("claude-opus-4-8")).toEqual({ default: 32000, upper: 128000 });
  expect(catalog.maxOutputOf("claude-opus-4-8", { requested: 999999 })).toEqual({ default: 128000, upper: 128000 });
  expect(catalog.maxOutputOf("claude-opus-4-8", { requestedUpper: 64000 })).toEqual({ default: 32000, upper: 64000 });
  expect(catalog.maxOutputOf("claude-opus-4-8", { requestedUpper: 100 })).toEqual({ default: 32000, upper: 128000 });
  expect(catalog.maxOutputOf("claude-3-haiku")).toEqual({ default: 4096, upper: 4096 });
  expect(catalog.maxOutputOf("claude-3-sonnet")).toEqual({ default: 8192, upper: 8192 });
  expect(catalog.maxOutputOf("something-new")).toEqual({ default: 32000, upper: 128000 });
  expect(catalog.maxOutputOf("claude-3-opus-extra")).toEqual({ default: 32000, upper: 128000 });
});

test("parse accepts a models array, rejects incomplete records and rejects duplicate ids", () => {
  expect(ModelCatalog.parse(JSON.stringify({ models: [opus] }), defaults).ok).toBe(true);
  expect(ModelCatalog.parse(JSON.stringify([opus, opus]), defaults).ok).toBe(false);
  expect(ModelCatalog.parse(JSON.stringify([{ ...opus, pricing: { inputPerM: 1 } }]), defaults).ok).toBe(false);
  expect(ModelCatalog.parse(JSON.stringify([{ ...opus, maxOutput: { default: 9, upper: 1 } }]), defaults).ok).toBe(false);
  expect(ModelCatalog.parse(JSON.stringify([{ ...opus, status: "retired" }]), defaults).ok).toBe(false);
  expect(ModelCatalog.parse("{", defaults).ok).toBe(false);
  expect(ModelCatalog.parse("42", defaults).ok).toBe(false);
});

test("load reads a catalog file, treats an empty path as an empty catalog and reports a missing file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-models-"));
  const path = join(dir, "models.json");
  await writeFile(path, JSON.stringify([opus]), "utf8");
  const loaded = await ModelCatalog.load(path, defaults);
  expect(loaded.ok && loaded.value.size).toBe(1);
  const empty = await ModelCatalog.load("", defaults);
  expect(empty.ok && empty.value.size).toBe(0);
  expect((await ModelCatalog.load(join(dir, "none.json"), defaults)).ok).toBe(false);
  await rm(dir, { recursive: true, force: true });
});

test("model families of Code CLI without a catalog record take the window and output limits of the built-in model catalog of the original", () => {
  const catalog = new ModelCatalog([], defaults);
  const limits = (model: string) => ({ window: catalog.contextWindowOf(model), output: catalog.maxOutputOf(model) });
  expect(limits("danaco-haiku-4-5")).toEqual({ window: 200000, output: { default: 32000, upper: 64000 } });
  expect(limits("claude-haiku-4-5-20251001")).toEqual({ window: 200000, output: { default: 32000, upper: 64000 } });
  expect(limits("claude-sonnet-4-5")).toEqual({ window: 200000, output: { default: 32000, upper: 64000 } });
  expect(limits("claude-sonnet-4-6")).toEqual({ window: 200000, output: { default: 32000, upper: 128000 } });
  expect(limits("claude-opus-4-1")).toEqual({ window: 200000, output: { default: 32000, upper: 32000 } });
  expect(limits("claude-opus-4-8")).toEqual({ window: 1000000, output: { default: 64000, upper: 128000 } });
  expect(limits("danaco-fable-5-2")).toEqual({ window: 1000000, output: { default: 128000, upper: 128000 } });
  expect(limits("model-without-family")).toEqual({ window: 1000000, output: { default: 32000, upper: 128000 } });
  expect(catalog.contextWindowOf("claude-opus-4-8", { disable1m: true })).toBe(200000);
  expect(catalog.contextWindowOf("model-without-family", { disable1m: true })).toBe(200000);
  expect(catalog.declaredWindow("claude-sonnet-4-6")).toEqual({ window: 200000, maximumWindow: 1000000 });
  expect(catalog.declaredWindow("model-without-family")).toBeUndefined();
  expect(familyLimits("claude-opus-4-10")).toBeUndefined();
  expect(new ModelCatalog([opus], defaults).contextWindowOf("claude-opus-4-8")).toBe(200000);
});

test("loadModelCatalog reads the catalog path of the environment and falls back to an empty catalog with the error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-models-"));
  const path = join(dir, "models.json");
  await writeFile(path, JSON.stringify([opus]), "utf8");
  const loaded = await loadModelCatalog({ DANACO_CODE_CLI_MODEL_CATALOG_PATH: path });
  expect(loaded.catalog.size).toBe(1);
  expect(loaded.error).toBeUndefined();
  const empty = await loadModelCatalog({});
  expect(empty.catalog.size).toBe(0);
  expect(empty.catalog.contextWindowOf("danaco-haiku-4-5")).toBe(200000);
  const missing = await loadModelCatalog({ DANACO_CODE_CLI_MODEL_CATALOG_PATH: join(dir, "none.json") });
  expect(missing.catalog.size).toBe(0);
  expect(missing.error?.message).toContain("cannot read");
  await rm(dir, { recursive: true, force: true });
});

test("prompt cache is disabled by the record flag, by a disabled family or by a disabled model name or alias", () => {
  const catalog = new ModelCatalog([opus, { ...opus, id: "claude-haiku-4-5", family: "haiku", aliases: ["h1"], caps: { ...opus.caps, cache1h: false } }, { ...opus, id: "nocache", family: "x", aliases: [], caps: { ...opus.caps, promptCache: false } }], defaults);
  const none = { disabledFamilies: [], disabledModels: [] };
  expect(catalog.cacheDecision("o1", none)).toEqual({ enabled: true, allow1h: true, reason: undefined });
  expect(catalog.cacheDecision("h1", none)).toEqual({ enabled: true, allow1h: false, reason: undefined });
  expect(catalog.cacheDecision("nocache", none).reason).toBe("record");
  expect(catalog.cacheDecision("o1", { disabledFamilies: ["OPUS"], disabledModels: [] }).reason).toBe("family");
  expect(catalog.cacheDecision("claude-opus-4-8", { disabledFamilies: [], disabledModels: ["o1"] }).reason).toBe("model");
  expect(catalog.cacheDecision("unknown-model", { disabledFamilies: [], disabledModels: ["unknown-model"] }).reason).toBe("model");
  expect(catalog.cacheDecision("unknown-model", none)).toEqual({ enabled: true, allow1h: false, reason: undefined });
  expect(ModelCatalog.parse(JSON.stringify([{ ...opus, caps: { ...opus.caps, promptCache: "no" } }]), defaults).ok).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
