// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ModelCatalog } from "../../src/core/model-catalog.ts";
import type { ModelRecord } from "../../src/core/model-catalog.ts";

const opus: ModelRecord = {
  id: "claude-opus-4-8",
  family: "opus",
  contextWindow: 1000000,
  maxOutput: 128000,
  caps: { thinking: true, interleavedThinking: true, context1m: true, structuredOutputs: true, effort: true, cache1h: true },
  pricing: { inputPerM: 15, outputPerM: 75, cacheReadPerM: 1.5, cacheWrite5mPerM: 18.75, cacheWrite1hPerM: 30 },
  status: "active",
  aliases: ["opus"],
};

test("records resolve by id and by alias", () => {
  const catalog = new ModelCatalog([opus]);
  expect(catalog.size).toBe(1);
  expect(catalog.get("claude-opus-4-8")?.family).toBe("opus");
  expect(catalog.resolve("opus")?.id).toBe("claude-opus-4-8");
  expect(catalog.pricingOf("opus")?.inputPerM).toBe(15);
  expect(catalog.resolve("missing")).toBeUndefined();
});

test("upsert replaces aliases of the previous record", () => {
  const catalog = new ModelCatalog([opus]);
  catalog.upsert({ ...opus, aliases: ["o1"] });
  expect(catalog.resolve("opus")).toBeUndefined();
  expect(catalog.resolve("o1")?.id).toBe("claude-opus-4-8");
  expect(Object.keys(catalog.pricingTable())).toEqual(["claude-opus-4-8"]);
});

test("parse accepts a models array and rejects incomplete records", () => {
  const parsed = ModelCatalog.parse(JSON.stringify({ models: [opus] }));
  expect(parsed.ok).toBe(true);
  const broken = ModelCatalog.parse(JSON.stringify([{ id: "x", family: "y" }]));
  expect(broken.ok).toBe(false);
  expect(ModelCatalog.parse("{").ok).toBe(false);
  expect(ModelCatalog.parse("42").ok).toBe(false);
});

test("load reads a catalog file and treats an empty path as an empty catalog", async () => {
  const dir = await mkdtemp(join(tmpdir(), "danaco-models-"));
  const path = join(dir, "models.json");
  await writeFile(path, JSON.stringify([opus]), "utf8");
  const loaded = await ModelCatalog.load(path);
  expect(loaded.ok && loaded.value.size).toBe(1);
  const empty = await ModelCatalog.load("");
  expect(empty.ok && empty.value.size).toBe(0);
  const missing = await ModelCatalog.load(join(dir, "none.json"));
  expect(missing.ok).toBe(false);
  await rm(dir, { recursive: true, force: true });
});
