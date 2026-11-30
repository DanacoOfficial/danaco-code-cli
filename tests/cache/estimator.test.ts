// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy estymatora tokenów: szacowanie i kalibracja.

import { expect, test } from "bun:test";
import { createEstimator } from "../../src/cache/estimator.ts";

test("estimator: estimates tokens from character count", () => {
  const estimator = createEstimator(4, 0.3);
  expect(estimator.estimate("")).toBe(0);
  expect(estimator.estimate("abcd")).toBe(1);
  expect(estimator.estimate("a".repeat(100))).toBe(25);
});

test("estimator: calibration moves the ratio toward the observation", () => {
  const estimator = createEstimator(4, 0.5);
  estimator.calibrate(100, 50);
  expect(estimator.charsPerToken()).toBe(6);
  estimator.calibrate(0, 10);
  expect(estimator.charsPerToken()).toBe(6);
});

test("estimator: calibration is clamped to the allowed range", () => {
  const estimator = createEstimator(4, 1);
  estimator.calibrate(1000, 1);
  expect(estimator.charsPerToken()).toBe(16);
  estimator.calibrate(1, 1000);
  expect(estimator.charsPerToken()).toBe(1);
});
