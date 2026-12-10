// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/api/tokens-command.test.ts
// Responsibility:   Implements tokens-command.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { runTokensCommand } from "../../src/api/tokens-command.ts";
import type { TokensCommandDeps } from "../../src/api/tokens-command.ts";

function harness(overrides: Partial<TokensCommandDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const counted: Array<{ model: string; text: string }> = [];
  const deps: TokensCommandDeps = {
    count: async (model, text) => {
      counted.push({ model, text });
      return text.length;
    },
    readFile: (path) => {
      if (path === "missing.md") throw new Error("ENOENT");
      return path === "old.md" ? "ab" : "abcdef";
    },
    readStdin: async () => "from stdin",
    gitShow: (ref, file) => {
      if (ref === "bad") throw new Error("unknown revision");
      return "abc" + ref + file;
    },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    ...overrides,
  };
  return { deps, out, err, counted };
}

test("count passes the file text and the model to the counting endpoint", async () => {
  const h = harness();
  expect(await runTokensCommand(["count", "--model", "m1", "danaco.md"], h.deps)).toBe(0);
  expect(h.counted).toEqual([{ model: "m1", text: "abcdef" }]);
  expect(h.out[0]).toContain("6");
  expect(h.out[0]).toContain("m1");
});

test("count reads standard input for -", async () => {
  const h = harness();
  expect(await runTokensCommand(["count", "-m", "m1", "-"], h.deps)).toBe(0);
  expect(h.counted[0]?.text).toBe("from stdin");
  expect(h.out[0]).toContain("stdin");
});

test("diff against another file prints the signed difference of the two counts", async () => {
  const h = harness();
  expect(await runTokensCommand(["diff", "--model", "m1", "danaco.md", "--against", "old.md"], h.deps)).toBe(0);
  expect(h.out[0]).toContain("before 2");
  expect(h.out[0]).toContain("after 6");
  expect(h.out[0]).toContain("+4");
});

test("diff without a source compares with HEAD and a negative difference carries its sign", async () => {
  const h = harness({ readFile: () => "a", gitShow: () => "abcdef" });
  expect(await runTokensCommand(["diff", "--model", "m1", "danaco.md"], h.deps)).toBe(0);
  expect(h.out[0]).toContain("difference -5");
});

test("diff --from takes the earlier version from the given git revision", async () => {
  const seen: string[] = [];
  const h = harness({
    gitShow: (ref, file) => {
      seen.push(ref + ":" + file);
      return "x";
    },
  });
  expect(await runTokensCommand(["diff", "--model", "m1", "danaco.md", "--from", "v1.0"], h.deps)).toBe(0);
  expect(seen).toEqual(["v1.0:danaco.md"]);
});

test("a missing model, bad flags and combined sources are usage errors with exit code 2", async () => {
  const h = harness();
  expect(await runTokensCommand(["count", "danaco.md"], h.deps)).toBe(2);
  expect(await runTokensCommand(["count", "--model"], h.deps)).toBe(2);
  expect(await runTokensCommand(["count", "--model", "m1", "--bogus", "x"], h.deps)).toBe(2);
  expect(await runTokensCommand(["diff", "--model", "m1", "a", "--from", "x", "--against", "y"], h.deps)).toBe(2);
  expect(await runTokensCommand(["diff", "--model", "m1", "-"], h.deps)).toBe(2);
  expect(await runTokensCommand(["count", "--model", "m1", "a", "--from", "x"], h.deps)).toBe(2);
  expect(await runTokensCommand([], h.deps)).toBe(2);
  expect(h.counted).toHaveLength(0);
});

test("unreadable files, git failures and endpoint errors exit with code 1", async () => {
  const h = harness();
  expect(await runTokensCommand(["count", "--model", "m1", "missing.md"], h.deps)).toBe(1);
  expect(await runTokensCommand(["diff", "--model", "m1", "a.md", "--from", "bad"], h.deps)).toBe(1);
  const failing = harness({ count: async () => Promise.reject(new Error("401")) });
  expect(await runTokensCommand(["count", "--model", "m1", "a.md"], failing.deps)).toBe(1);
  expect(failing.err[0]).toContain("401");
});

test("help prints the usage and exits with 0", async () => {
  const h = harness();
  expect(await runTokensCommand(["--help"], h.deps)).toBe(0);
  expect(h.out[0]).toContain("tokens count");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
