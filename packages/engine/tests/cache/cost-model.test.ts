// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/cost-model.test.ts
// Responsibility:   Testy modelu kosztu cache.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { costModelFor, createCostModel } from "@danaco-code-cli/engine/cache/cost-model.ts";
import { resolveCacheKeys } from "@danaco-code-cli/engine/cache/keys.ts";

const model = createCostModel({ read: 0.1, write5m: 1.25, write1h: 2 });

test("cost-model: write cost per TTL and saving per read", () => {
  expect(model.writeCost(1000, "5m")).toBe(1250);
  expect(model.writeCost(1000, "1h")).toBe(2000);
  expect(model.savingPerRead(1000)).toBe(900);
});

test("cost-model: the model of the cache keys uses the configured multipliers", () => {
  const keyed = costModelFor(resolveCacheKeys({ DANACO_CODE_CLI_CACHE_WRITE_1H_MULTIPLIER: "3" }));
  expect(keyed.writeCost(1000, "1h")).toBe(3000);
  expect(keyed.writeCost(1000, "5m")).toBe(1250);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
