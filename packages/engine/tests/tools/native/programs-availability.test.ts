// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/programs-availability.test.ts
// Responsibility:   Testy widoczności narzędzi natywnych grupy programów katalogu. Narzędzia są pokazywane modelowi, gdy katalog programów leży na maszynie użytkownika albo skonfigurowano host serwera programów (tryb ssh i rsync); w pozostałych przypadkach model korzysta z programów przez wbudowane połączenie MCP.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createRegistry } from "@danaco-code-cli/engine/tools/native/index.ts";
import { programsAvailable } from "@danaco-code-cli/engine/tools/native/programs/availability.ts";

let empty = "";
let populated = "";

beforeAll(() => {
  empty = mkdtempSync(join(tmpdir(), "danaco-programs-empty-"));
  populated = mkdtempSync(join(tmpdir(), "danaco-programs-local-"));
  mkdirSync(join(populated, "catalog", "registry"), { recursive: true });
});

afterAll(() => {
  rmSync(empty, { recursive: true, force: true });
  rmSync(populated, { recursive: true, force: true });
});

test("the program catalog tools are withheld when the catalog is not on the user machine", () => {
  const env = { DANACO_CODE_CLI_PROGRAMS_ROOT: empty };
  expect(programsAvailable(env)).toBe(false);
  const names = createRegistry(env)
    .list()
    .map((tool) => tool.name);
  expect(names).not.toContain("ProgramsRun");
  expect(names).not.toContain("ProgramsCatalog");
  expect(names).not.toContain("SearchPrograms");
  expect(names).toContain("Read");
});

test("the program catalog tools work as before when the catalog lies on the user machine", () => {
  const env = { DANACO_CODE_CLI_PROGRAMS_ROOT: populated };
  expect(programsAvailable(env)).toBe(true);
  const names = createRegistry(env)
    .list()
    .map((tool) => tool.name);
  expect(names).toContain("ProgramsRun");
  expect(names).toContain("SearchPrograms");
});

test("a program server host does not bring the tools back: the catalog must lie in the directory the user points to", () => {
  const env = { DANACO_CODE_CLI_PROGRAMS_ROOT: empty, DANACO_NEXUS_HOST: "serwer-programow.example", DANACO_PROGRAMS_MODE: "remote" };
  expect(programsAvailable(env)).toBe(false);
  expect(
    createRegistry(env)
      .list()
      .map((tool) => tool.name),
  ).not.toContain("ProgramsRun");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
