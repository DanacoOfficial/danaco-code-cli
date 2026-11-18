// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { PythonValueError } from "../../../src/hooks/danaco/guards/python-os.ts";
import { applyFlag, run } from "../../../src/hooks/danaco/work-mode/command-exec.ts";
import type { BackgroundAgents, ExecContext, ExecDeps } from "../../../src/hooks/danaco/work-mode/command-exec.ts";
import { ProcessTimeout } from "../../../src/hooks/danaco/work-mode/python-process.ts";
import { deepCopy, parsePythonJson, pyNumber, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import { LOG_LIMIT } from "../../../src/hooks/danaco/work-mode/state.ts";
import { isOsError, osErrorName } from "../../../src/hooks/danaco/work-mode/python-io.ts";

interface Scenario {
  id: string;
  mode: string;
  arg: string;
  command: string;
  state: PyDict;
  which: string[];
  runmode: number;
  session_env: boolean;
  cwd: boolean;
  purge_files: boolean;
  agents_ok: boolean;
  launch_error: boolean;
  load_error: string | null;
  logs: string[];
  agents: PyDict[];
  agent_data: PyDict;
  cost: number;
  expected: string;
}

const fixture = parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "command-exec.json.gz"))).toString("utf8")) as unknown as { scenarios: Scenario[]; rates: string };
const catalog = (parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "command-catalog.json.gz"))).toString("utf8")) as PyDict)["commands"] as PyDict[];
const clock = { now: () => 1763467200500, monotonicNow: () => 0, setTimeout: () => () => {} };

const RUNS: ([number, string, string] | [string])[] = [[0, "wynik\nlinie", ""], [1, "", "błąd"], [2, "out", "err"], ["FNF"], ["OS"], ["PERM"], ["TIMEOUT"], [0, "", ""], [1, "o", ""], [127, "", ""]];

function makeRegistry(directory: string): void {
  mkdirSync(directory);
  const files: Record<string, unknown> = {
    "a.json": { category: "kat-a", tools: [{ command: "git", short_description: "System kontroli wersji", detailed_description: "Długi opis git", path: "/usr/bin/git", verified: "2026-10-10", skill: "git" }, { command: "rg", short_description: "Szukaj tekstu " + "x".repeat(100) }, { nocommand: 1 }, "str", { command: "" }] },
    "b.json": { tools: [{ command: "ffmpeg9", category: "wideo", short_description: null }, { command: "git", category: "dup" }] },
    "c.json": [1, 2],
    "d.json": "junk",
    ".hidden.json": { tools: [{ command: "hidden" }] },
    "e.txt": "x",
    "f.json": { category: 5, tools: [{ command: "num" }] },
    "g.json": { category: "kat-a", tools: [{ command: "zsh", short_description: "ZSH Shell" }] },
  };
  for (const [name, value] of Object.entries(files)) writeFileSync(join(directory, name), name === "e.txt" || name === "d.json" ? (value as string) : JSON.stringify(value));
  writeFileSync(join(directory, "bad.json"), Buffer.from([0xff, 0xfe]));
  mkdirSync(join(directory, "dir.json"));
}

class AgentError extends Error {
  override name = "AgentError";
}

function walk(directory: string, root: string, files: Record<string, string>): void {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) {
      if (path !== join(root, "registry")) walk(path, root, files);
      continue;
    }
    if (!item.isDirectory() && item.name !== "rates.json") {
      const raw = readFileSync(path);
      const content = item.name.endsWith(".gz") && raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
      files[path.slice(root.length + 1)] = content.toString("base64");
    }
  }
}

async function execute(scenario: Scenario, officialNotice: (key: string, group: string, values: Record<string, string | number>) => string): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "wm-exec-"));
  try {
    const registry = join(root, "registry");
    makeRegistry(registry);
    const session = join(root, "sess");
    const cwd = join(root, "cwd");
    mkdirSync(cwd);
    if (scenario.purge_files) {
      const directory = scenario.session_env ? join(session, "work") : cwd;
      mkdirSync(directory, { recursive: true });
      for (const name of ["dziennik-1.txt", "dziennik-2.txt.gz", "dziennik-3.log", ".dziennik-4.txt", "inny.txt"]) writeFileSync(join(directory, name), "x");
    }
    const ratesFile = join(root, "rates.json");
    writeFileSync(ratesFile, fixture.rates);
    const runs: PyValue[] = [];
    const available = new Set(scenario.which);
    const deps: ExecDeps = {
      official: officialNotice,
      env: scenario.session_env ? { DANACO_SESSION: session } : {},
      clock,
      run: (argv, timeout) => {
        const key = argv.join(" ").replaceAll(root, "{ROOT}");
        const index = (Array.from(key).length + scenario.runmode) % RUNS.length;
        const chosen = RUNS[index] as [number, string, string] | [string];
        runs.push([[...argv], timeout, index]);
        if (chosen[0] === "FNF") throw Object.assign(new Error("No such file or directory"), { code: "ENOENT" });
        if (chosen[0] === "OS") throw Object.assign(new Error("I/O error"), { code: "EIO" });
        if (chosen[0] === "PERM") throw Object.assign(new Error("Permission denied"), { code: "EACCES" });
        if (chosen[0] === "TIMEOUT") throw new ProcessTimeout(argv, timeout);
        return { returncode: chosen[0] as number, stdout: chosen[1] as string, stderr: chosen[2] as string };
      },
      which: (program) => (available.has(program) ? "/usr/bin/" + program : null),
      workingDirectory: () => cwd,
      registryDirectory: registry,
      costRatesFile: ratesFile,
      logTail: (_store, _session, count) => scenario.logs.slice(-count),
      logLimit: LOG_LIMIT,
      loadSession: () => {
        if (scenario.load_error === "os") throw Object.assign(new Error("Permission denied"), { code: "EACCES" });
        if (scenario.load_error === "value") throw new PythonValueError("bad signature");
        return {};
      },
    };
    const agentCalls: PyValue[] = [];
    const agents: BackgroundAgents = {
      listText: (s) => (agentCalls.push(["list", s]), "LIST:" + s),
      sessionAgents: (s) => (agentCalls.push(["sa", s]), scenario.agents),
      load: (s, n) => (agentCalls.push(["load", s, n]), scenario.agent_data),
      agentCost: () => (agentCalls.push(["cost"]), pyNumber(scenario.cost as unknown as PyValue)),
      previewText: (s, n) => (agentCalls.push(["preview", s, n]), `PREVIEW:${s}:${n}`),
      result: (s, n, w) => (agentCalls.push(["result", s, n, w]), scenario.agent_data),
      withoutSignature: (t) => (agentCalls.push(["ws", t]), "WS(" + t + ")"),
      launch: (s, model, task) => {
        agentCalls.push(["launch", s, model, task]);
        if (scenario.launch_error) throw new AgentError("launch failed " + "ę".repeat(400));
        return scenario.agent_data;
      },
      agentDescription: (data, short, options) => (agentCalls.push(["desc", short, options?.withTask === true]), "DESC|" + pythonDumps(data, true)),
      stop: (s, n) => {
        agentCalls.push(["stop", s, n]);
        if (scenario.launch_error) throw new AgentError("stop failed");
        return scenario.agent_data;
      },
      isAgentError: (failure) => failure instanceof AgentError,
    };
    const context: ExecContext = {
      command: scenario.command,
      state: deepCopy(scenario.state),
      magazyn: {},
      session: "s1",
      ...(scenario.cwd && { cwd: join(root, "cwd2") }),
      catalog,
      gateView: (alias) => "GATE:" + alias,
      costText: () => "COST TEXT\n",
      agentsModule: () => (scenario.agents_ok ? agents : null),
      agentMessage: (n, t) => `MSG:${n}:${t}`,
    };
    const result: PyDict = {};
    try {
      if (scenario.mode === "run") result["ret"] = await run(scenario.id, scenario.arg, context, deps);
      else {
        const state = deepCopy(scenario.state);
        result["ret"] = applyFlag(state, scenario.id, scenario.arg, scenario.command, deps) as unknown as PyValue;
        result["state"] = state;
      }
    } catch (failure) {
      result["error"] = isOsError(failure) ? osErrorName(failure) : (failure as Error).name;
    }
    result["runs"] = runs;
    result["agents"] = agentCalls;
    const files: Record<string, string> = {};
    walk(root, root, files);
    result["files"] = files;
    return pythonDumps(result, true).replaceAll(root, "{ROOT}");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("view and flag commands match the original for every table entry with generated arguments", async () => {
  const bad: string[] = [];
  for (const [index, scenario] of fixture.scenarios.entries()) {
    const actual = await execute(scenario, (key, group, values) => `OFF:${key}|${group}|${pythonDumps(Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)])), true)}`);
    if (actual !== scenario.expected) bad.push(`#${index} ${scenario.id} ${scenario.mode} ${JSON.stringify(scenario.arg)}\n  ${actual.slice(0, 700)}\n  ${scenario.expected.slice(0, 700)}`);
  }
  expect(bad.slice(0, 3)).toEqual([]);
});
