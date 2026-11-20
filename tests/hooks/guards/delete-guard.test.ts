// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { describe, expect, test } from "bun:test";
import { bindDeleteGuard, evaluate } from "../../../src/hooks/danaco/guards/delete-guard.ts";
import { label, loadFixture, messages } from "./guard-fixtures.ts";

const fixture = loadFixture<{ command: string; expected: string | null }[]>("delete-guard");

describe("delete guard matches the server guard", () => {
  for (const item of fixture) {
    test(`evaluates ${label(item.command)} with the same reason`, () => {
      expect(evaluate(item.command, { messages, env: { DANACO_PROFILE: "server" } })).toBe(item.expected);
    });
  }
});

test("the bound delete guard gives the same reason as the plain evaluation", () => {
  const item = fixture.find((entry) => entry.expected !== null);
  expect(bindDeleteGuard({ messages, env: { DANACO_PROFILE: "server" } }).evaluate(item?.command ?? "")).toBe(item?.expected ?? null);
});
