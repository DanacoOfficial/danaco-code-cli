// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przenoszą przypadki launchera w Pythonie dotyczące opcji wywołania: roli sesji, zmiennych
// procesu w tle, rodzaju wywołania i profilu domyślnego konta.

import { expect, test } from "bun:test";
import {
  InvocationError,
  backgroundEnvironment,
  invocationKind,
  parseInvocation,
  selectProfile,
} from "../../src/launcher/invocation.ts";

test("role and background environment options are read before the engine arguments", () => {
  const invocation = parseInvocation([
    "x",
    "--profile",
    "nexus/agent",
    "--role",
    "background",
    "--background-env",
    "DANACO_SUBAGENT=1",
    "--background-env",
    "DANACO_CODE_CLI_X=a=b",
    "--",
    "-p",
  ]);
  expect(invocation.role).toBe("background");
  expect(invocation.arguments).toEqual(["-p"]);
  expect(backgroundEnvironment(invocation.backgroundEnv)).toEqual({
    DANACO_SUBAGENT: "1",
    DANACO_CODE_CLI_X: "a=b",
  });
});

test("invalid roles and background variables are refused", () => {
  const cases = [
    ["x", "--profile", "nexus/agent", "--role", "boss"],
    ["x", "--profile", "nexus/agent", "--background-env", "DANACO_X=1"],
    ["x", "--profile", "nexus/agent", "--role", "background", "--background-env", "PATH=/x"],
    ["x", "--profile", "nexus/agent", "--role", "background", "--background-env", "HOME=/x"],
    ["x", "--profile", "nexus/agent", "--role", "background", "--background-env", "zle"],
    ["x", "--profile", "Bad/Profile"],
    ["x", "--profile"],
  ];
  for (const argv of cases) expect(() => parseInvocation(argv)).toThrow(InvocationError);
});

test("the first non-launcher token ends the launcher options", () => {
  const invocation = parseInvocation(["2.1.308", "--input-format", "stream-json"]);
  expect(invocation.arguments).toEqual(["--input-format", "stream-json"]);
  expect(invocationKind(invocation)).toBe("application");
  expect(invocationKind(parseInvocation(["danaco-code"]))).toBe("terminal");
  expect(invocationKind(parseInvocation(["x", "--profile", "a/b"]))).toBe("service");
});

test("an account without a profile option uses its default profile or is refused", () => {
  const plain = parseInvocation(["danaco-code"]);
  expect(selectProfile(plain, "danaco-official")).toBe("danaco-official/danaco-official");
  expect(() => selectProfile(plain, "guest")).toThrow("requires the --profile option");
  expect(selectProfile(parseInvocation(["x", "--profile", "a/b"]), "guest")).toBe("a/b");
});
