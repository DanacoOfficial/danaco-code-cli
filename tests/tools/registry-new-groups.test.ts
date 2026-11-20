// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "../../src/tools/registry.ts";

const ENV = { PATH: "/usr/bin:/bin", HOME: "/tmp" };

const WAVE_B_TOOLS = [
  "ToolSearch",
  "AskUserQuestion",
  "EnterPlanMode",
  "ExitPlanMode",
  "EnterWorktree",
  "ExitWorktree",
  "ListMcpResources",
  "ReadMcpResource",
  "ReadMcpResourceDir",
  "MemoryList",
  "MemoryRead",
  "MemoryWrite",
  "ReportFindings",
];

test("the builtin registry exposes every wave B tool group without a name collision", () => {
  const built = createBuiltinRegistry(ENV);
  expect(built.ok).toBe(true);
  if (!built.ok) return;
  const names = built.value.names();
  for (const name of WAVE_B_TOOLS) expect(names).toContain(name);
  expect(new Set(names).size).toBe(names.length);
});
