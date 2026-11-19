// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { describe, expect, test } from "bun:test";
import { pythonJson } from "../../../src/shared/python-json.ts";
import {
  bindDiskGuard,
  diskGuardHook,
  evaluate,
  evaluateFileWrite,
  parseMountinfo,
} from "../../../src/hooks/danaco/guards/disk-guard.ts";
import type { Mount } from "../../../src/hooks/danaco/guards/disk-guard.ts";
import { ENV, label, loadFixture, messages, mockSystem } from "./guard-fixtures.ts";

interface Fixture {
  mounts: Mount[];
  mountinfo: Record<string, string>;
  evaluate: { cwd: string; command: string; expected: [string, string] | null }[];
  fileWrite: { cwd: string; path: string; expected: [string, string] | null }[];
  inactive: [string, string] | null;
  hook: { event: unknown; stdout: string; mountinfo?: string }[];
}

const fixture = loadFixture<Fixture>("disk-guard");
const system = mockSystem(fixture.mountinfo);
const mountinfoPath = Object.keys(fixture.mountinfo)[0] ?? "";

describe("system disk evaluation matches the server guard", () => {
  for (const item of fixture.evaluate) {
    test(`evaluates ${label(item.command)} in ${item.cwd} with the same decision and reason`, () => {
      expect(evaluate(item.command, { messages, env: ENV, system, cwd: item.cwd, mounts: fixture.mounts })).toEqual(item.expected);
    });
  }
  for (const item of fixture.fileWrite) {
    test(`evaluates writing the file ${item.path} with the same decision and reason`, () => {
      expect(evaluateFileWrite(item.path, { messages, env: ENV, system, cwd: item.cwd, mounts: fixture.mounts })).toEqual(item.expected);
    });
  }
});

test("the system disk guard stays silent without a separate data disk", () => {
  const context = { messages, env: ENV, system, cwd: "/root", mounts: [["/", "9:3"]] as Mount[] };
  expect(evaluate("git clone https://x/y.git", context)).toEqual(fixture.inactive);
});

describe("system disk hook output matches the server guard", () => {
  for (const item of fixture.hook) {
    const mountinfo = item.mountinfo ?? mountinfoPath;
    test(`prints the same hook output for the event ${label(item.event)} with the mount table ${mountinfo}`, () => {
      const run = diskGuardHook(item.event, { messages, env: { ...ENV, DANACO_WORK_MOUNTINFO: mountinfo }, system });
      expect(run.exitCode).toBe(0);
      expect(run.output === undefined ? "" : pythonJson(run.output)).toBe(item.stdout);
    });
  }
});

test("the mount table parser decodes octal escapes and skips short lines", () => {
  expect(parseMountinfo("1 2 9:5 / /srv/a\\040b rw\nshort\n")).toEqual([["/srv/a b", "9:5"]]);
});

test("the bound system disk guard reads the mount table once and evaluates in the given directory", () => {
  let reads = 0;
  const counting = {
    ...system,
    readText: (path: string) => {
      reads += 1;
      return system.readText(path);
    },
  };
  const bound = bindDiskGuard({ messages, env: { ...ENV, DANACO_WORK_MOUNTINFO: mountinfoPath }, system: counting });
  const item = fixture.evaluate.find((entry) => entry.expected !== null);
  expect(bound.evaluate(item?.command ?? "", item?.cwd ?? "")).toEqual(item?.expected ?? null);
  expect(bound.evaluate(item?.command ?? "", item?.cwd ?? "")).toEqual(item?.expected ?? null);
  expect(reads).toBe(1);
});
