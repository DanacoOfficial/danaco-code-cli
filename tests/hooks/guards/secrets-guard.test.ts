// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie guarda sekretów z nagraniem pierwowzoru: ocena poleceń, odczyt sekretów w kodzie
// wbudowanym, wyjście hooka i tłumaczenie wzorców.

import { describe, expect, test } from "bun:test";
import { pythonJson } from "../../../src/shared/python-json.ts";
import {
  bindSecretsGuard,
  codeReadsSecret,
  evaluate,
  pyRe,
  secretsGuardHook,
  translatePattern,
} from "../../../src/hooks/danaco/guards/secrets-guard.ts";
import { ENV, label, loadFixture, messages, mockSystem } from "./guard-fixtures.ts";

interface Fixture {
  evaluate: { command: string; cwd: string; expected: [string, string] | null }[];
  code: { code: string; cwd: string; expected: string | null }[];
  hook: { event: unknown; stdout: string }[];
}

const fixture = loadFixture<Fixture>("secrets-guard");
const system = mockSystem();

describe("secrets guard evaluation matches the server guard", () => {
  for (const item of fixture.evaluate) {
    test(`evaluates ${label(item.command)} with the same decision and reason`, () => {
      expect(evaluate(item.command, { messages, env: ENV, system, cwd: item.cwd })).toEqual(item.expected);
    });
  }
});

describe("secret reading in inline code matches the server guard", () => {
  for (const item of fixture.code) {
    test(`detects the secret path in ${label(item.code)} like the server guard`, () => {
      expect(codeReadsSecret(item.code, { messages, env: ENV, system, cwd: item.cwd })).toBe(item.expected);
    });
  }
});

describe("secrets guard hook output matches the server guard", () => {
  for (const item of fixture.hook) {
    test(`prints the same hook output for the event ${label(item.event)}`, () => {
      const run = secretsGuardHook(item.event, { messages, env: ENV, system });
      expect(run.exitCode).toBe(0);
      expect(run.output === undefined ? "" : pythonJson(run.output)).toBe(item.stdout);
    });
  }
});

test("the bound secrets guard evaluates a command relative to the given working directory", () => {
  const bound = bindSecretsGuard({ messages, env: ENV, system });
  const expected = fixture.evaluate.find((item) => item.command === "cat lokalny.env");
  expect(bound.evaluate("cat lokalny.env", expected?.cwd ?? "")).toEqual(expected?.expected ?? null);
  expect(bound.secretPath("/root/.ssh/id_ed25519", "")).toBe(true);
});

test("pattern translation keeps Python whitespace, word boundaries and the final newline rule", () => {
  expect(pyRe(String.raw`^a\sb$`).test("a\x1cb\n")).toBe(true);
  expect(pyRe(String.raw`\bś\b`).test("x ś y")).toBe(true);
  expect(pyRe(String.raw`a.b`).test("a\rb")).toBe(true);
  expect(translatePattern(String.raw`[\w.-]`)).toContain("\\p{L}");
});
