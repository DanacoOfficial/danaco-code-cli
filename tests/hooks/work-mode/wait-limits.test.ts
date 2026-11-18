// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { danacoMessages } from "../../../src/hooks/danaco/messages-source.ts";
import { checkWait, limitsWaiting, toNumber, waitLimits } from "../../../src/hooks/danaco/work-mode/wait-limits.ts";
import type { WaitDeps, WaitRules } from "../../../src/hooks/danaco/work-mode/wait-limits.ts";

type Outcome = { ok?: unknown; err?: string };

const fixture = JSON.parse(gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "wait-limits-original.json.gz"))).toString("utf8")) as {
  files: Record<string, string>;
  wl_files: string[];
  wl_envs: Record<string, string>[];
  wait_cases: [string, unknown][];
  limits: Record<string, Outcome>;
  checks: Record<string, Outcome>;
};

const root = mkdtempSync(join(tmpdir(), "wm-wait-"));
mkdirSync(join(root, "f"));
for (const [name, hex] of Object.entries(fixture.files)) writeFileSync(join(root, "f", name), Buffer.from(hex, "hex"));
const file = (name: string): string => join(root, "f", name);

const rules: WaitRules = {
  commands: (command) => command.split(";").map((segment) => segment.split(/\s+/).filter(Boolean)).filter((tokens) => tokens.length > 0).map((tokens) => [tokens, 0, 0] as const),
  name: (argv) => argv[0] as string,
  sleepSeconds: (args) => toNumber(args[0]) ?? 0,
  tooLargeToAnalyse: (command) => Array.from(command).length > 200,
  inBackground: (command) => command.trimEnd().endsWith("&"),
};
const notice = { messages: danacoMessages(), modernize: (text: string) => text };
const deps = (env: Record<string, string>, limitsFile: string): WaitDeps => ({ notice, rules, env, limitsFile });

function outcome(fn: () => unknown): Outcome {
  try {
    return { ok: fn() };
  } catch (failure) {
    return { err: (failure as Error).name };
  }
}

afterAll(() => rmSync(root, { recursive: true, force: true }));

function limitsOf(fileName: string, envIndex: number): Outcome {
  return outcome(() => waitLimits(deps(fixture.wl_envs[envIndex] as Record<string, string>, file(fileName)), file(fileName)));
}

test("without a data file or account variables every threshold defaults to five", () => {
  expect(limitsOf("missing.json", 0)).toEqual(fixture.limits["missing.json|0"] as Outcome);
  expect((fixture.limits["missing.json|0"] as Outcome).ok).toEqual({ bash_timeout_ms: 5000, agent_result_wait_s: 5, sleep_s: 5 });
});

test("thresholds from the data file are taken only when they are positive numbers", () => {
  for (const name of ["wl_ok.json", "wl_partial.json", "wl_zero.json"]) expect(limitsOf(name, 0)).toEqual(fixture.limits[`${name}|0`] as Outcome);
  expect((fixture.limits["wl_ok.json|0"] as Outcome).ok).toEqual({ bash_timeout_ms: 8000, agent_result_wait_s: 9, sleep_s: 7.5 });
});

test("an invalid or non-object data file falls back to the default thresholds", () => {
  for (const name of ["wl_bad.json", "wl_list.json"]) expect(limitsOf(name, 0)).toEqual(fixture.limits[`${name}|0`] as Outcome);
});

test("account variables override file thresholds only inside the allowed range and when the group is switched on", () => {
  for (const name of fixture.wl_files) {
    for (let index = 1; index < fixture.wl_envs.length; index++) expect(limitsOf(name, index)).toEqual(fixture.limits[`${name}|${index}`] as Outcome);
  }
  expect(limitsWaiting({})).toEqual({});
  expect(limitsWaiting(fixture.wl_envs[1] as Record<string, string>)).toEqual({ bash_timeout_ms: 9000, agent_result_wait_s: 30, sleep_s: 12 });
});

test("every checked tool call is denied or allowed exactly like the original", () => {
  fixture.wait_cases.forEach(([tool, input], caseIndex) => {
    for (const [name, envIndex] of [["missing.json", 0], ["wl_ok.json", 0], ["missing.json", 1], ["wl_partial.json", 2]] as const) {
      const key = `${caseIndex}|${name}|${envIndex}`;
      const received = outcome(() => checkWait(deps(fixture.wl_envs[envIndex] as Record<string, string>, file(name)), tool, input, file(name)));
      expect({ key, received }).toEqual({ key, received: fixture.checks[key] as Outcome });
    }
  });
});

test("a foreground command with a timeout above the threshold is denied with the limit in the message", () => {
  const denied = checkWait(deps({}, file("missing.json")), "Bash", { command: "ls", timeout: 6000 });
  expect(denied?.[0]).toBe("deny");
  expect(denied?.[1]).toContain("6000 ms");
});

test("background commands, short sleeps and unrelated tools are allowed", () => {
  const allowed = deps({}, file("missing.json"));
  expect(checkWait(allowed, "Bash", { command: "sleep 30 &", timeout: 99999, run_in_background: true })).toBeNull();
  expect(checkWait(allowed, "Bash", { command: "sleep 3" })).toBeNull();
  expect(checkWait(allowed, "Read", { timeout: 99999 })).toBeNull();
  expect(checkWait(allowed, "Bash", [])).toBeNull();
});

test("numbers are parsed like Python float for numbers, strings and booleans but not for containers", () => {
  expect([toNumber(5), toNumber("6000"), toNumber(" 1_0 "), toNumber("1e1"), toNumber(true), toNumber("abc"), toNumber(null), toNumber([1])]).toEqual([5, 6000, 10, 10, 1, null, null, null]);
  expect(toNumber("inf")).toBe(Number.POSITIVE_INFINITY);
  expect(Number.isNaN(toNumber("nan") as number)).toBe(true);
});
