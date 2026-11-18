// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { PyValueError } from "../../../src/hooks/danaco/gate/python.ts";
import * as adhoc from "../../../src/hooks/danaco/work-mode/adhoc-verify.ts";
import * as autopilot from "../../../src/hooks/danaco/work-mode/autopilot.ts";
import * as channel from "../../../src/hooks/danaco/work-mode/subagent-channel.ts";
import * as verifier from "../../../src/hooks/danaco/work-mode/verifier.ts";
import { parsePythonJson, pyFloat, pyNumber, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";

type Loose = Record<string, any>;

interface Scenario {
  id: number;
  op: string;
  name: string;
  env?: Record<string, string>;
  files?: Record<string, string | Loose>;
  repo?: Loose;
  args?: Loose;
  now?: number;
}

const fixture = parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "verifier-autopilot-channel.json.gz"))).toString("utf8")) as unknown as {
  scenarios: Scenario[];
  expected: PyDict[];
};

const HEX = "0123456789abcdef0123456789abcdef";
const PID = 4242;
const BASE_NOW_MS = 1763467200500;
const root = mkdtempSync(join(tmpdir(), "wm-small-"));
const saved: Record<string, string | undefined> = {};
let previousUmask = 0;

beforeAll(() => {
  for (const [name, value] of Object.entries({ LC_ALL: "C", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" })) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  previousUmask = process.umask(0o022);
});

afterAll(() => {
  process.umask(previousUmask);
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  rmSync(root, { recursive: true, force: true });
});

function material(value: string | Loose): Buffer {
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (value["repeat"]) return Buffer.from((value["repeat"][0] as string).repeat(value["repeat"][1] as number), "utf8");
  return Buffer.from(value["b64"] as string, "base64");
}

function substitute(value: any, paths: Record<string, string>): any {
  if (typeof value === "string") return Object.entries(paths).reduce((text, [key, path]) => text.replaceAll("{" + key + "}", path), value);
  if (Array.isArray(value)) return value.map((item) => substitute(item, paths));
  if (value && typeof value === "object" && !(value instanceof Number) && value.constructor === Object) {
    const result: Loose = {};
    for (const [key, item] of Object.entries(value)) result[key] = substitute(item, paths);
    return result;
  }
  return value;
}

function git(repo: string, ...args: string[]): void {
  const env = { PATH: process.env["PATH"] ?? "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", HOME: repo };
  const result = spawnSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-C", repo, ...args], { env });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
}

function buildRepo(repo: string, spec: Loose): void {
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  const place = (entries: Record<string, string | Loose> | undefined): void => {
    for (const [name, content] of Object.entries(entries ?? {})) {
      const path = join(repo, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, material(content));
    }
  };
  place(spec["files"]);
  if (Object.keys(spec["files"] ?? {}).length > 0) {
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", "x");
  }
  place(spec["modify"]);
  place(spec["untracked"]);
}

function snapshot(directory: string): PyDict {
  const tree: PyDict = {};
  const walk = (current: string): void => {
    const entries = readdirSync(current, { withFileTypes: true });
    for (const entry of entries.filter((item) => !item.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(current, entry.name);
      const data = readFileSync(path);
      const text = data.toString("utf8");
      const content: PyValue = Buffer.from(text, "utf8").equals(data) ? text : { b64: data.toString("base64") };
      Object.defineProperty(tree, path.slice(directory.length + 1), {
        value: { mode: "0o" + (statSync(path).mode & 0o777).toString(8), content },
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) walk(join(current, entry.name));
  };
  walk(directory);
  return tree;
}

function number(value: unknown): number | undefined {
  return value === undefined ? undefined : pyNumber(value);
}

function parse(text: string | undefined): PyDict | null {
  return text === undefined ? null : (parsePythonJson(text) as PyDict | null);
}

function pythonError(name: string, message: string): Error {
  return name === "ValueError" ? new PyValueError(message) : Object.assign(new Error(message), { name });
}

function operate(scenario: Scenario, paths: Record<string, string>): PyValue {
  const a = substitute(scenario.args ?? {}, paths) as Loose;
  const env = substitute(scenario.env ?? {}, paths) as Record<string, string>;
  let nowMs = scenario.now === undefined ? BASE_NOW_MS : Math.round(scenario.now * 1000);
  const clock = { now: () => nowMs, monotonicNow: () => 0, setTimeout: () => () => {} };
  const messages = danacoMessages();
  const calls: PyValue[] = [];
  let answer: PyValue = null;
  let raised: string[] | null = null;
  const goals: Record<string, string> = a["goals"] ?? {};
  let sleeps = 0;
  const waitPath = join(paths["S"] as string, `dorazna-${a["session"]}-${a["id"]}.json`);
  const adhocDeps = (): adhoc.AdhocDeps => ({
    messages,
    clock,
    pid: PID,
    newId: () => HEX,
    sleep: (milliseconds) => {
      nowMs += milliseconds;
      sleeps += 1;
      if (a["appear_after"] === sleeps) writeFileSync(waitPath, "{}");
    },
    ports: {
      configuration: () => {
        calls.push(["configuration"]);
        return { model_domyslny: "x", modele: { "opus-5-5": "OPUS" } };
      },
      modelVerifier: (name) => {
        calls.push(["model_verifier", name]);
        return "model:" + name;
      },
      callVerifier: (prompt, model) => {
        calls.push(["call_verifier", prompt, model]);
        if (raised) throw pythonError(raised[0] as string, raised[1] as string);
        return answer as PyDict;
      },
      readGoal: (session) => goals[session] ?? "",
    },
  });
  const verifierDeps: verifier.VerifierDeps = { clock, pid: PID, newId: () => HEX };
  const autopilotDeps: autopilot.AutopilotDeps = { messages, env, codeDirectory: paths["C"] as string, clock };
  const route = (key: string, params: Record<string, string | number> = {}): string =>
    `R[${key}|${Object.keys(params)
      .sort()
      .map((name) => `${name}=${params[name]}`)
      .join(",")}]`;
  const channelDeps: channel.ChannelDeps = { env, route };
  const state = paths["S"] as string;
  switch (scenario.op) {
    case "v.env":
      return { process: verifier.processVerifier(env), detached: verifier.modeDetached(env), dead: pyFloat(verifier.deadAfterSeconds(env)) };
    case "v.attempts":
      return verifier.attemptsNumber(parse(a["config"]) as PyDict);
    case "v.path":
      return verifier.verdictPath(a["dir"], a["session"], a["id"]);
    case "v.new": {
      const { points, attempt, scope, kind } = a;
      return verifier.newVerification(verifierDeps, points, attempt, scope, kind);
    }
    case "v.write":
      verifier.writeVerdict(join(state, a["name"]), parse(a["payload"]) as PyDict, PID);
      return null;
    case "v.load":
      return verifier.loadVerdict(join(state, a["name"]));
    case "v.remove":
      verifier.removeVerdict(join(state, a["name"]));
      return null;
    case "v.deadline":
      return pyFloat(verifier.deadlineSeconds(parse(a["verification"]) as PyDict, parse(a["config"]) as PyDict));
    case "v.expired":
      return verifier.expired(clock, parse(a["verification"]) as PyDict, parse(a["config"]) as PyDict, number(a["now"]));
    case "v.results":
      return [...verifier.resultsWithVerdict(parse(a["verdict"]) as PyDict).entries()].map(([key, value]) => [String(key), value]);
    case "a.collect":
      return adhoc.collectChanges(adhocDeps(), a["cwd"]);
    case "a.prepare": {
      const copy = parse(a["state"]) as PyDict;
      const task = adhoc.prepare(adhocDeps(), copy, a["session"], a["argument"], a["cwd"]);
      return { task, state: copy };
    }
    case "a.execute": {
      answer = parse(a["answer"]);
      raised = a["raise"] ?? null;
      const result = adhoc.execute(adhocDeps(), parse(a["task"]) as PyDict, state, a["session"]);
      return { result, calls: calls as PyValue[] };
    }
    case "a.text":
      return adhoc.resultText(adhocDeps(), parse(a["result"]) as PyDict);
    case "a.receive": {
      const copy = parse(a["state"]) as PyDict;
      const text = adhoc.receive(adhocDeps(), copy, state, a["session"]);
      return { text, state: copy };
    }
    case "a.wait": {
      const returned = adhoc.wait(adhocDeps(), state, a["session"], a["id"], number(a["limit"]) as number);
      return { returned, sleeps, now: pyFloat(nowMs / 1000) };
    }
    case "p.config":
      return autopilot.configuration(autopilotDeps);
    case "p.root":
      return autopilot.rootRepository(a["cwd"]);
    case "p.expand": {
      const [pairs, notes] = autopilot.expand(autopilotDeps, a["argument"], a["cwd"], parse(a["settings"]) ?? undefined);
      return { pairs, notes };
    }
    case "p.state": {
      const copy = parse(a["state"]) as PyDict;
      autopilot.setState(autopilotDeps, copy, parse(a["settings"]) ?? undefined);
      return copy;
    }
    case "p.due":
      return autopilot.periodicReportDue(clock, parse(a["state"]) as PyDict, number(a["now"]));
    case "p.report":
      return autopilot.writeReportPeriodic(autopilotDeps, a["dir"], a["text"]);
    case "p.row":
      return autopilot.stateRow(autopilotDeps, parse(a["state"]) as PyDict);
    case "s.parse":
      return channel.parseHeader(a["prompt"]);
    case "s.judge":
      return channel.judge(env, a["prompt"], a["first"]);
    case "s.hier":
      return channel.hierarchyText(channelDeps, a["account"]);
    case "s.attest":
      return channel.attestationText(channelDeps, a["kind"], a["account"], parse(a["header"]) as Record<string, string> | null);
    default:
      throw new Error("unknown operation " + scenario.op);
  }
}

function run(scenario: Scenario): string {
  const base = join(root, `s${scenario.id}`);
  const paths = { T: base, S: join(base, "state"), D: join(base, "session"), R: join(base, "repo"), C: join(base, "code") };
  for (const key of ["S", "D", "C"] as const) mkdirSync(paths[key], { recursive: true });
  for (const [name, content] of Object.entries(scenario.files ?? {})) {
    const path = join(base, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, material(content));
  }
  if (scenario.repo) buildRepo(paths.R, scenario.repo);
  const outcome: PyDict = {};
  try {
    outcome["result"] = operate(scenario, paths);
  } catch (failure) {
    const error = failure as Error;
    outcome["exception"] = `${error.name}: ${error.message}`;
  }
  outcome["state_tree"] = snapshot(paths.S);
  outcome["session_tree"] = snapshot(paths.D);
  return pythonDumps(outcome, false, false).replaceAll(base, "<T>");
}

const GROUPS: Record<string, string> = {
  "v.": "the verifier module",
  "a.": "the ad hoc verification module",
  "p.": "the autopilot module",
  "s.": "the subagent channel module",
};

for (const [prefix, label] of Object.entries(GROUPS)) {
  const selected = fixture.scenarios.filter((scenario) => scenario.op.startsWith(prefix));
  test(`${label} gives the same results as the original on ${selected.length} scenarios`, () => {
    const mismatches: string[] = [];
    for (const scenario of selected) {
      const actual = run(scenario);
      const expected = pythonDumps(fixture.expected[scenario.id] as PyDict, false, false);
      if (actual !== expected) mismatches.push(`${scenario.id} ${scenario.name}\n  expected ${expected.slice(0, 600)}\n  actual   ${actual.slice(0, 600)}`);
    }
    expect(mismatches).toEqual([]);
  });
}

test("a verdict file is written with owner-only permissions and no temporary file remains", () => {
  const directory = mkdtempSync(join(root, "mode-"));
  const path = join(directory, "werdykt-s-1.json");
  verifier.writeVerdict(path, { ok: true }, PID);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(existsSync(`${path}.${PID}.tmp`)).toBe(false);
});

test("an environment without a channel key never certifies a sender", () => {
  expect(channel.judge({}, "[Danaco Agent | sesja S | wiadomość 1 | klucz ]", false)[0]).toBe("invalid");
});
