// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy punktu wejścia podsystemu core: pusta lista narzędzi i funkcja rejestrująca.

import { expect, test } from "bun:test";
import { CORE_TOOLS, registerCore } from "../../../src/tools/core/index.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";

test("the core subsystem exposes no tools and registerCore succeeds without touching the registry", () => {
  const registry = new ToolRegistry();
  expect(CORE_TOOLS).toEqual([]);
  expect(registerCore(registry).ok).toBe(true);
  expect(registry.names()).toEqual([]);
});
