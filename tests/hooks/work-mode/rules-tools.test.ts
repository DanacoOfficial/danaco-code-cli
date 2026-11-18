// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import * as R from "../../../src/hooks/danaco/work-mode/rules.ts";
import { MODES_DIRECTORY, cases, createBase, expected, noticeDeps, outcome } from "./rules-fixture.ts";

const input = cases("rules2-cases.json");
const original = expected("rules2-expected.json.gz");
const unitMarker = "Exec" + "Start=/usr/bin/x";
const tools: [string, any][] = [...input.tools, ["Edit", { file_path: "/a/unit.service", new_string: unitMarker }]];
let base = "";
let fs = "";
let deps: R.RulesDeps;
let env: Record<string, string>;
const actual: any = { tools: [], scope: [], production_paths: [], expand: [], many: [], backup: [], strings: {} };

beforeAll(() => {
  ({ base, fs } = createBase());
  env = { HOME: "/home/cmp", TMPDIR: join(base, "tmp"), PATH: "/usr/bin:/bin", LANG: "C.UTF-8", DANACO_CODE_CLI_VARIABLES_FILE: join(base, "gw.json") };
  deps = { notice: noticeDeps(), env, codeDirectory: MODES_DIRECTORY, hostname: hostname() };
  const run = (call: () => unknown) => outcome(base, call);
  for (const [tool, data] of tools) {
    const shell = R.commandShell(tool, data);
    actual.tools.push({
      tool,
      input: data,
      command_shell: run(() => R.commandShell(tool, data)),
      lock_python_file: run(() => R.lockPythonFile(deps, tool, data)),
      backup_lock_file: run(() => R.backupLockFile(deps, tool, data, fs)),
      deny_subagent_tool: run(() => R.denySubagentTool(deps, tool, data)),
      waiting_tool_strict: run(() => R.waitingLockTool(deps, tool, data, true)),
      waiting_tool_lenient: run(() => R.waitingLockTool(deps, tool, data, false)),
      ban_agent_absolute: run(() => R.banAgentAbsolute(deps, tool, data, shell)),
      deny_nested: run(() => R.denyNestedAgents(deps, tool, data, shell, false)),
      deny_nested_orchestrator: run(() => R.denyNestedAgents(deps, tool, data, shell, true)),
      file_write_tool: run(() => R.fileWriteTool(tool)),
    });
  }
  for (const a of input.scope) actual.scope.push(run(() => R.scopeLock(deps, a[0], a[1], a[2], a[3], a[4], a[5])));
  for (const [targets, directory] of input.production_paths) {
    actual.production_paths.push(run(() => R.writeLockProduction(deps, targets, directory)));
    for (const item of targets) actual.production_paths.push(run(() => R.writeLockProduction(deps, [item], directory)));
  }
  for (const [target, variables] of input.expand) actual.expand.push(run(() => R.expandTarget(target, new Map(Object.entries(variables) as [string, string][]), env)));
  for (const [files, limit] of input.many) {
    actual.many.push(run(() => R.manyFiles(files, limit, fs, new Set(), null, false, env)));
    actual.many.push(run(() => R.manyFiles(files, limit, fs, new Set(["F"]), new Map([["G", "/x/y"]]), true, env)));
    actual.many.push(run(() => R.manyFiles(files, limit, fs, new Set(), new Map([["F", "a.txt"]]), false, env)));
  }
  for (const [path, other, content] of input.backup) {
    actual.backup.push(run(() => R.backupExisting(deps, path, fs, other, content)));
    actual.backup.push(run(() => R.looksLikeBackup(path)));
  }
  const strings = input.strings;
  actual.strings.sleep_seconds = strings.sleep_seconds.map((a: string[]) => run(() => R.sleepSeconds(a)));
  actual.strings.waits_read = strings.waits_read.map((a: string[]) => run(() => R.waitsRead(a)));
  actual.strings.git_changes = strings.git_changes.map((a: string[]) => run(() => R.gitChanges(a)));
  actual.strings.new_names = strings.new_names.map((a: string[]) => run(() => R.newGitNames(a)));
  actual.strings.write_download = strings.write_download.map((a: string[]) => run(() => R.writeDownload(a)));
  actual.strings.time_threshold = run(() => R.inlineThresholdSeconds(deps));
  actual.strings.mcp_wait = [{}, { wait_s: 5 }, { wait_s: "7" }, { wait_s: "x" }, { wait_s: 0, wait_for: 1 }, { wait_s: true }, { wait_s: -1 }].map((a) => run(() => R.mcpWaitSeconds(a as never)));
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

test("tool-level lock decisions for every sample tool call match the original", () => {
  expect(actual.tools).toEqual(original.tools);
});

test("write scope decisions match the original", () => {
  expect(actual.scope).toEqual(original.scope);
});

test("production path decisions match the original", () => {
  expect(actual.production_paths).toEqual(original.production_paths);
});

test("write targets are expanded with shell variables like the original", () => {
  expect(actual.expand).toEqual(original.expand);
});

test("file counting for glob patterns, variables and remote commands matches the original", () => {
  expect(actual.many).toEqual(original.many);
});

test("backup detection for file names and contents matches the original", () => {
  expect(actual.backup).toEqual(original.backup);
});

test("small helpers for sleep, read, git and downloads match the original", () => {
  expect(actual.strings).toEqual(original.strings);
});
