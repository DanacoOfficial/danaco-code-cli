// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy ustawień rdzenia: wartości domyślne grupy TOOLS_CORE, hierarchia wartości efektywnej,
// limit znaków wyniku oraz przełączniki maskowania, podglądu i nadpisywania.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  coreSettings,
  maskResultsEnabled,
  previewEnabled,
  readToolHint,
  resultLimit,
  saveOverwriteEnabled,
  setting,
  TOOLS_CORE,
  TOOLS_FILES_GUARD,
} from "../../../src/tools/core/index.ts";
import { groupNames } from "../../../src/config/index.ts";
import { plainRuntime, tempRoot, testRuntime } from "./helpers.ts";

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
  expect(groupNames(TOOLS_FILES_GUARD)).toContain("DANACO_TOOLS_FILES_PATHS_PROTECTED");
});

test("setting applies the hierarchy call value, area variable, core variable and default", () => {
  const env = { DANACO_TOOLS_FILES_READ_MAX_LINES: "100", DANACO_TOOLS_CORE_READ_MAX_LINES: "50" };
  const runtime = plainRuntime(env);
  expect(setting("FILES", "READ_MAX_LINES", 7, 2000, "int", undefined, runtime)).toBe(7);
  expect(setting("FILES", "READ_MAX_LINES", null, 2000, "int", undefined, runtime)).toBe(100);
  expect(setting("WEB", "READ_MAX_LINES", null, 2000, "int", undefined, runtime)).toBe(50);
  expect(setting("WEB", "OTHER", null, 9, "int", undefined, runtime)).toBe(9);
  expect(setting("FILES", "READ_MAX_LINES", "", 2000, "int", undefined, runtime)).toBe(100);
});

test("setting parses bool, list and choices and skips empty values", () => {
  const runtime = plainRuntime({ DANACO_TOOLS_CORE_B: "tak", DANACO_TOOLS_CORE_L: "a, b:c d", DANACO_TOOLS_CORE_C: "bad", DANACO_TOOLS_CORE_E: "  ", DANACO_TOOLS_CORE_F: "1.5" });
  expect(setting("CORE", "B", null, false, "bool", undefined, runtime)).toBe(true);
  expect(setting<string[]>("CORE", "L", null, [], "list", undefined, runtime)).toEqual(["a", "b", "c", "d"]);
  expect(setting("CORE", "C", null, "x", "str", ["x", "y"], runtime)).toBe("x");
  expect(setting("CORE", "E", null, "default", "str", undefined, runtime)).toBe("default");
  expect(setting("CORE", "F", null, 0, "float", undefined, runtime)).toBe(1.5);
});

test("setting falls back on an unreadable value and audits the variable name without its value", () => {
  const { root, cleanup } = tempRoot();
  try {
    const auditPath = join(root, "a.jsonl");
    const runtime = testRuntime(root, { DANACO_TOOLS_FILES_X: "abc", DANACO_TOOLS_CORE_X: "5", DANACO_TOOLS_CORE_AUDIT_FILE: auditPath, DANACO_TOOLS_CORE_FLAG: "maybe" });
    expect(setting("FILES", "X", null, 1, "int", undefined, runtime)).toBe(5);
    expect(setting("FILES", "Y", null, 1, "int", undefined, runtime)).toBe(1);
    expect(setting("CORE", "FLAG", null, true, "bool", undefined, runtime)).toBe(true);
    delete runtime.env["DANACO_TOOLS_CORE_X"];
    expect(setting("FILES", "X", null, 1, "int", undefined, runtime)).toBe(1);
    const raw = readFileSync(auditPath, "utf8");
    const events = raw.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events.map((event) => event["variable"])).toEqual(["DANACO_TOOLS_FILES_X", "DANACO_TOOLS_CORE_FLAG", "DANACO_TOOLS_FILES_X"]);
    expect(events[1]).toMatchObject({ event: "setting_invalid", kind: "bool" });
    expect(raw).not.toContain("abc");
    expect(raw).not.toContain("maybe");
  } finally {
    cleanup();
  }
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
  expect(previewEnabled({ DANACO_TOOLS_CORE_PREVIEW_ENABLED: " 0 " })).toBe(false);
  expect(previewEnabled({ DANACO_TOOLS_CORE_PREVIEW_ENABLED: "no" })).toBe(true);
  expect(saveOverwriteEnabled({})).toBe(false);
  expect(saveOverwriteEnabled({ DANACO_TOOLS_CORE_SAVE_TO_OVERWRITE: "1" })).toBe(true);
});
