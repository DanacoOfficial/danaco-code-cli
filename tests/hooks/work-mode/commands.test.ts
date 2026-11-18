// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { CommandCatalog, buildActions, buildCommands } from "../../../src/hooks/danaco/work-mode/commands.ts";
import { parsePythonJson } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";

type Pairs = [string, unknown][];
interface Expected {
  module: Record<string, unknown>;
  texts: { t: string | null; kanon: string; token: boolean; pairs: [string, string][]; rest: string; legacy: [string, string][]; renamed: string; modern: string; sub: string; label: string; cls: string }[];
  scope: [string, string, [string, string][], string][];
  catalogs: Record<string, { dir: PyDict; res: Record<string, unknown> }>;
}

const load = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const expected = load("commands-original.json.gz") as unknown as Expected;
const catalog = new CommandCatalog(load("command-catalog.json.gz") as PyDict);

const pairsOf = <V>(map: ReadonlyMap<string, V>): Pairs => [...map].map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]);
const nested = (map: ReadonlyMap<string, ReadonlyMap<string, string>>): Pairs => [...map].map(([key, value]) => [key, Object.fromEntries(value)]);
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

test("action tables and name maps built from the real catalog match the original in content and order", () => {
  const module = expected.module;
  expect(plain(pairsOf(catalog.actions))).toEqual(module["ACTIONS"]);
  expect(plain(pairsOf(catalog.agentCommands))).toEqual(module["AGENT_COMMANDS"]);
  expect(plain(pairsOf(catalog.commands))).toEqual(module["COMMANDS"]);
  expect(plain(pairsOf(catalog.labels))).toEqual(module["LABELS"]);
  expect(plain(pairsOf(catalog.nameToId))).toEqual(module["NAME_TO_ID"]);
  expect(plain(pairsOf(catalog.legacyToId))).toEqual(module["LEGACY_TO_ID"]);
  expect(catalog.undefinedActions).toEqual(module["UNDEFINED_ACTIONS"] as string[]);
  expect(plain(nested(catalog.variants))).toEqual(module["VARIANTS"]);
  expect(plain(nested(catalog.argRoutes))).toEqual(module["ARG_ROUTES"]);
  expect(plain(pairsOf(catalog.agentLabels))).toEqual(module["AGENT_LABELS"]);
  expect(plain(pairsOf(catalog.classes))).toEqual(module["CLASS"]);
  expect([...catalog.onList]).toEqual(module["ON_LIST"] as string[]);
  expect([...catalog.outsideHook].sort()).toEqual(module["OUTSIDE_HOOK"] as string[]);
});

test("recognition, legacy names, notices and rewriting match the original for generated messages", () => {
  const bad: string[] = [];
  for (const item of expected.texts) {
    const text = item.t as string;
    const { pairs, rest } = catalog.recognize(text);
    const actual = {
      kanon: catalog.canonical(text), token: catalog.containsToken(text), pairs, rest, legacy: catalog.legacyUsed(text), renamed: catalog.renamedNotice(text),
      modern: catalog.modernize(text), sub: catalog.forSubagents(text || ""), label: catalog.label(text || ""), cls: catalog.classMessages(pairs, rest),
    };
    const want = { kanon: item.kanon, token: item.token, pairs: item.pairs, rest: item.rest, legacy: item.legacy, renamed: item.renamed, modern: item.modern, sub: item.sub, label: item.label, cls: item.cls };
    if (JSON.stringify(actual) !== JSON.stringify(want)) bad.push(`${JSON.stringify(text)}\n  ${JSON.stringify(actual)}\n  ${JSON.stringify(want)}`);
  }
  expect(bad.slice(0, 3)).toEqual([]);
});

test("scope expansion and command classes match the original", () => {
  for (const [id, argument, pairs, group] of expected.scope) {
    expect({ id, argument, pairs: catalog.expandScope(id, argument), group: catalog.commandGroup(id, argument) }).toEqual({ id, argument, pairs, group });
  }
});

test("catalogs with missing, merged and malformed entries build the same maps as the original", () => {
  const { actions } = buildActions();
  for (const [name, { dir, res }] of Object.entries(expected.catalogs)) {
    const built = buildCommands(dir, actions);
    const actual = {
      commands: plain(pairsOf(built.commands)), labels: plain(pairsOf(built.labels)), nameToId: plain(pairsOf(built.nameToId)),
      legacy: plain(pairsOf(built.legacyToId)), skipped: built.undefinedActions,
    };
    expect({ name, ...actual }).toEqual({ name, ...(res as Record<string, unknown>) } as never);
  }
});
