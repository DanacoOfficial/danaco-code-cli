// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie guarda celu usuwania z nagraniem pierwowzoru oraz kontrola podpowiedzi o katalogu
// tymczasowym.

import { describe, expect, test } from "bun:test";
import { bindRmTargetGuard, evaluate } from "../../../src/hooks/danaco/guards/rm-target-guard.ts";
import { ENV, label, loadFixture, messages } from "./guard-fixtures.ts";

const fixture = loadFixture<{ command: string; expected: string | null }[]>("rm-target-guard");

describe("rm target guard matches the server guard", () => {
  for (const item of fixture) {
    test(`evaluates ${label(item.command)} with the same reason`, () => {
      expect(evaluate(item.command, { messages, env: ENV })).toBe(item.expected);
    });
  }
});

test("the rm target hint is omitted when the temporary directory variable is empty", () => {
  const withTmp = bindRmTargetGuard({ messages, env: ENV }).evaluate("rm -rf $X");
  const withoutTmp = bindRmTargetGuard({ messages, env: {} }).evaluate("rm -rf $X");
  expect(withTmp).toContain("/tmp/guard-tests");
  expect(withoutTmp).not.toContain("/tmp/guard-tests");
});
