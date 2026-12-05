// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/invalidation.test.ts
// Responsibility:   Testy wyjaśniania unieważnienia prefiksu cache.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { explainInvalidation } from "@danaco-code-cli/engine/cache/invalidation.ts";
import type { Block } from "@danaco-code-cli/engine/cache/block.ts";

function block(id: string, hash: string, tokens: number): Block {
  return { id, kind: "turn", tokens, hash, segment: "T2", pinned: false, age: 0 };
}

const base = [block("a", "h1", 10), block("b", "h2", 20), block("c", "h3", 30)];

test("invalidation: identical lists are unchanged", () => {
  const result = explainInvalidation(base, [...base]);
  expect(result.reason).toBe("unchanged");
  expect(result.lostTokens).toBe(0);
  expect(result.stablePrefixTokens).toBe(60);
});

test("invalidation: edited block is found and loss counted from that point", () => {
  const result = explainInvalidation(base, [block("a", "h1", 10), block("b", "h2x", 20), block("c", "h3", 30)]);
  expect(result.reason).toBe("edited");
  expect(result.firstChanged).toBe(1);
  expect(result.changedBlockId).toBe("b");
  expect(result.lostTokens).toBe(50);
});

test("invalidation: blocks appended after an unchanged prefix lose nothing", () => {
  const result = explainInvalidation(base, [...base, block("d", "h4", 40)]);
  expect(result.reason).toBe("appended");
  expect(result.changedBlockId).toBe("d");
  expect(result.firstChanged).toBe(3);
  expect(result.lostTokens).toBe(0);
  expect(result.stablePrefixTokens).toBe(60);
});

test("invalidation: inserted, removed and reordered blocks are classified", () => {
  expect(explainInvalidation(base, [block("a", "h1", 10), block("x", "hx", 5), ...base.slice(1)]).reason).toBe("inserted");
  expect(explainInvalidation(base, [block("a", "h1", 10), block("c", "h3", 30)]).reason).toBe("removed");
  expect(explainInvalidation(base, [block("a", "h1", 10), block("c", "h3", 30), block("b", "h2", 20)]).reason).toBe("reordered");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
