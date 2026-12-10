// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/palette.test.ts
// Responsibility:   Implements palette.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { apca, contrast, deltaE, isHexColor, oklch, runPaletteCommand, splitColors, stripWs, validateOrdinal, validatePalette } from "../../src/skills/palette.ts";

const CATEGORICAL = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];

function cli(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runPaletteCommand(args, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err };
}

test("colour primitives give the reference values", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  expect(oklch("#ffffff")[0]).toBeCloseTo(1, 3);
  expect(oklch("#000000")[0]).toBeCloseTo(0, 3);
  expect(oklch("#808080")[1]).toBeLessThan(0.001);
  expect(deltaE("#2a78d6", "#2a78d6")).toBe(0);
  expect(deltaE("#ff0000", "#00ff00")).toBeGreaterThan(deltaE("#ff0000", "#ee0000"));
  expect(apca("#000000", "#ffffff")).toBeGreaterThan(100);
  expect(apca("#ffffff", "#000000")).toBeLessThan(-100);
  expect(apca("#888888", "#888888")).toBe(0);
});

test("input boundary strips unicode spaces and validates hex values", () => {
  expect(stripWs(" #2a78d6　")).toBe("#2a78d6");
  expect(splitColors(" #2a78d6 ,,  #eb6834 ,")).toEqual(["#2a78d6", "#eb6834"]);
  expect(splitColors(null)).toEqual([]);
  expect(isHexColor("#2a78d6")).toBe(true);
  expect(isHexColor("2a78d6")).toBe(true);
  expect(isHexColor("#2a78d")).toBe(false);
  expect(isHexColor("#2a78dg")).toBe(false);
});

test("a categorical palette is reported check by check", () => {
  const result = validatePalette(CATEGORICAL, { mode: "light" });
  expect(result.report.map((row) => row[0])).toEqual(["Lightness band", "Chroma floor", "CVD separation", "Normal-vision floor", "Contrast vs surface"]);
  expect(typeof result.ok).toBe("boolean");
  const gray = validatePalette(["#808080", "#7f7f7f"], { mode: "light" });
  expect(gray.ok).toBe(false);
  expect(gray.report[1]?.[1]).toBe(false);
  expect(gray.report[3]?.[1]).toBe("fail");
  const dark = validatePalette(["#ffffff", "#000000"], { mode: "dark" });
  expect(dark.report[0]?.[1]).toBe(false);
});

test("all-pairs checking is at least as strict as adjacent checking", () => {
  const adjacent = validatePalette(CATEGORICAL, { pairs: "adjacent" });
  const all = validatePalette(CATEGORICAL, { pairs: "all" });
  const worst = (r: ReturnType<typeof validatePalette>) => Number(/ΔE ([\d.]+)/.exec(r.report[3]?.[2] ?? "")?.[1]);
  expect(worst(all)).toBeLessThanOrEqual(worst(adjacent));
  expect(all.report[3]?.[2]).toContain("all-pairs");
});

test("a single colour has no pairs and the checks report n/a", () => {
  const result = validatePalette(["#2a78d6"]);
  expect(result.report[2]?.[2]).toBe("n/a");
  expect(result.report[3]?.[2]).toBe("n/a");
});

test("an ordinal ramp must be monotone, spaced, one hue and clear the surface", () => {
  const ramp = ["#c6dcf8", "#86b6ef", "#5598e7", "#256abf", "#104281"];
  const good = validateOrdinal(ramp, { mode: "light" });
  expect(good.report.map((row) => row[0])).toEqual(["Lightness monotone", "Adjacent ΔL", "Light-end contrast", "Single hue"]);
  expect(good.report[0]?.[1]).toBe(true);
  expect(good.report[3]?.[1]).toBe(true);
  const shuffled = validateOrdinal(["#86b6ef", "#104281", "#c6dcf8"], { mode: "light" });
  expect(shuffled.ok).toBe(false);
  expect(shuffled.report[0]?.[1]).toBe(false);
  const closeSteps = validateOrdinal(["#86b6ef", "#85b5ee"], { mode: "light" });
  expect(closeSteps.report[1]?.[1]).toBe(false);
  const rainbow = validateOrdinal(["#ff0000", "#00ff00", "#0000ff"], { mode: "light" });
  expect(rainbow.report[3]?.[1]).toBe(false);
  const faint = validateOrdinal(["#fafaf9", "#f5f5f4"], { mode: "light" });
  expect(faint.report[2]?.[1]).toBe(false);
});

test("the command prints the report and exits 0, 1 or 2", () => {
  const good = cli([CATEGORICAL.join(","), "--mode", "light"]);
  expect([0, 1]).toContain(good.code);
  expect(good.out[0]).toContain("Palette (light, surface #fcfcfb, categorical): 8 slots");
  expect(good.out.some((line) => line.includes("Lightness band"))).toBe(true);
  expect(cli(["#808080,#7f7f7f"]).code).toBe(1);
  const ordinal = cli(["#c6dcf8,#86b6ef,#5598e7,#256abf,#104281", "--ordinal"]);
  expect(ordinal.out[0]).toContain("ordinal ramp");
  expect(cli(["#2a78d6,#eb6834", "--mode=dark", "--surface=#1a1a19", "--pairs=all"]).out[0]).toContain("dark, surface #1a1a19");
});

test("bad usage is reported with exit code 2 and no report", () => {
  for (const args of [[], ["--mode", "dim", "#2a78d6"], ["--pairs", "some", "#2a78d6"], ["--bogus"], ["#2a78d6", "extra"], ["#2a78dg"], ["#2a78d6", "--surface", "red"]]) {
    const result = cli(args);
    expect(result.code).toBe(2);
    expect(result.out).toEqual([]);
    expect(result.err.length).toBe(1);
  }
  expect(cli(["#2a78d6", "--surface", "  "]).code).not.toBe(2);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
