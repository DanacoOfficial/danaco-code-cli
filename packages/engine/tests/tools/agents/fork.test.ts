// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/fork.test.ts
// Responsibility:   Testy forku: rodzaj dziecka, zaciskanie zakazów i trybu uprawnień oraz budowa specyfikacji forku bez podniesienia uprawnień rodzica.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  buildForkSpec,
  clampDisallowedTools,
  clampPermissionMode,
  forkChildKind,
  PERMISSION_RANK,
} from "@danaco-code-cli/engine/tools/agents/fork.ts";
import type { AgentSpec } from "@danaco-code-cli/engine/agents/types.ts";

const BASE: AgentSpec = {
  role: "general-purpose",
  modelCode: "inherit",
  launchMode: "nested",
  isolation: "process",
  prompt: "Do the work.",
  disallowedTools: ["shell_write"],
};

test("child kind reflects whether the launch is a fork", () => {
  expect(forkChildKind(true)).toBe("fork");
  expect(forkChildKind(false)).toBe("agent");
});

test("disallowed tools are the union of child and parent and never shrink", () => {
  expect(clampDisallowedTools(["a"], ["b", "a"]).sort()).toEqual(["a", "b"]);
  expect(clampDisallowedTools(undefined, ["b"])).toEqual(["b"]);
  expect(clampDisallowedTools(["a"], undefined)).toEqual(["a"]);
});

test("permission mode never rises above the parent", () => {
  expect(clampPermissionMode("bypassPermissions", "default")).toBe("default");
  expect(clampPermissionMode("plan", "acceptEdits")).toBe("plan");
  expect(clampPermissionMode(undefined, "acceptEdits")).toBe("acceptEdits");
  expect(PERMISSION_RANK.indexOf("bypassPermissions")).toBeGreaterThan(PERMISSION_RANK.indexOf("default"));
});

test("without a parent mode a privileged child request is downgraded", () => {
  expect(clampPermissionMode("bypassPermissions", undefined)).toBe("default");
  expect(clampPermissionMode("acceptEdits", undefined)).toBe("acceptEdits");
});

test("buildForkSpec sets fork launch, inherited isolation and merged prohibitions", () => {
  const result = buildForkSpec(BASE, { messages: [], parentDisallowedTools: ["edit"] }, true);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.value.launchMode).toBe("fork");
    expect(result.value.isolation).toBe("inherit");
    expect(result.value.disallowedTools?.sort()).toEqual(["edit", "shell_write"]);
    expect(result.value.prompt).toBe("Do the work.");
  }
});

test("buildForkSpec refuses when fork is disabled", () => {
  const result = buildForkSpec(BASE, { messages: [] }, false);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain("disabled");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
