// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/prefix.test.ts
// Responsibility:   Testy skrótów bloków i łańcucha prefiksów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { blockHash, createHasher, prefixChain } from "@danaco-code-cli/engine/cache/prefix.ts";
import type { Block } from "@danaco-code-cli/engine/cache/block.ts";

const hasher = createHasher("sha256");

function block(id: string, text: string, tokens: number): Block {
  return { id, kind: "turn", tokens, hash: blockHash(hasher, "turn", text), segment: "T2", pinned: false, age: 0 };
}

test("prefix: block hash is deterministic and depends on kind", () => {
  expect(blockHash(hasher, "turn", "abc")).toBe(blockHash(hasher, "turn", "abc"));
  expect(blockHash(hasher, "turn", "abc")).not.toBe(blockHash(hasher, "tool", "abc"));
});

test("prefix: chain accumulates tokens and diverges from the edited block onward", () => {
  const a = prefixChain(hasher, [block("1", "x", 10), block("2", "y", 20), block("3", "z", 30)]);
  const b = prefixChain(hasher, [block("1", "x", 10), block("2", "Y", 20), block("3", "z", 30)]);
  expect(a[2]?.tokens).toBe(60);
  expect(a[0]?.prefixHash).toBe(b[0]?.prefixHash);
  expect(a[1]?.prefixHash).not.toBe(b[1]?.prefixHash);
  expect(a[2]?.prefixHash).not.toBe(b[2]?.prefixHash);
});

test("prefix: blake2b256 option yields a different digest than sha256", () => {
  const other = createHasher("blake2b256");
  expect(other.hash("abc")).not.toBe(hasher.hash("abc"));
  expect(other.hash("abc").length).toBe(64);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
