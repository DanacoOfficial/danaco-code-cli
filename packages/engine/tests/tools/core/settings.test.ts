// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/core/settings.test.ts
// Responsibility:   Testy ustawień rdzenia: wartości domyślne grupy TOOLS_CORE, limit znaków wyniku oraz przełączniki maskowania, podglądu i nadpisywania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { coreSettings, maskResultsEnabled, previewEnabled, readToolHint, resultLimit, saveOverwriteEnabled, TOOLS_CORE } from "@danaco-code-cli/engine/tools/core/settings.ts";
import { groupNames } from "@danaco-code-cli/config/index.ts";

test("the TOOLS_CORE group carries the defaults of the original and reads only the member variable names", () => {
  const defaults = coreSettings({});
  expect(defaults.ETAG_LEN).toBe(12);
  expect(defaults.CURSOR_TTL_S).toBe(300);
  expect(defaults.CURSOR_MAX).toBe(32);
  expect(defaults.CACHE_MAX_MB).toBe(64);
  expect(defaults.RESULT_MAX_CHARS).toBe(10000);
  expect(defaults.SAVE_PREVIEW_LINES).toBe(10);
  expect(defaults.PREVIEW_MAX_BYTES).toBe(8 * 1024 * 1024);
  expect(defaults.OVERFLOW_KEEP_S).toBe(172800);
  expect(defaults.READ_TOOL).toBe("mcp__Danaco__Read");
  expect(coreSettings({ DANACO_TOOLS_CORE_ETAG_LEN: "17" }).ETAG_LEN).toBe(17);
  expect(coreSettings({ DANACO_TOOLS_CORE_CURSOR_MAX: "3" }).CURSOR_MAX).toBe(3);
  expect(coreSettings({ DCC_TOOLS_CORE_ETAG_LEN: "17" }).ETAG_LEN).toBe(12);
  expect(groupNames(TOOLS_CORE)[0]).toBe("DANACO_CODE_CLI_TOOLS_CORE");
  expect(groupNames(TOOLS_CORE)).toContain("DANACO_TOOLS_CORE_ETAG_LEN");
});

test("resultLimit derives the ceiling from the Code CLI token limit and the configured bounds", () => {
  expect(resultLimit({})).toBe(10000);
  expect(resultLimit({ MAX_MCP_OUTPUT_TOKENS: "4000" })).toBe(6400);
  expect(resultLimit({ MAX_MCP_OUTPUT_TOKENS: "10" })).toBe(500);
  expect(resultLimit({ MAX_MCP_OUTPUT_TOKENS: "4000", DANACO_TOOLS_CORE_RESULT_MARGIN_PCT: "0" })).toBe(8000);
  expect(resultLimit({ MAX_MCP_OUTPUT_TOKENS: "4000", DANACO_TOOLS_CORE_RESULT_MARGIN_PCT: "99" })).toBe(800);
  expect(resultLimit({ DANACO_TOOLS_CORE_RESULT_MAX_CHARS: "3000" })).toBe(3000);
});

test("readToolHint, maskResultsEnabled, previewEnabled and saveOverwriteEnabled follow their switches", () => {
  expect(readToolHint({})).toBe("mcp__Danaco__Read");
  expect(readToolHint({ DANACO_TOOLS_CORE_READ_TOOL: " mcp__x__read " })).toBe("mcp__x__read");
  expect(maskResultsEnabled({})).toBe(true);
  expect(maskResultsEnabled({ DANACO_TOOLS_CORE_MASK_RESULTS: "0" })).toBe(false);
  expect(maskResultsEnabled({ DANACO_TOOLS_CORE_MASK_RESULTS: "maybe" })).toBe(true);
  expect(previewEnabled({})).toBe(true);
  expect(previewEnabled({ DANACO_CODE_CLI_TOOLS_CORE_PREVIEW_ENABLED: " 0 " })).toBe(false);
  expect(previewEnabled({ DANACO_CODE_CLI_TOOLS_CORE_PREVIEW_ENABLED: "no" })).toBe(true);
  expect(saveOverwriteEnabled({})).toBe(false);
  expect(saveOverwriteEnabled({ DANACO_TOOLS_CORE_SAVE_TO_OVERWRITE: "1" })).toBe(true);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
