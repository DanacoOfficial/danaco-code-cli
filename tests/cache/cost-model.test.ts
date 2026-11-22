// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modelu kosztu cache.

import { expect, test } from "bun:test";
import { costModelFor, createCostModel } from "../../src/cache/cost-model.ts";
import { resolveCacheKeys } from "../../src/cache/keys.ts";

const model = createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 });

test("cost-model: write cost per TTL and saving per read", () => {
  expect(model.writeCost(1000, "5m")).toBe(1250);
  expect(model.writeCost(1000, "1h")).toBe(2000);
  expect(model.savingPerRead(1000)).toBe(900);
});

test("cost-model: the model of the cache keys uses the configured multipliers", () => {
  const keyed = costModelFor(resolveCacheKeys({ DANACO_CACHE_WRITE_1H_MULTIPLIER: "3" }));
  expect(keyed.writeCost(1000, "1h")).toBe(3000);
  expect(keyed.writeCost(1000, "5m")).toBe(1250);
});
