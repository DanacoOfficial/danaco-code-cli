// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie stosowania poleceń do stanu sesji z nagraniami pierwowzoru: skryptowane moduły dowodów, limitów, nadzorcy i zespołu.

process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import { makePorts } from "./event-fakes.ts";
import { applyCommands } from "../../../src/hooks/danaco/work-mode/event-modes.ts";
import type { EventContext, EventDeps } from "../../../src/hooks/danaco/work-mode/event-ports.ts";
import { isOsError } from "../../../src/hooks/danaco/work-mode/python-io.ts";
import { deepCopy, parsePythonJson, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";

interface Scenario {
  state: PyDict;
  session: string;
  pairs: [string, string][];
  rest: string;
  cwd: string;
  transcript: string;
  env: Record<string, string>;
  expected: string;
}

const read = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const scenarios = read("event-modes.json.gz") as unknown as Scenario[];
const catalog = new CommandCatalog(read("command-catalog.json.gz") as PyDict);
const clock = { now: () => 1763467200500, monotonicNow: () => 0, setTimeout: () => () => {} };

const params = (values: Record<string, unknown>): string => pythonDumps(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)])), true);
const notice = {
  messages: { text: (key: string, values: Record<string, unknown> = {}) => `R:${key}|${params(values)}`, transformPairs: () => {} },
  modernize: (text: string) => text,
};

function execute(scenario: Scenario): string {
  const root = mkdtempSync(join(tmpdir(), "wm-modes-"));
  try {
    const stateDirectory = join(root, "state");
    mkdirSync(stateDirectory);
    const goalCalls: PyValue[] = [];
    const official = (key: string, group: string, values: Record<string, string | number>): string => `OFF:${key}|${group}|${params(values)}`;
    const portSet = makePorts(goalCalls);
    const chat = { notice: notice as never, env: scenario.env, clock, configFile: join(root, "chat.json"), evidence: portSet.evidence, pid: 4242 };
    const deps: EventDeps = {
      env: scenario.env,
      clock,
      pid: 4242,
      messages: undefined as never,
      notice: notice as never,
      official,
      stateDeps: { messages: undefined as never, clock, randomBytes: () => new Uint8Array(0), env: scenario.env },
      catalog,
      chat,
      exec: { official, env: scenario.env, clock } as never,
      ports: portSet,
      openStore: () => ({}) as never,
      stateDirectory: () => stateDirectory,
      diagnostics: () => {},
    };
    const context: EventContext = { deps, addition: { kontekst: "", komunikat: "" }, output: [] };
    const state = deepCopy(scenario.state);
    const result: PyDict = {};
    try {
      const [changes, started, additions] = applyCommands(context, state, scenario.session, scenario.pairs, scenario.rest, scenario.cwd, scenario.transcript);
      result["ret"] = [changes, started, additions as unknown as PyDict];
    } catch (failure) {
      result["error"] = isOsError(failure) ? "OSError" : (failure as Error).name;
    }
    result["state"] = state;
    result["goal"] = goalCalls;
    const files: Record<string, string> = {};
    const walk = (directory: string): void => {
      for (const item of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, item.name);
        if (item.isDirectory()) walk(path);
        else files[path.slice(root.length + 1)] = readFileSync(path, "utf8");
      }
    };
    walk(root);
    result["files"] = files;
    return pythonDumps(result, true).replaceAll(root, "{ROOT}");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("applying commands to the session state matches the original with scripted evidence, limit, supervisor and team modules", () => {
  const bad: string[] = [];
  for (const [index, scenario] of scenarios.entries()) {
    const actual = execute(scenario);
    if (actual !== scenario.expected) {
      let at = 0;
      while (actual[at] === scenario.expected[at]) at++;
      bad.push(`#${index} ${JSON.stringify(scenario.pairs)} at ${at}\n  ${actual.slice(Math.max(0, at - 200), at + 200)}\n  ${scenario.expected.slice(Math.max(0, at - 200), at + 200)}`);
    }
  }
  expect(bad.slice(0, 4)).toEqual([]);
});
