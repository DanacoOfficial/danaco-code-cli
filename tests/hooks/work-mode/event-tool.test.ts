// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie decyzji hooka narzędzia (ochrona klienta i mechanizmu, ścieżki zapisu, funkcje pomocnicze) z nagraniami pierwowzoru.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { evaluateTool, addressNetworkMcp, mcpPaths, retiredMcpName, toolsWriteTargets, valuesText } from "../../../src/hooks/danaco/work-mode/event-tool-evaluate.ts";
import { forceBackground, largeResult } from "../../../src/hooks/danaco/work-mode/event-tool-handle.ts";
import type { HandleDeps } from "../../../src/hooks/danaco/work-mode/event-tool-handle.ts";
import type { ToolDeps, ToolPorts } from "../../../src/hooks/danaco/work-mode/event-tool-ports.ts";
import { killingClient, protectedWriteTarget, protectsMechanism, relatedFromState, withSource, writeToClient, writesToTranscript } from "../../../src/hooks/danaco/work-mode/event-tool-protection.ts";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import * as R from "../../../src/hooks/danaco/work-mode/rules.ts";
import type { PyDict } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import { MODES_DIRECTORY, createBase, expected, noticeDeps, outcome } from "./rules-fixture.ts";

type Result = { v?: unknown; e?: string };
const original: Record<string, any> = expected("event-tool-expected.json.gz");
let cases: any;
let base = "";
let fs = "";
let transcript = "";
let root = "";
let config = "";
let toolDeps: ToolDeps;

const EXTRA_FILES: Record<string, string> = {
  "killer.sh": "#!/bin/bash\nkill -9 4242\n",
  "killpy.py": "import os\nos.kill(1, 9)\n",
  "fdw.sh": "#!/bin/bash\necho x > /proc/4242/fd/0\n",
};

function ports(): ToolPorts {
  return {
    commands: {
      canon: (text) => (text.trim().startsWith("/danaco-") ? text.trim().replace(/^\/+/, "") : ""),
      recognizes: (text) => /^\s*\/danaco-/.test(text),
      containsToken: (text) => text.includes("TOKEN"),
      forSubagents: (text) => text.replaceAll("/danaco-", "/danaco-subagent-"),
    },
    guards: {
      secrets: {
        evaluate: (command) => (command.includes("secretcmd") ? ["deny", "S1"] : command.includes("softcmd") ? ["ask", "S2"] : null),
        secretPath: (path) => path.endsWith(".secret"),
        codeReadsSecret: (code) => (code.includes("readsecret") ? "/etc/secret" : null),
      },
      disk: {
        evaluate: (command) => (command.includes("diskcmd") ? ["deny", "D1"] : command.includes("diskask") ? ["ask", "D2"] : null),
        evaluateFileWrite: (path) => (path.startsWith("/boot") ? ["deny", "D3"] : null),
      },
    },
    questionAllowed: (state, tool) => tool === "AskUserQuestion" && Boolean((state["praca"] as PyDict)["czat"]),
    limitRefusal: (state, tool, _input, shell) => {
      const limit = state["limit"] as PyDict;
      return limit["enabled"] && limit["reached"] && (tool === "Write" || tool === "Edit" || (shell && shell.includes("rm "))) ? "LIMIT" : null;
    },
    scopeDirectories: () => [join(base, "tmp")],
    accountRefusal: (event) => (event["tool_name"] === "AccountX" ? "ACCOUNT:AccountX" : null),
    forcedLocks: (state) => state,
    filesLimit: () => 10,
    waitCheck: (tool) => (tool === "WaitX" ? ["deny", "WAIT:" + tool] : null),
    namingCheck: (tool) => (tool === "NameX" ? ["deny", "NAME:" + tool] : null),
    unlockedPassword: (event) => String(event["session_id"] ?? "").startsWith("unlocked"),
  };
}

function prepare<T>(value: T): T {
  return JSON.parse(JSON.stringify(value).replaceAll("<B>", base)) as T;
}

function compare(group: string, actual: Result[]): void {
  expect(actual).toEqual(original[group]);
}

beforeAll(() => {
  ({ base, fs } = createBase());
  for (const [name, body] of Object.entries(EXTRA_FILES)) writeFileSync(join(fs, name), body);
  for (const [name, size] of [["cat_big", 300000], ["cat_huge", 1100000], ["cat_small", 10]] as const) writeFileSync(join(fs, name + ".dat"), "x".repeat(size));
  transcript = join(base, "tr.jsonl");
  writeFileSync(transcript, "{}\n");
  symlinkSync(transcript, join(fs, "link.jsonl"));
  root = join(base, "plugin-root");
  config = join(base, "config");
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(config, { recursive: true });
  chmodSync(join(fs, "exe"), 0o755);
  cases = prepare(expected("event-tool-cases.json.gz"));
  const env = {
    HOME: "/home/cmp", TMPDIR: join(base, "tmp"), PATH: "/usr/bin:/bin", LANG: "C.UTF-8", DANACO_CODE_CLI_VARIABLES_FILE: join(base, "gw.json"),
    DANACO_PROTECTION_PLUGIN_ROOT: root, DANACO_PROTECTION_CONFIG_DIRECTORY: config,
  };
  const catalog = new CommandCatalog(expected("command-catalog.json.gz") as PyDict);
  const rules: R.RulesDeps = { notice: { ...noticeDeps(), modernize: (text: string) => catalog.modernize(text) }, env, codeDirectory: MODES_DIRECTORY, hostname: hostname() };
  toolDeps = { rules, env, ancestors: () => new Set([4242, 77]), ports: ports(), stateDirectory: join(base, "directory-state") };
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

const run = (call: () => unknown): Result => outcome(base, call);

test("the client protection decisions match the original for every command", () => {
  const commands: string[] = cases.commands;
  compare("killing_client", commands.map((text) => run(() => killingClient(toolDeps, text, fs))));
  compare("write_to_client", commands.map((text) => run(() => writeToClient(toolDeps, text, fs))));
  compare("writes_to_transcript", commands.map((text) => run(() => writesToTranscript(text, fs, transcript, toolDeps.env))));
  compare("writes_to_transcript_empty", commands.map((text) => run(() => writesToTranscript(text, fs, "", toolDeps.env))));
});

test("the protected write targets match the original for every directory set", () => {
  const targets: string[] = cases.targets;
  const sets: string[][] = cases.directory_sets;
  const actual = targets.map((target) => sets.map((directories) => run(() => protectedWriteTarget(target, directories, new Map(), root, config, toolDeps.env))));
  expect(actual).toEqual(original["protected_write_target"]);
});

test("the mechanism protection matches the original for every tool input and directory", () => {
  const inputs: [string, PyDict][] = cases.tool_inputs;
  const pairs: [string, string][] = cases.cwd_transcript;
  const actual = inputs.map(([tool, input]) => pairs.map(([cwd, tr]) => run(() => protectsMechanism(toolDeps, tool, input, R.commandShell(tool, input), cwd, tr))));
  expect(actual).toEqual(original["chroni"]);
});

for (const [group, flags] of [["evaluate", [false, false]], ["evaluate_moves", [true, false]], ["evaluate_agent", [false, true]]] as const) {
  test(`the tool decisions of the ${group} group match the original for every state and event`, () => {
    const states: Record<string, PyDict> = cases.states;
    const events: PyDict[] = cases.events;
    for (const name of Object.keys(original[group])) {
      const actual = events.map((event) => run(() => evaluateTool(toolDeps, event, JSON.parse(JSON.stringify(states[name])), join(base, "directory-state"), flags[0], flags[1])));
      expect(actual).toEqual(original[group][name]);
    }
  });
}

test("the helper functions match the original", () => {
  const helpers = cases.helpers;
  const handle = toolDeps as unknown as HandleDeps;
  const actual: Record<string, Result[]> = {
    values_text: helpers.values_text.map((value: unknown) => run(() => valuesText(value))),
    mcp_paths: helpers.mcp_paths.map((value: PyDict) => run(() => mcpPaths(value))),
    address: helpers.address.map(([tool, input]: [string, PyDict]) => run(() => addressNetworkMcp(tool, input))),
    retired: helpers.retired.map((tool: string) => run(() => retiredMcpName(tool))),
    related: helpers.related.map(([text, directory]: [string, string]) => run(() => relatedFromState(text, directory, toolDeps.env))),
    with_source: helpers.with_source.map(([result, key]: [string, string]) => run(() => withSource(toolDeps.rules, result, key))),
    tools_write_targets: helpers.tools_write_targets.map(([tool, input]: [string, PyDict]) => run(() => toolsWriteTargets(tool, input))),
    force_background: helpers.force_background.map(([tool, input]: [string, PyDict]) => run(() => forceBackground(tool, input))),
  };
  expect(actual).toEqual(original["helpers"]);
  const large: string[] = cases.large;
  compare("large_result", large.map((command) => run(() => largeResult(handle, command, fs))));
});
