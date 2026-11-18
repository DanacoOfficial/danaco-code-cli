// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy rejestracji podsystemu files: tablica narzędzi, rejestracja w rejestrze, kontrakt
// definicji (nazwy, opisy, schematy), grupa zmiennych i wartości domyślne ustawień.

import { describe, expect, test } from "bun:test";
import { groupNames } from "../../../src/config/index.ts";
import { FILES_TOOLS, TOOLS_FILES, readFilesSettings, registerFiles } from "../../../src/tools/files/index.ts";
import { findProgram, programEnvironment, runProgram } from "../../../src/tools/files/programs.ts";
import { backupDir, expandHome, homeDir, listBudget, resultLimit, stateDir, tempDir } from "../../../src/tools/files/settings.ts";
import { ToolRegistry } from "../../../src/tools/tool.ts";

describe("files subsystem registration", () => {
  test("the seven tools are exported in the order of the original and register once into a registry", () => {
    expect(FILES_TOOLS.map((tool) => tool.name)).toEqual(["Read", "Write", "Edit", "NotebookEdit", "Stat", "SearchFile", "SearchContent"]);
    const registry = new ToolRegistry();
    registerFiles(registry);
    expect(registry.names()).toEqual(["Edit", "NotebookEdit", "Read", "SearchContent", "SearchFile", "Stat", "Write"]);
    expect(() => registerFiles(registry)).toThrow();
    expect(registry.wire().every((tool) => tool.input_schema.type === "object")).toBe(true);
  });

  test("unknown fields and wrong types are rejected by the registry as invalid_argument before the tool runs", async () => {
    const registry = new ToolRegistry();
    registerFiles(registry);
    const context = { config: { apiVersion: "", gateway: { address: "", port: 0, url: "" }, retry: { maxRetries: 0, streamRetries: 0, backoffBaseSeconds: 0, backoffCapSeconds: 0, jitterMin: 0, jitterMax: 0 }, cache: { maxBreakpoints: 0, ttlShort: "", ttlLong: "", segments: [] }, redactLogs: true }, env: {}, clock: { now: () => 0, monotonicNow: () => 0, setTimeout: () => () => undefined }, signal: new AbortController().signal, cwd: "/", session: { dir: "/tmp", id: "s" }, emit: () => undefined, permission: async () => ({ behavior: "allow" as const }) };
    for (const [name, input] of [["Read", { file_path: "/x", bogus: 1 }], ["SearchFile", { pattern: "*", path: 5 }], ["SearchContent", { pattern: 5 }], ["Stat", { paths: "x" }], ["Write", { file_path: "/x", content: 1 }], ["Edit", { file_path: "/x", destination: "/y" }], ["NotebookEdit", { file_path: "/x", action: "fly" }]] as [string, Record<string, unknown>][]) {
      const outcome = await registry.call(name, input, context);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.error.code).toBe("invalid_argument");
    }
  });

  test("every definition follows the contract: PascalCase name, instructions with a prohibition, strict schema with described fields", () => {
    for (const tool of FILES_TOOLS) {
      expect(tool.name).toMatch(/^[A-Z][A-Za-z0-9]*$/);
      expect(tool.description.length).toBeLessThanOrEqual(2000);
      expect(tool.description.split("\n")[0]!.length).toBeLessThanOrEqual(200);
      expect(tool.description).toContain("# Instructions");
      expect(tool.description).toMatch(/Do NOT/);
      expect(tool.title).toBeTruthy();
      expect(tool.annotations?.readOnlyHint).toBe(tool.sideEffects === "read");
      expect(tool.inputSchema.additionalProperties).toBe(false);
      for (const [field, definition] of Object.entries(tool.inputSchema.properties)) {
        expect(definition.description, tool.name + "." + field).toMatch(/^[A-Z].*\. Default: .*\.$/);
      }
    }
    const read = FILES_TOOLS.find((tool) => tool.name === "Read")!;
    expect(Object.keys(read.inputSchema.properties)).toEqual(expect.arrayContaining(["file_path", "offset", "limit", "ranges", "tail", "around", "paths", "syntax", "max_chars"]));
    const grep = FILES_TOOLS.find((tool) => tool.name === "SearchContent")!;
    expect(Object.keys(grep.inputSchema.properties)).toEqual(expect.arrayContaining(["pattern", "path", "glob", "type", "output_mode", "-A", "-B", "-C", "-i", "-n", "multiline", "head_limit", "offset"]));
    expect(FILES_TOOLS.find((tool) => tool.name === "SearchFile")!.inputSchema.required).toEqual(["pattern"]);
    expect(FILES_TOOLS.find((tool) => tool.name === "NotebookEdit")!.inputSchema.required).toEqual(["file_path", "action"]);
  });

  test("the TOOLS_FILES group names every variable with the DANACO_TOOLS_FILES_ prefix and defaults match the original", () => {
    const names = groupNames(TOOLS_FILES);
    expect(names[0]).toBe("DANACO_CODE_CLI_TOOLS_FILES");
    expect(names.slice(1).every((name) => name.startsWith("DANACO_TOOLS_FILES_"))).toBe(true);
    const settings = readFilesSettings({});
    expect([settings.MAX_BATCH, settings.READ_MAX_LINES, settings.READ_MAX_COLUMNS, settings.GLOB_MAX_RESULTS, settings.GREP_MAX_MATCHES, settings.MAX_BYTES, settings.EDIT_UNDO_KEEP, settings.CURSOR_TTL_S, settings.ETAG_LEN]).toEqual([20, 2000, 4000, 1000, 1000, 10 * 1024 * 1024, 20, 300, 12]);
    expect(settings.READ_ENCODING_FALLBACK).toEqual(["utf-8", "cp1250", "iso-8859-2"]);
    expect([settings.STALE_CHECK, settings.BACKUP, settings.MASK_RESULTS, settings.EDIT_BATCH]).toEqual([true, false, true, true]);
    expect(stateDir(settings, { TMPDIR: "/tmp/x" })).toBe("/tmp/x/danaco-tools/files-state");
    expect(backupDir(settings, { TMPDIR: "/tmp/x" })).toBe("/tmp/x/danaco-tools/files-state/backups");
    expect(stateDir(readFilesSettings({ DANACO_TOOLS_FILES_STATE_DIR: "/state" }), {})).toBe("/state");
    expect(resultLimit(settings)).toBe(10000);
    expect(listBudget(settings)).toBe(9500);
    expect(resultLimit(readFilesSettings({ DANACO_TOOLS_FILES_RESULT_MAX_CHARS: "100" }))).toBe(500);
  });

  test("Host variables are taken only from the environment passed in by the caller.", () => {
    expect(tempDir({ TMPDIR: "/t1", TEMP: "/t2" })).toBe("/t1");
    expect(tempDir({ TMPDIR: "", TEMP: "/t2" })).toBe("/t2");
    expect(tempDir({ TMP: "/t3" })).toBe("/t3");
    expect(tempDir({})).toBe("/tmp");
    expect(homeDir({ HOME: "/home/x" })).toBe("/home/x");
    expect(homeDir({}).startsWith("/")).toBe(true);
    expect(expandHome("~/a", { HOME: "/home/x" })).toBe("/home/x/a");
    expect(expandHome("~", { HOME: "/home/x" })).toBe("/home/x");
    expect(expandHome("/abs/~", { HOME: "/home/x" })).toBe("/abs/~");
    expect(programEnvironment({ PATH: "/p", HOME: "/h", TMPDIR: "/t", SECRET: "x" })).toEqual({ PATH: "/p", LC_ALL: "C.UTF-8", HOME: "/h", TMPDIR: "/t" });
    expect(programEnvironment({})).toEqual({ PATH: "/usr/bin:/bin", LC_ALL: "C.UTF-8", HOME: "/tmp", TMPDIR: "/tmp" });
    expect(findProgram({ PATH: "/nonexistent-dir" }, "no-such-program-danaco")).toBe("");
    expect(runProgram({ PATH: "/nonexistent-dir" }, "no-such-program-danaco", [], 1).code).toBe(-1);
  });
});
