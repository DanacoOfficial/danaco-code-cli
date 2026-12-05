// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/tool.test.ts
// Responsibility:   Testy walidacji wejścia narzędzi oraz rejestru narzędzi.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { ToolError, ToolRegistry, toolToWire, validateInput } from "@danaco-code-cli/engine/tools/tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition } from "@danaco-code-cli/engine/tools/tool.ts";
import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import { panel, viewModel } from "@danaco-code-cli/engine/view/index.ts";

const schema: JsonSchemaObject = {
  type: "object",
  properties: {
    path: { type: "string", minLength: 1 },
    limit: { type: "integer", minimum: 1, maximum: 10 },
    mode: { type: "string", enum: ["text", "json"] },
    tags: { type: "array", items: { type: "string" } },
    options: { type: "object", properties: { deep: { type: "boolean" } }, required: ["deep"] },
  },
  required: ["path"],
  additionalProperties: false,
};

test("validate: a complete valid input passes and is returned unchanged", () => {
  const input = { path: "/a", limit: 3, mode: "json", tags: ["x"], options: { deep: true } };
  const result = validateInput(schema, input);
  expect(result.ok).toBe(true);
  expect(result.ok && result.value).toBe(input);
});

test("validate: every violation is reported at once with its field path", () => {
  const result = validateInput(schema, { limit: 11, mode: "xml", tags: [1], options: {}, extra: 1 });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  const paths = result.error.map((issue) => issue.path).sort();
  expect(paths).toEqual(["extra", "limit", "mode", "options.deep", "path", "tags[0]"]);
});

test("validate: field names inherited from the object prototype are reported as unknown", () => {
  const result = validateInput(schema, { path: "/a", constructor: 1, toString: 2 });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.map((issue) => issue.path).sort()).toEqual(["constructor", "toString"]);
});

test("validate: input that is not an object is rejected before any field check", () => {
  expect(validateInput(schema, null).ok).toBe(false);
  expect(validateInput(schema, [1]).ok).toBe(false);
  expect(validateInput(schema, "x").ok).toBe(false);
});

test("validate: integer, number, pattern and length rules are enforced", () => {
  const strict: JsonSchemaObject = { type: "object", properties: { n: { type: "integer" }, f: { type: "number" }, s: { type: "string", pattern: "^[a-z]+$", maxLength: 3 } } };
  expect(validateInput(strict, { n: 1.5 }).ok).toBe(false);
  expect(validateInput(strict, { f: Number.NaN }).ok).toBe(false);
  expect(validateInput(strict, { s: "ABCD" }).ok).toBe(false);
  expect(validateInput(strict, { n: 2, f: 1.5, s: "abc" }).ok).toBe(true);
});

const echo: ToolDefinition = {
  name: "Echo",
  description: "returns its input",
  inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  sideEffects: "read",
  run: async (input) => ({ view: viewModel(panel("Echo", String(input["text"]))), data: input, text: String(input["text"]) }),
};

const context: ToolContext = {
  config: resolveConfig({}),
  env: {},
  clock: systemClock,
  signal: new AbortController().signal,
  cwd: "/",
  session: { dir: "/tmp", id: "s" },
  emit: () => {},
  permission: async () => ({ behavior: "allow" }),
};

test("registry: duplicate names are rejected and the wire form carries the schema unchanged", () => {
  const registry = new ToolRegistry();
  expect(registry.register(echo).ok).toBe(true);
  expect(registry.register(echo).ok).toBe(false);
  expect(registry.names()).toEqual(["Echo"]);
  expect(registry.wire()[0]).toEqual({ name: "Echo", description: "returns its input", input_schema: echo.inputSchema });
  expect(toolToWire(echo).input_schema).toBe(echo.inputSchema);
});

test("registry: unregister removes a tool and lets it be registered again", () => {
  const registry = new ToolRegistry();
  registry.register(echo);
  expect(registry.unregister("Echo")).toBe(true);
  expect(registry.get("Echo")).toBeUndefined();
  expect(registry.unregister("Echo")).toBe(false);
  expect(registry.register(echo).ok).toBe(true);
});

test("registry: call validates input, runs the tool and maps failures to tool errors", async () => {
  const registry = new ToolRegistry();
  registry.register(echo);
  const ok = await registry.call("Echo", { text: "hi" }, context);
  expect(ok.ok && ok.value.text).toBe("hi");
  const invalid = await registry.call("Echo", {}, context);
  expect(!invalid.ok && invalid.error.code).toBe("invalid_argument");
  const unknown = await registry.call("Nope", {}, context);
  expect(!unknown.ok && unknown.error.code).toBe("unknown_tool");
  registry.register({ ...echo, name: "Boom", run: async () => { throw new ToolError("not_found", "missing", "check the path"); } });
  const boom = await registry.call("Boom", { text: "x" }, context);
  expect(!boom.ok && boom.error.code === "not_found" && boom.error.hint).toBe("check the path");
  registry.register({ ...echo, name: "Crash", run: async () => { throw new Error("kaboom"); } });
  const crash = await registry.call("Crash", { text: "x" }, context);
  expect(!crash.ok && crash.error.code === "tool_failed" && crash.error.message).toBe("kaboom");
  registry.register({ ...echo, name: "Raw", run: async () => { throw "plain failure"; } });
  const raw = await registry.call("Raw", { text: "x" }, context);
  expect(!raw.ok && raw.error.code === "tool_failed" && raw.error.message).toBe("plain failure");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
