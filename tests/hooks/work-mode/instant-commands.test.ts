// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { CommandCatalog } from "../../../src/hooks/danaco/work-mode/commands.ts";
import { addNotice, applyCommand, cli, neutralize, takeNotices, withNotices } from "../../../src/hooks/danaco/work-mode/instant-commands.ts";
import type { InstantDeps, InstantHandler, InstantStore } from "../../../src/hooks/danaco/work-mode/instant-commands.ts";
import { deepCopy, parsePythonJson, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";

interface Scenario {
  session: string | null;
  text: string | null;
  cwd: string;
  transcript: string;
  idle: boolean;
  uuid: string;
  exists: boolean;
  state: PyDict;
  outputs: PyDict[];
  start_work: boolean;
  expected: string;
}
interface Fixture {
  scenarios: Scenario[];
  neutral: [string | null, string][];
  notices: { state: PyDict; kind: string; res: PyDict }[];
  clis: { argv: string[]; input: string; out: string; rc: number; calls: PyValue[]; state: PyDict }[];
}

const read = (name: string): unknown => parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", name))).toString("utf8"));
const fixture = read("instant-commands.json.gz") as unknown as Fixture;
const catalog = new CommandCatalog(read("command-catalog.json.gz") as PyDict);
const root = mkdtempSync(join(tmpdir(), "wm-instant-"));
writeFileSync(join(root, "exists.json"), "{}");

const notice = {
  messages: {
    text: (key: string, params?: Record<string, unknown>) =>
      params === undefined ? `TXT:${key}` : `${key}|${pythonDumps(Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)])), true)}`,
    transformPairs: () => {},
  },
  modernize: (text: string) => text,
};

class FakeStore implements InstantStore {
  state: PyDict;
  readonly saves: PyValue[] = [];
  constructor(state: PyDict, private readonly exists: boolean) {
    this.state = state;
  }
  load(): PyDict {
    return deepCopy(this.state);
  }
  lock<T>(action: () => T): T {
    return action();
  }
  save(state: PyDict, entry?: PyDict | null): void {
    this.state = deepCopy(state);
    this.saves.push(entry ?? null);
  }
  file(): string {
    return join(root, this.exists ? "exists.json" : "absent.json");
  }
}

/** Obsługa zdarzeń ze skryptowanym wynikiem; zapisuje wywołania jak odpowiednik użyty przy generowaniu oczekiwań. */
function handler(store: FakeStore, scenario: { outputs: PyDict[]; start_work: boolean }, calls: PyValue[]): InstantHandler {
  return {
    withoutAnswers: "[[WA]]",
    withoutAnswersInDuring: "[[WAD]]",
    handleCommands: (event, options) => {
      calls.push({ event, deferred: options.skipDeferred ? [null, null, null, null] : ["ran", "ran", "ran", "ran"] });
      if (scenario.start_work) {
        const state = store.load();
        (state["praca"] as PyDict)["wlaczona"] = true;
        store.save(state, null);
      }
      return scenario.outputs;
    },
  };
}

function depsFor(store: FakeStore, scenario: { outputs: PyDict[]; start_work: boolean }, calls: PyValue[]): InstantDeps {
  return { notice: notice as never, catalog, store, handler: handler(store, scenario, calls) };
}

test("applying a relay command matches the original for generated messages, sessions and states", () => {
  const bad: string[] = [];
  fixture.scenarios.forEach((scenario, index) => {
    const store = new FakeStore(deepCopy(scenario.state), scenario.exists);
    const calls: PyValue[] = [];
    const result: PyDict = {};
    try {
      result["ret"] = applyCommand(scenario.session, scenario.text, { cwd: scenario.cwd, transcript: scenario.transcript, idle: scenario.idle, uuid: scenario.uuid }, depsFor(store, scenario, calls)) as unknown as PyDict;
    } catch (failure) {
      result["error"] = (failure as Error).name;
    }
    result["state"] = store.state;
    result["saves"] = store.saves;
    result["calls"] = calls;
    const actual = pythonDumps(result, true);
    if (actual !== scenario.expected) bad.push(`#${index} ${JSON.stringify(scenario.text)}\n  ${actual.slice(0, 500)}\n  ${scenario.expected.slice(0, 500)}`);
  });
  expect(bad.slice(0, 3)).toEqual([]);
});

test("neutralizing text prefixes command lines so the hook does not treat them as commands", () => {
  for (const [text, expected] of fixture.neutral) expect(neutralize(text)).toBe(expected);
});

test("pending model notices are added, taken and merged like the original", () => {
  for (const item of fixture.notices) {
    const store = new FakeStore(deepCopy(item.state), true);
    const result: PyDict = {};
    try {
      if (item.kind === "take") result["take"] = takeNotices(store, "x");
      else if (item.kind === "add") addNotice(store, "x", item.state["praca"] && JSON.stringify(item.state["praca"]) === "{}" ? "é".repeat(8100) : "new");
      else result["with"] = withNotices(store, "x", ["ctx", "msg"]);
    } catch (failure) {
      result[`${item.kind}_error`] = (failure as Error).name;
    }
    result["state"] = store.state;
    result["saves"] = store.saves;
    expect(pythonDumps(result, true)).toBe(pythonDumps(item.res, true));
  }
});

test("the command line entry point returns one object and handles missing or unknown arguments", () => {
  for (const item of fixture.clis) {
    const store = new FakeStore({ praca: { wlaczona: false } }, true);
    const calls: PyValue[] = [];
    const outputs = [{ systemMessage: "pokaż ją" }] as PyDict[];
    const output = cli(item.argv, item.input, depsFor(store, { outputs, start_work: false }, calls));
    expect({ argv: item.argv, out: pythonDumps(output as unknown as PyDict, false, false) + "\n", calls: calls.length }).toEqual({ argv: item.argv, out: item.out, calls: item.calls.length });
  }
});

test("cleanup", () => {
  rmSync(root, { recursive: true, force: true });
});
