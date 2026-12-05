// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/agents/transport-unification.test.ts
// Responsibility:   Test jednej warstwy transportu: podsystem agentów nie zawiera odrębnej warstwy transportu (AgentTransport) i uruchamia agentów zdalnych wyłącznie przez ExecutionTransport z sektora transport.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const AGENTS_DIRECTORY = join(import.meta.dir, "../../../src/tools/agents");

/** Zwraca pliki źródłowe podsystemu agentów wraz z treścią. */
function sources(): { name: string; text: string }[] {
  return readdirSync(AGENTS_DIRECTORY)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => ({ name, text: readFileSync(join(AGENTS_DIRECTORY, name), "utf8") }));
}

test("podsystem agentów nie definiuje odrębnej warstwy transportu", () => {
  expect(existsSync(join(AGENTS_DIRECTORY, "remote"))).toBe(false);
  for (const { name, text } of sources()) {
    expect(text.includes("AgentTransport"), name).toBe(false);
    expect(/class\s+\w*Transport\b/.test(text), name).toBe(false);
  }
});

test("agent zdalny korzysta z ExecutionTransport sektora transport", () => {
  const remote = sources().find((source) => source.name === "remote.ts")?.text ?? "";
  expect(remote).toContain("ExecutionTransport");
  expect(remote).toMatch(/from "\.\.\/\.\.\/transport\/index\.ts"/);
  const runner = sources().find((source) => source.name === "runner.ts")?.text ?? "";
  expect(runner).toContain("openRemoteSession");
  expect(runner).not.toMatch(/Bun\.spawn\([^)]*ssh/);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
