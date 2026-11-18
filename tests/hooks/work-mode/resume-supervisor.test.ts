// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
process.env["TZ"] = "UTC";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { isOsError, osErrorName } from "../../../src/hooks/danaco/work-mode/python-io.ts";
import * as resume from "../../../src/hooks/danaco/work-mode/resume.ts";
import type { ResumeDeps } from "../../../src/hooks/danaco/work-mode/resume.ts";
import * as supervisor from "../../../src/hooks/danaco/work-mode/supervisor-default.ts";
import type { SupervisorDefaultDeps } from "../../../src/hooks/danaco/work-mode/supervisor-default.ts";
import { deepCopy, isPyDict, parsePythonJson, pythonDumps } from "../../../src/hooks/danaco/work-mode/python-value.ts";
import type { PyDict, PyValue } from "../../../src/hooks/danaco/work-mode/python-value.ts";

interface ResumeCase {
  fn: string;
  file: string | null;
  state: PyDict;
  env: Record<string, string>;
  cwd: string;
  has_dir: boolean;
  args: PyValue[];
  expected: string;
}
interface SupervisorCase {
  fn: string;
  env: Record<string, string>;
  state: PyDict;
  mail: PyDict;
  oserror: boolean;
  now: number;
  arg: string | null;
  accept: boolean;
  expected: string;
}

const fixture = parsePythonJson(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "resume-supervisor.json.gz"))).toString("utf8")) as unknown as {
  resume: ResumeCase[];
  supervisor: SupervisorCase[];
};

const messages = {
  text: (key: string, params: Record<string, unknown> = {}) =>
    `TXT:${key}${pythonDumps(Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)])), true)}`,
  transformPairs: () => {},
};
const notice = {
  messages: {
    text: (key: string, params: Record<string, unknown> = {}) => `R:${key}|${pythonDumps(Object.fromEntries(Object.entries(params).map(([name, value]) => [name, String(value)])), true)}`,
    transformPairs: () => {},
  },
  modernize: (text: string) => text,
};
const clock = { now: () => 1763467200500, monotonicNow: () => 0, setTimeout: () => () => {} };

function runResume(scenario: ResumeCase): string {
  const root = mkdtempSync(join(tmpdir(), "wm-resume-"));
  const previous = process.cwd();
  process.chdir(root);
  try {
    const directory = join(root, "sess");
    mkdirSync(directory);
    if (scenario.file !== null) writeFileSync(join(directory, "resume.json"), scenario.file.startsWith("b64:") ? Buffer.from(scenario.file.slice(4), "base64") : Buffer.from(scenario.file, "utf8"));
    const deps: ResumeDeps = {
      messages: messages as never, sessionDir: () => (scenario.has_dir ? directory : ""), clock, env: scenario.env, pid: 4242, userName: () => "tester",
    };
    const state = deepCopy(scenario.state);
    const result: PyDict = {};
    const [argument] = scenario.args;
    try {
      const run: Record<string, () => unknown> = {
        refresh: () => resume.refresh(state, "abc", scenario.cwd, argument as boolean | null, deps),
        enable: () => resume.enable(state, "abc", scenario.cwd, deps),
        disable: () => resume.disable(state, "abc", scenario.cwd, deps),
        enabled: () => resume.enabled(state),
        issue: () => resume.issue("abc", deps),
        is_issue: () => resume.isIssue("abc", argument as string | null, deps),
        resolve: () => resume.resolve("abc", argument as boolean, deps),
        read: () => resume.read("abc", deps),
        fields: () => resume.fieldsHook(state, "abc", scenario.cwd, deps),
      };
      result["ret"] = (run[scenario.fn] as () => unknown)() as PyValue;
    } catch (failure) {
      result["error"] = isOsError(failure) ? osErrorName(failure) : (failure as Error).name;
    }
    result["state"] = state;
    const file = join(directory, "resume.json");
    if (existsSync(file)) {
      result["file"] = readFileSync(file).toString("base64");
      result["mode"] = "0o" + (statSync(file).mode & 0o777).toString(8);
    } else result["file"] = null;
    result["left"] = readdirSync(directory).sort();
    return pythonDumps(result, true).replaceAll(root, "{ROOT}");
  } finally {
    process.chdir(previous);
    rmSync(root, { recursive: true, force: true });
  }
}

function runSupervisor(scenario: SupervisorCase): string {
  const mailbox = { data: deepCopy(scenario.mail), saved: undefined as PyDict | undefined };
  const deps: SupervisorDefaultDeps = {
    messages: messages as never,
    notice: notice as never,
    env: scenario.env,
    clock,
    mailbox: {
      load: () => {
        if (scenario.oserror) throw Object.assign(new Error("x"), { code: "EIO" });
        return deepCopy(mailbox.data);
      },
      change: (_store, _session, mutate) => {
        try {
          return mutate(mailbox.data);
        } finally {
          mailbox.saved = deepCopy(mailbox.data);
        }
      },
    },
  };
  const state = deepCopy(scenario.state);
  const result: PyDict = {};
  try {
    const run: Record<string, () => unknown> = {
      minutes: () => supervisor.minutesDefault(scenario.env),
      should: () => supervisor.shouldEnable(state, deps, scenario.now),
      issue: () => supervisor.issue(state),
      takeover: () => supervisor.takeOver({}, "s", state, deps),
      is_issue: () => supervisor.isIssue(state, scenario.arg),
      resolve: () => supervisor.resolve(state, scenario.accept, scenario.arg, deps),
    };
    result["ret"] = (run[scenario.fn] as () => unknown)() as PyValue;
  } catch (failure) {
    result["error"] = (failure as Error).name;
  }
  result["state"] = state;
  result["saved"] = mailbox.saved === undefined ? null : mailbox.saved;
  result["mail"] = mailbox.data;
  return pythonDumps(result, true);
}

test("resume file handling matches the original for generated files, states and environments", () => {
  const bad: string[] = [];
  fixture.resume.forEach((scenario, index) => {
    const actual = runResume(scenario);
    if (actual !== scenario.expected) bad.push(`#${index} ${scenario.fn}\n  ${actual.slice(0, 500)}\n  ${scenario.expected.slice(0, 500)}`);
  });
  expect(bad.slice(0, 3)).toEqual([]);
  expect(isPyDict(fixture)).toBe(true);
});

test("default supervision and escalation match the original for generated states and mailboxes", () => {
  const bad: string[] = [];
  fixture.supervisor.forEach((scenario, index) => {
    const actual = runSupervisor(scenario);
    if (actual !== scenario.expected) bad.push(`#${index} ${scenario.fn}\n  ${actual.slice(0, 500)}\n  ${scenario.expected.slice(0, 500)}`);
  });
  expect(bad.slice(0, 3)).toEqual([]);
});
