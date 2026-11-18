// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { createEstimator } from "./estimator.ts";

test("szacuje tokeny z liczby znakow", () => {
  const estimator = createEstimator(4, 0.3);
  expect(estimator.estimate("")).toBe(0);
  expect(estimator.estimate("abcd")).toBe(1);
  expect(estimator.estimate("a".repeat(100))).toBe(25);
});

test("kalibracja przesuwa wspolczynnik ku obserwacji", () => {
  const estimator = createEstimator(4, 0.5);
  estimator.calibrate(100, 50);
  expect(estimator.charsPerToken()).toBe(6);
  estimator.calibrate(0, 10);
  expect(estimator.charsPerToken()).toBe(6);
});

test("kalibracja jest ograniczona zakresem", () => {
  const estimator = createEstimator(4, 1);
  estimator.calibrate(1000, 1);
  expect(estimator.charsPerToken()).toBe(16);
  estimator.calibrate(1, 1000);
  expect(estimator.charsPerToken()).toBe(1);
});
