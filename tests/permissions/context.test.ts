// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { DEFAULT_EDIT_TOOLS, gateContextFromConfig } from "../../src/permissions/context.ts";
import { evaluate } from "../../src/permissions/gate.ts";

test("gateContextFromConfig fills a default context from an empty environment", () => {
  const context = gateContextFromConfig({});
  expect(context.mode).toBe("default");
  expect(context.isBypassAvailable).toBe(false);
  expect(context.forRemoteExecution).toBe(false);
  expect(context.rules).toEqual([]);
  expect(context.alwaysAllow).toEqual([]);
  expect(context.editTools.has("Write")).toBe(true);
  expect(context.classifier.enabled).toBe(false);
});

test("gateContextFromConfig reads the PERMISSION group and lets overrides win", () => {
  const context = gateContextFromConfig(
    { DANACO_PERMISSION_MODE_DEFAULT: "acceptEdits", DANACO_PERMISSION_ALWAYS_ALLOW: "Read, Glob" },
    { forRemoteExecution: true },
  );
  expect(context.mode).toBe("acceptEdits");
  expect(context.alwaysAllow).toEqual(["Read", "Glob"]);
  expect(context.forRemoteExecution).toBe(true);
});

test("a context built from config drives the gate to allow under bypass mode", async () => {
  const context = gateContextFromConfig({
    DANACO_PERMISSION_MODE_DEFAULT: "bypassPermissions",
    DANACO_PERMISSION_BYPASS_AVAILABLE: "true",
  });
  const decision = await evaluate({ tool: "Bash", input: {} }, context);
  expect(decision.behavior).toBe("allow");
  expect(decision.reason.type).toBe("mode");
});

test("the default edit tool set contains the write and edit tools", () => {
  expect(DEFAULT_EDIT_TOOLS.has("Edit")).toBe(true);
  expect(DEFAULT_EDIT_TOOLS.has("NotebookEdit")).toBe(true);
});
