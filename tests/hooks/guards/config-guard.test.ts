// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { describe, expect, test } from "bun:test";
import {
  bindConfigGuard,
  evaluate,
  evaluateCommand,
  evaluatePassword,
  variantsAfterExpansion,
} from "../../../src/hooks/danaco/guards/config-guard.ts";
import { ENV, label, loadFixture, messages } from "./guard-fixtures.ts";

interface Fixture {
  commands: { command: string; expected: string | null }[];
  password: { tool: string; input: Record<string, unknown>; expected: string | null }[];
  evaluate: { tool: string; input: Record<string, unknown>; cwd: string; expected: string | null }[];
}

const fixture = loadFixture<Fixture>("config-guard");
const context = { messages, env: ENV };

describe("protected file evaluation matches the server guard", () => {
  for (const item of fixture.commands) {
    test(`evaluates ${label(item.command)} with the same reason`, () => {
      expect(evaluateCommand(item.command, context)).toBe(item.expected);
    });
  }
});

describe("password protection matches the server guard", () => {
  for (const item of fixture.password) {
    test(`evaluates the password action of ${item.tool} on ${label(item.input)} with the same reason`, () => {
      expect(evaluatePassword(item.tool, item.input, context)).toBe(item.expected);
    });
  }
});

describe("server configuration protection matches the server guard", () => {
  for (const item of fixture.evaluate) {
    test(`evaluates ${item.tool} with ${label(item.input)} in ${item.cwd || "no directory"} with the same reason`, () => {
      expect(evaluate(item.tool, item.input, context, item.cwd)).toBe(item.expected);
    });
  }
});

test("variable expansion produces one variant per loop word and keeps unknown variables", () => {
  expect(variantsAfterExpansion("for f in a b; do cp x $f; done", {})).toEqual([
    "for f in a b; do cp x a; done",
    "for f in a b; do cp x b; done",
  ]);
  expect(variantsAfterExpansion("cp a $NIEZNANE/b", {})).toEqual(["cp a $NIEZNANE/b"]);
});

test("the bound configuration guard exposes the shell command of a tool call", () => {
  const bound = bindConfigGuard(context);
  expect(bound.shellCommand("Bash", { command: "ls" })).toBe("ls");
  expect(bound.writesFile("mcp__Danaco__Write")).toBe(true);
});
