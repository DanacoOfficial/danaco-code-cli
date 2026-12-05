// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/ttl.test.ts
// Responsibility:   Testy wyboru TTL z modelu kosztu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createCostModel } from "@danaco-code-cli/engine/cache/cost-model.ts";
import { chooseTtl } from "@danaco-code-cli/engine/cache/ttl.ts";

const cost = createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 });

test("ttl: frequent reads within the short window choose 5m", () => {
  const choice = chooseTtl(1000, cost, { ttlShort: "5m", ttlLong: "1h", readsInShort: 3, readsInLong: 3 });
  expect(choice.ttl).toBe("5m");
});

test("ttl: reads spread across an hour choose 1h", () => {
  const choice = chooseTtl(1000, cost, { ttlShort: "5m", ttlLong: "1h", readsInShort: 0, readsInLong: 4 });
  expect(choice.ttl).toBe("1h");
  expect(choice.longValue).toBeGreaterThan(choice.shortValue);
});

test("ttl: no expected reads keeps the cheaper 5m write", () => {
  expect(chooseTtl(1000, cost, { ttlShort: "5m", ttlLong: "1h", readsInShort: 0, readsInLong: 0 }).ttl).toBe("5m");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
