// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/media/imaging.test.ts
// Responsibility:   Testy operacji na pikselach obrazu: konwersje, filtry, odszumianie, wyrównanie tła, kontrast, wykrywanie i korekta pochylenia oraz skalowanie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { boxBlur, crop, denoise, estimateDeskewAngle, estimateNoise, flattenBackground, fromGray, gaussianBlur, medianFilter, otsuThreshold, resizeArea, resizeBilinear, rotate, sharpen, stretchContrast, toGray } from "@danaco-code-cli/engine/tools/native/media/imaging.ts";
import type { GrayImage } from "@danaco-code-cli/engine/tools/native/media/imaging.ts";

function filled(width: number, height: number, value: number): GrayImage {
  return { width, height, data: new Float32Array(width * height).fill(value) };
}

function noisy(base: GrayImage, sigma: number, seed = 1): GrayImage {
  let state = seed;
  const random = (): number => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const data = base.data.map((value) => {
    const gauss = Math.sqrt(-2 * Math.log(random() + 1e-9)) * Math.cos(2 * Math.PI * random());
    return Math.max(0, Math.min(255, value + gauss * sigma));
  });
  return { width: base.width, height: base.height, data };
}

/** Funkcja buduje obraz z poziomymi pasami imitującymi wiersze tekstu. */
function lines(width: number, height: number, pitch: number, thickness: number): GrayImage {
  const image = filled(width, height, 240);
  for (let y = 0; y < height; y += 1) {
    if (y % pitch < thickness) for (let x = 20; x < width - 20; x += 1) image.data[y * width + x] = 30;
  }
  return image;
}

describe("konwersje", () => {
  test("zamienia RGBA na odcienie szarości i z powrotem, a przezroczystość traktuje jak biel", () => {
    const bitmap = { width: 2, height: 1, rgba: new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]) };
    const gray = toGray(bitmap);
    expect(gray.data[0]).toBeCloseTo(76.245, 2);
    expect(gray.data[1]).toBe(255);
    const back = fromGray(gray);
    expect([...back.rgba.slice(0, 4)]).toEqual([76, 76, 76, 255]);
  });
});

describe("filtry", () => {
  test("filtr uśredniający i rozmycie zachowują jednolite tło", () => {
    const flat = filled(20, 10, 100);
    expect(boxBlur(flat, 2).data.every((value) => Math.abs(value - 100) < 1e-3)).toBe(true);
    expect(gaussianBlur(flat, 1.2).data.every((value) => Math.abs(value - 100) < 1e-3)).toBe(true);
  });

  test("filtr medianowy usuwa pojedyncze piksele szumu impulsowego", () => {
    const image = filled(9, 9, 200);
    image.data[4 * 9 + 4] = 0;
    image.data[2 * 9 + 6] = 255;
    const result = medianFilter(image);
    expect(result.data[4 * 9 + 4]).toBe(200);
    expect(result.data[2 * 9 + 6]).toBe(200);
  });

  test("szacuje szum zbliżony do rzeczywistego i dobiera siłę odszumiania", () => {
    const clean = filled(120, 120, 180);
    expect(estimateNoise(clean)).toBeLessThan(0.1);
    const strong = noisy(clean, 24);
    const estimate = estimateNoise(strong);
    expect(estimate).toBeGreaterThan(18);
    expect(estimate).toBeLessThan(30);
    expect(denoise(clean).image).toBe(clean);
    const cleaned = denoise(strong);
    expect(cleaned.image).not.toBe(strong);
    expect(estimateNoise(cleaned.image)).toBeLessThan(estimate / 2);
  });

  test("wyostrzanie zwiększa kontrast na krawędzi, a nie zmienia jednolitego obrazu", () => {
    const flat = filled(10, 10, 120);
    expect(sharpen(flat).data.every((value) => Math.abs(value - 120) < 1e-3)).toBe(true);
    const edge = filled(20, 5, 50);
    for (let y = 0; y < 5; y += 1) for (let x = 10; x < 20; x += 1) edge.data[y * 20 + x] = 200;
    const sharp = sharpen(edge, 1, 1);
    expect(sharp.data[2 * 20 + 9]).toBeLessThan(edge.data[2 * 20 + 9] ?? 0);
    expect(sharp.data[2 * 20 + 10]).toBeGreaterThan(edge.data[2 * 20 + 10] ?? 0);
  });
});

describe("tło i kontrast", () => {
  test("wyrównuje gradient oświetlenia tak, aby tło miało zbliżoną jasność w całym obrazie", () => {
    const image = filled(200, 100, 0);
    for (let y = 0; y < 100; y += 1) for (let x = 0; x < 200; x += 1) image.data[y * 200 + x] = 100 + x * 0.6;
    const result = flattenBackground(image);
    const left = result.data[50 * 200 + 10] ?? 0;
    const right = result.data[50 * 200 + 190] ?? 0;
    expect(Math.abs(left - right)).toBeLessThan(15);
  });

  test("rozciąga zakres jasności do pełnej skali", () => {
    const image = filled(10, 10, 120);
    for (let index = 0; index < 50; index += 1) image.data[index] = 100;
    const stretched = stretchContrast(image, 0.01, 0.99);
    expect(Math.min(...stretched.data)).toBe(0);
    expect(Math.max(...stretched.data)).toBe(255);
  });

  test("próg Otsu rozdziela ciemny tekst od jasnego tła", () => {
    const image = lines(60, 40, 10, 3);
    const threshold = otsuThreshold(image);
    expect(threshold).toBeGreaterThanOrEqual(30);
    expect(threshold).toBeLessThan(240);
  });
});

describe("pochylenie", () => {
  test("wiersze poziome nie wymagają korekty", () => {
    expect(estimateDeskewAngle(lines(400, 300, 30, 8))).toBe(0);
  });

  test.each([-4, -2.5, 1.5, 3])("wykrywa pochylenie %f° i prostuje je obrotem", (degrees) => {
    const slanted = rotate(lines(500, 360, 30, 8), degrees);
    const angle = estimateDeskewAngle(slanted);
    expect(Math.abs(angle + degrees)).toBeLessThanOrEqual(0.6);
    const straight = rotate(slanted, angle);
    expect(Math.abs(estimateDeskewAngle(straight))).toBeLessThanOrEqual(0.6);
  });

  test("obraz bez tekstu daje zero", () => {
    expect(estimateDeskewAngle(filled(300, 200, 240))).toBe(0);
  });

  test("obrót powiększa płótno i wypełnia narożniki kolorem tła", () => {
    const rotated = rotate(filled(100, 50, 200), 10);
    expect(rotated.width).toBeGreaterThan(100);
    expect(rotated.height).toBeGreaterThan(50);
    expect(rotated.data[0]).toBe(200);
    expect(rotate(filled(10, 10, 1), 0).width).toBe(10);
  });
});

describe("skalowanie i wycinanie", () => {
  test("zmienia wymiary interpolacją i uśrednianiem powierzchni", () => {
    const image = lines(100, 60, 10, 4);
    expect(resizeBilinear(image, 200, 120)).toMatchObject({ width: 200, height: 120 });
    const small = resizeArea(image, 50, 30);
    expect(small).toMatchObject({ width: 50, height: 30 });
    expect(Math.abs(small.data.reduce((sum, value) => sum + value, 0) / small.data.length - image.data.reduce((sum, value) => sum + value, 0) / image.data.length)).toBeLessThan(2);
    expect(resizeArea(image, 200, 120)).toMatchObject({ width: 200, height: 120 });
  });

  test("wycina prostokąt i ogranicza go do obrazu", () => {
    const image = filled(10, 10, 5);
    image.data[3 * 10 + 4] = 99;
    expect(crop(image, 4, 3, 6, 5)).toMatchObject({ width: 2, height: 2 });
    expect(crop(image, 4, 3, 6, 5).data[0]).toBe(99);
    expect(crop(image, -5, -5, 100, 100)).toMatchObject({ width: 10, height: 10 });
    expect(crop(image, 3, 3, 3, 3)).toMatchObject({ width: 1, height: 1 });
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
