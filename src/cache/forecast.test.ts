// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { createForecast } from "./forecast.ts";

test("bez obserwacji prognoza jest nieskonczona, odczytow zero", () => {
  const forecast = createForecast(0.5);
  expect(forecast.nextGapSeconds()).toBe(Number.POSITIVE_INFINITY);
  expect(forecast.expectedReads(3600)).toBe(0);
});

test("EWMA odstepow i liczba odczytow w oknie", () => {
  const forecast = createForecast(0.5);
  forecast.observe(0);
  forecast.observe(60000);
  expect(forecast.nextGapSeconds()).toBe(60);
  forecast.observe(180000);
  expect(forecast.nextGapSeconds()).toBe(90);
  expect(forecast.expectedReads(300)).toBe(3);
  expect(forecast.samples()).toBe(3);
});
