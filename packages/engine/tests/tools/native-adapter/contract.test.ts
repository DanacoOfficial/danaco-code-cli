// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-adapter/contract.test.ts
// Responsibility:   Testy adaptera kontraktu, złożenia połączeń oraz ładowania pluginów natywnych mechanizmem pluginów Code CLI.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadPlugins } from "@danaco-code-cli/engine/plugins/loader.ts";
import { loadSkills } from "@danaco-code-cli/engine/skills/index.ts";
import { BINDINGS, composeBindings } from "@danaco-code-cli/engine/tools/bindings/index.ts";
import type { BindingContext, NativeBinding } from "@danaco-code-cli/engine/tools/bindings/index.ts";
import { adaptNativeTool, deliveredText, receiptResult, toDelivered } from "@danaco-code-cli/engine/tools/native-adapter/contract.ts";
import { NATIVE_PLUGINS_DIRECTORY } from "@danaco-code-cli/engine/tools/native-adapter/tools.ts";
import type { DeliveryEvent, Receipt, ToolDefinition as NativeDefinition } from "@danaco-code-cli/engine/tools/native/core/index.ts";
import type { ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";
import { markdown, viewModel } from "@danaco-code-cli/engine/view/index.ts";

const CONTEXT: BindingContext = { env: {}, cwd: "/tmp", session: { dir: "/tmp", id: "s" }, permission: async () => ({ behavior: "allow" }), emit: () => undefined };

const ACCEPTED: Receipt = { accepted: true, id: "work-7", tool: "Stat", command: null, state: "running", text: "work-7" };

function resultEvent(extra: Record<string, unknown> = {}): DeliveryEvent {
  return { type: "result", id: "work-7", tool: "Stat", command: null, at: 0, text: "body", state: "done", isError: false, chars: 4, omitted: 0, resultPath: "/s/native/results/work-7.txt", durationMs: 4, ...extra };
}

test("an adapted tool keeps name, side effects and annotations and returns the receipt as its result", async () => {
  const native = { name: "Stat", title: "Stat", description: "long description", inputSchema: { type: "object", properties: {} }, sideEffects: "read", annotations: { readOnlyHint: true }, run: async () => ({ text: "" }) } as NativeDefinition;
  const calls: unknown[] = [];
  const adapted = adaptNativeTool(native, "short", (tool, input) => (calls.push([tool, input]), ACCEPTED));
  expect(adapted).toMatchObject({ name: "Stat", title: "Stat", description: "short", sideEffects: "read", annotations: { readOnlyHint: true } });
  expect(adapted.inputSchema).toEqual({ type: "object", properties: {}, additionalProperties: true });
  const result = await adapted.run({ paths: ["/a"] }, {} as ToolContext);
  expect(calls).toEqual([["Stat", { paths: ["/a"] }]]);
  expect(result.text).toBe("work-7");
  expect(result.isError).toBeUndefined();
  expect(result.view).toMatchObject({ version: 1, meta: { source: "native" }, root: { kind: "panel", id: "work-7", title: "work-7 Stat — przyjęto", props: { body: "work-7" } } });
});

test("a rejected receipt is an error result with the reason in the text", () => {
  const rejected = receiptResult({ accepted: false, id: null, tool: "Stat", command: null, state: "rejected", text: "ERR invalid_argument: paths: wymagane" });
  expect(rejected.isError).toBe(true);
  expect(rejected.text).toBe("ERR invalid_argument: paths: wymagane");
});

test("a delivery event carries a heading once, the text for the agent and a view for the Operator", () => {
  expect(deliveredText(resultEvent())).toBe("work-7 Stat [done, 4 ms]\nbody");
  expect(deliveredText(resultEvent({ text: "work-7 Stat [done, 4 ms]\nbody" }))).toBe("work-7 Stat [done, 4 ms]\nbody");
  expect(deliveredText({ type: "status", id: "work-7", tool: "Bash", command: null, at: 0, text: "work-7 Bash: działa 2 min", state: "running", elapsedMs: 120000, note: "" })).toBe("work-7 Bash: działa 2 min");
  const own = viewModel(markdown("own view"));
  expect(toDelivered(resultEvent({ view: own })).view).toBe(own);
  expect(toDelivered(resultEvent({ view: own })).kind).toBe("own");
  expect(toDelivered(resultEvent({ view: { anything: true } }))).toMatchObject({ kind: "result", view: { version: 1, meta: { source: "native" }, root: { kind: "panel", id: "work-7", title: "work-7 Stat — done, 4 ms", props: { body: "body" } } } });
});

test("bindings of all six areas compose and a repeated service or option is a composition error", () => {
  expect(BINDINGS.map((binding) => binding.name)).toEqual(["loop", "catalog", "permissions", "operator", "agents", "view", "target"]);
  expect(() => composeBindings(CONTEXT)).not.toThrow();
  const usage: NativeBinding = { name: "view", services: () => ({ usage: 1 }), options: () => ({ definitions: false }) };
  const hooks: NativeBinding = { name: "loop", services: (context) => ({ hooks: context.session.id }) };
  expect(composeBindings(CONTEXT, [usage, hooks])).toEqual({ services: { usage: 1, hooks: "s" }, options: { definitions: false } });
  expect(() => composeBindings(CONTEXT, [usage, { name: "operator", services: () => ({ usage: 2 }) }])).toThrow("service 'usage' is provided by both view and operator");
  expect(() => composeBindings(CONTEXT, [usage, { name: "catalog", options: () => ({ definitions: true }) }])).toThrow("option 'definitions' is provided by both view and catalog");
});

test("the plugin mechanism of Code CLI loads every native plugin with one skill directory per tool", () => {
  const record = JSON.parse(readFileSync(join(NATIVE_PLUGINS_DIRECTORY, "..", "IMPORT.json"), "utf8")) as { plugins: { name: string; tools: string[] }[] };
  const names = record.plugins.map((plugin) => plugin.name);
  const loaded = loadPlugins({ sources: { pluginDirs: [], containerDirs: [NATIVE_PLUGINS_DIRECTORY] }, enabled: names });
  expect(loaded.failures).toEqual({});
  expect(loaded.plugins.map((plugin) => plugin.name).sort()).toEqual([...names].sort());
  for (const plugin of record.plugins) {
    const directories = loaded.byName(plugin.name)?.components.skillDirs ?? [];
    expect(directories.sort()).toEqual(plugin.tools.map((tool) => join(NATIVE_PLUGINS_DIRECTORY, plugin.name, "tools", tool)).sort());
  }
  const skills = loadSkills(names.map((name) => join(NATIVE_PLUGINS_DIRECTORY, name, "tools")), 1024);
  expect(skills.length).toBe(record.plugins.reduce((sum, plugin) => sum + plugin.tools.length, 0));
  expect(loadPlugins({ sources: { pluginDirs: [], containerDirs: [NATIVE_PLUGINS_DIRECTORY] } }).plugins).toEqual([]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
