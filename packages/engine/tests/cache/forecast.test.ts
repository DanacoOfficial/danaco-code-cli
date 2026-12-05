// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/cache/forecast.test.ts
// Responsibility:   Testy prognozy odstępów między żądaniami.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createForecast } from "@danaco-code-cli/engine/cache/forecast.ts";

test("forecast: without observations the gap is infinite and reads are zero", () => {
  const forecast = createForecast(0.5);
  expect(forecast.nextGapSeconds()).toBe(Number.POSITIVE_INFINITY);
  expect(forecast.expectedReads(3600)).toBe(0);
});

test("forecast: EWMA of gaps and expected reads within a window", () => {
  const forecast = createForecast(0.5);
  forecast.observe(0);
  forecast.observe(60000);
  expect(forecast.nextGapSeconds()).toBe(60);
  forecast.observe(180000);
  expect(forecast.nextGapSeconds()).toBe(90);
  expect(forecast.expectedReads(300)).toBe(3);
  expect(forecast.samples()).toBe(3);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
