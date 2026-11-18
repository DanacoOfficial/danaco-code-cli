// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { createCostModel } from "./cost-model.ts";
import { chooseTtl } from "./ttl.ts";

const cost = createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 });

test("czeste odczyty w krotkim oknie wybieraja 5m", () => {
  const choice = chooseTtl(1000, cost, { ttlShort: "5m", ttlLong: "1h", readsInShort: 3, readsInLong: 3 });
  expect(choice.ttl).toBe("5m");
});

test("odczyty rozlozone w godzinie wybieraja 1h", () => {
  const choice = chooseTtl(1000, cost, { ttlShort: "5m", ttlLong: "1h", readsInShort: 0, readsInLong: 4 });
  expect(choice.ttl).toBe("1h");
  expect(choice.longValue).toBeGreaterThan(choice.shortValue);
});

test("brak odczytow zostawia tanszy zapis 5m", () => {
  expect(chooseTtl(1000, cost, { ttlShort: "5m", ttlLong: "1h", readsInShort: 0, readsInLong: 0 }).ttl).toBe("5m");
});
