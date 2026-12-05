// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/memory/keys.test.ts
// Responsibility:   Testy kluczy sektora pamięci: nazwy grupy, wartości domyślne i nadpisania ze środowiska.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { groupNames } from "@danaco-code-cli/config/index.ts";
import { MEMORY, resolveMemoryConfig } from "@danaco-code-cli/engine/memory/keys.ts";

test("the memory group exposes the head variable and short member names", () => {
  expect(MEMORY.head).toBe("DANACO_CODE_CLI_MEMORY");
  expect(groupNames(MEMORY)).toContain("DANACO_CODE_CLI_MEMORY_INSTRUCTIONS_FILE");
  expect(groupNames(MEMORY)).toContain("DANACO_CODE_CLI_MEMORY_INDEX_MAX_LINES");
});

test("an empty environment resolves to the Danaco file names and the inherited limits", () => {
  const config = resolveMemoryConfig({});
  expect(config.instructionsFile).toBe("DANACO.md");
  expect(config.localInstructionsFile).toBe("DANACO.local.md");
  expect(config.configDirName).toBe(".danaco");
  expect(config.extraInstructionFiles).toEqual(["AGENTS.md"]);
  expect(config.maxFileBytes).toBe(4194304);
  expect(config.maxImportDepth).toBe(5);
  expect(config.indexMaxLines).toBe(200);
  expect(config.indexMaxBytes).toBe(25000);
  expect(config.autoEnabled).toBe(true);
});

test("environment members override defaults and lists are copied", () => {
  const env = { DANACO_CODE_CLI_MEMORY_INSTRUCTIONS_FILE: "RULES.md", DANACO_CODE_CLI_MEMORY_EXCLUDES: "a/**, b", DANACO_CODE_CLI_MEMORY_AUTO_ENABLED: "off", DANACO_CODE_CLI_MEMORY_MAX_IMPORT_DEPTH: "2" };
  const config = resolveMemoryConfig(env);
  expect(config.instructionsFile).toBe("RULES.md");
  expect(config.excludes).toEqual(["a/**", "b"]);
  expect(config.autoEnabled).toBe(false);
  expect(config.maxImportDepth).toBe(2);
  config.excludes.push("c");
  expect(resolveMemoryConfig(env).excludes).toEqual(["a/**", "b"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
