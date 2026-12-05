// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/registry-new-groups.test.ts
// Responsibility:   Grupy narzędzi parytetu tabel w rejestrze: ToolSearch z definicjami narzędzi natywnych, narzędzia interakcji tylko z portem sesji i brak narzędzi zastąpionych przez narzędzia natywne i pamięć automatyczną.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry, createToolContext } from "@danaco-code-cli/engine/tools/registry.ts";
import { prototypeSchema } from "@danaco-code-cli/engine/tools/native-adapter/prototype-fields.ts";
import { offeredNativeTools } from "@danaco-code-cli/engine/tools/native-adapter/tools.ts";

const ENV = { PATH: "/usr/bin:/bin", HOME: "/tmp" };

const REGISTRY_TOOLS = ["ToolSearch", "ListMcpResources", "ReadMcpResource", "ReadMcpResourceDir", "ReportFindings"];
const SESSION_TOOLS = ["AskUserQuestion", "EnterPlanMode", "ExitPlanMode"];
const REPLACED_TOOLS = ["EnterWorktree", "ExitWorktree", "MemoryList", "MemoryRead", "MemoryWrite"];

function registry() {
  const built = createBuiltinRegistry(ENV);
  if (!built.ok) throw built.error;
  return built.value;
}

test("the builtin registry exposes the table parity tools without a name collision and without replaced or port-less tools", () => {
  const names = registry().names();
  for (const name of REGISTRY_TOOLS) expect(names).toContain(name);
  for (const name of [...SESSION_TOOLS, ...REPLACED_TOOLS]) expect(names).not.toContain(name);
  expect(new Set(names).size).toBe(names.length);
});

test("ToolSearch returns the definition of a native tool with the schema of its definition event", async () => {
  const context = createToolContext({ env: ENV, cwd: "/tmp", signal: new AbortController().signal, session: { dir: "/tmp", id: "tool-search" }, emit: () => {}, permission: async () => ({ behavior: "allow" }) });
  const result = await registry().call("ToolSearch", { query: "select:Fetch,SearchWeb", max_results: 5 }, context);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const data = result.value.data as { matches: string[]; total_deferred_tools: number };
  expect(data.matches).toEqual(["Fetch", "SearchWeb"]);
  expect(data.total_deferred_tools).toBe(offeredNativeTools(ENV).tools.length);
  const { catalog } = offeredNativeTools(ENV);
  const fetch = JSON.parse(/<function>(.*)<\/function>/.exec(result.value.text ?? "")?.[1] ?? "{}") as { name: string; parameters: { properties: Record<string, unknown> } };
  expect(fetch.name).toBe("Fetch");
  expect(fetch.parameters).toEqual(JSON.parse(JSON.stringify(prototypeSchema("Fetch", catalog.load("Fetch").schema.input_schema as never))));
  expect(Object.keys(fetch.parameters.properties)).toContain("prompt");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
