// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { blockHash, createHasher, prefixChain } from "./prefix.ts";
import type { Block } from "./block.ts";

const hasher = createHasher("sha256");

function block(id: string, text: string, tokens: number): Block {
  return { id, kind: "turn", text, tokens, hash: blockHash(hasher, "turn", text), segment: "T2", pinned: false, age: 0 };
}

test("hash bloku jest deterministyczny i zalezy od rodzaju", () => {
  expect(blockHash(hasher, "turn", "abc")).toBe(blockHash(hasher, "turn", "abc"));
  expect(blockHash(hasher, "turn", "abc")).not.toBe(blockHash(hasher, "tool", "abc"));
});

test("lancuch prefiksow kumuluje tokeny i zmienia sie od miejsca edycji", () => {
  const a = prefixChain(hasher, [block("1", "x", 10), block("2", "y", 20), block("3", "z", 30)]);
  const b = prefixChain(hasher, [block("1", "x", 10), block("2", "Y", 20), block("3", "z", 30)]);
  expect(a[2]?.tokens).toBe(60);
  expect(a[0]?.prefixHash).toBe(b[0]?.prefixHash);
  expect(a[1]?.prefixHash).not.toBe(b[1]?.prefixHash);
  expect(a[2]?.prefixHash).not.toBe(b[2]?.prefixHash);
});

test("blake2b256 jako opcja daje inny skrot niz sha256", () => {
  const other = createHasher("blake2b256");
  expect(other.hash("abc")).not.toBe(hasher.hash("abc"));
  expect(other.hash("abc").length).toBe(64);
});
