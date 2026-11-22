// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy kluczy sektora pamięci: nazwy grupy, wartości domyślne i nadpisania ze środowiska.

import { expect, test } from "bun:test";
import { groupNames } from "../../src/config/index.ts";
import { MEMORY, resolveMemoryConfig } from "../../src/memory/keys.ts";

test("the memory group exposes the head variable and short member names", () => {
  expect(MEMORY.head).toBe("DANACO_CODE_CLI_MEMORY");
  expect(groupNames(MEMORY)).toContain("DANACO_MEMORY_INSTRUCTIONS_FILE");
  expect(groupNames(MEMORY)).toContain("DANACO_MEMORY_INDEX_MAX_LINES");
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
  const env = { DANACO_MEMORY_INSTRUCTIONS_FILE: "RULES.md", DANACO_MEMORY_EXCLUDES: "a/**, b", DANACO_MEMORY_AUTO_ENABLED: "off", DANACO_MEMORY_MAX_IMPORT_DEPTH: "2" };
  const config = resolveMemoryConfig(env);
  expect(config.instructionsFile).toBe("RULES.md");
  expect(config.excludes).toEqual(["a/**", "b"]);
  expect(config.autoEnabled).toBe(false);
  expect(config.maxImportDepth).toBe(2);
  config.excludes.push("c");
  expect(resolveMemoryConfig(env).excludes).toEqual(["a/**", "b"]);
});
