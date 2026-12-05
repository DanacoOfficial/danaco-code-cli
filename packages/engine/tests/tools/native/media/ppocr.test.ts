// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/media/ppocr.test.ts
// Responsibility:   Testy przetwarzania wstępnego i końcowego modeli PP-OCR: wymiary wejścia wykrywania, prostokąty wierszy z mapy prawdopodobieństwa, kolejność czytania, dekodowanie CTC, tablica znaków i wybór wyniku dla pisma łacińskiego albo cyrylicy. Dodatkowo odczyt metadanych modelu ONNX.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readOnnxMetadata } from "@danaco-code-cli/engine/tools/native/media/backends/onnx-runtime.ts";
import { boxesFromProbability, characterTable, chooseRecognition, cyrillicShare, decodeCtc, detectionSize, distinctiveCyrillicShare, pageIsCyrillic, readingOrder } from "@danaco-code-cli/engine/tools/native/media/backends/ppocr.ts";

function map(width: number, height: number, rectangles: Array<[number, number, number, number, number]>): Float32Array {
  const data = new Float32Array(width * height);
  for (const [left, top, right, bottom, value] of rectangles) for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) data[y * width + x] = value;
  return data;
}

describe("wymiary wejścia wykrywania", () => {
  test("podnosi krótszy bok do minimum i zaokrągla do wielokrotności 32", () => {
    expect(detectionSize(1532, 430)).toEqual({ width: 2624, height: 736 });
    expect(detectionSize(500, 700)).toEqual({ width: 736, height: 1024 });
    expect(detectionSize(800, 800)).toEqual({ width: 800, height: 800 });
  });

  test("ogranicza dłuższy bok, gdy przekracza 2000 pikseli, a potem podnosi krótszy", () => {
    const size = detectionSize(4000, 3000);
    expect(size.width % 32).toBe(0);
    expect(size.height % 32).toBe(0);
    expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(2000 + 32);
  });

  test("zachowuje minimalny wymiar 32 dla bardzo małego obrazu", () => {
    const size = detectionSize(10, 10);
    expect(size.width).toBeGreaterThanOrEqual(32);
  });
});

describe("prostokąty wierszy", () => {
  test("wyznacza poszerzone prostokąty i przelicza je na współrzędne obrazu źródłowego", () => {
    const probability = map(200, 100, [[20, 10, 180, 30, 0.9], [20, 50, 120, 70, 0.8]]);
    const boxes = boxesFromProbability(probability, 200, 100, 400, 200);
    expect(boxes).toHaveLength(2);
    const first = boxes[0];
    expect(first?.left).toBeLessThan(40);
    expect(first?.right).toBeGreaterThan(360);
    expect(first?.top).toBeLessThan(20);
    expect(first?.bottom).toBeGreaterThan(60);
    expect(first?.right ?? 0).toBeLessThanOrEqual(400);
  });

  test("pomija obszary o niskiej pewności i drobne plamy", () => {
    const probability = map(100, 100, [[10, 10, 90, 25, 0.4], [50, 60, 52, 62, 0.95]]);
    expect(boxesFromProbability(probability, 100, 100, 100, 100)).toEqual([]);
  });

  test("układa prostokąty od góry do dołu, a w wierszu od lewej do prawej", () => {
    const boxes = [
      { left: 200, top: 12, right: 300, bottom: 40, score: 1 },
      { left: 0, top: 100, right: 90, bottom: 130, score: 1 },
      { left: 10, top: 10, right: 100, bottom: 42, score: 1 },
    ];
    expect(readingOrder(boxes).map((box) => box.left)).toEqual([10, 200, 0]);
  });
});

describe("dekodowanie CTC", () => {
  const characters = characterTable("a\nb\nc\n");

  test("buduje tablicę znaków z pustym znakiem na początku i spacją na końcu", () => {
    expect(characters).toEqual(["", "a", "b", "c", " "]);
    expect(characterTable("x\ny")).toEqual(["", "x", "y", " "]);
  });

  test("pomija znak pusty i powtórzenia sąsiednich kroków oraz liczy średnią pewność", () => {
    const steps = [1, 1, 0, 1, 2, 2, 4, 3];
    const scores = new Float32Array(steps.length * 5);
    steps.forEach((classIndex, step) => (scores[step * 5 + classIndex] = classIndex === 2 ? 0.5 : 0.9));
    const result = decodeCtc(scores, steps.length, 5, characters);
    expect(result.text).toBe("aab c");
    expect(result.confidence).toBeCloseTo((0.9 + 0.9 + 0.5 + 0.9 + 0.9) / 5, 5);
  });

  test("pusty odczyt ma pewność zero", () => {
    expect(decodeCtc(new Float32Array(10), 2, 5, characters)).toEqual({ text: "", confidence: 0 });
  });
});

describe("wybór wyniku dla pisma", () => {
  test("liczy udział cyrylicy wśród liter", () => {
    expect(cyrillicShare("Привет, мир 123")).toBe(1);
    expect(cyrillicShare("Hello")).toBe(0);
    expect(cyrillicShare("Привіт abc")).toBeCloseTo(0.67, 1);
    expect(cyrillicShare("123 !!!")).toBe(0);
  });

  test("tekst łaciński z literami diakrytycznymi zostaje przy modelu łacińskim mimo wyższej pewności modelu cyrylickiego", () => {
    const chosen = chooseRecognition({ text: "Gdańsku", confidence: 0.9 }, { text: "Gdansku", confidence: 0.97 }, false);
    expect(chosen.text).toBe("Gdańsku");
    const homoglyphs = chooseRecognition({ text: "Strony zażądały zachowania", confidence: 0.9 }, { text: "Strоnу zаżаdаlу zаchоwаniа", confidence: 0.97 }, false);
    expect(homoglyphs.text).toBe("Strony zażądały zachowania");
  });

  test("udział liter cyrylicy bez odpowiednika łacińskiego odróżnia cyrylicę od podobnych liter", () => {
    expect(distinctiveCyrillicShare("Договор аренды заключён")).toBeGreaterThan(0.2);
    expect(distinctiveCyrillicShare("аео сор")).toBe(0);
    expect(distinctiveCyrillicShare("Hello")).toBe(0);
  });

  test("tekst cyrylicki zostaje przy modelu cyrylickim", () => {
    const readings = [{ text: "Договір оренди укладено", confidence: 0.95 }, { text: "Номер рахунку", confidence: 0.95 }];
    expect(pageIsCyrillic(readings)).toBe(true);
    expect(pageIsCyrillic([{ text: "Strоnу zаżаdаlу zаchоwаniа", confidence: 0.9 }])).toBe(false);
    expect(pageIsCyrillic([undefined])).toBe(false);
    const chosen = chooseRecognition({ text: "Homep paxymky", confidence: 0.6 }, { text: "Номер рахунку", confidence: 0.95 }, true);
    const line = chooseRecognition({ text: "Договор Homep", confidence: 0.6 }, { text: "Договор аренды заключён", confidence: 0.95 }, false);
    expect(line.text).toBe("Договор аренды заключён");
    expect(chosen.text).toBe("Номер рахунку");
  });

  test("pojedynczy model albo brak wyniku", () => {
    expect(chooseRecognition({ text: "a", confidence: 0.5 }, undefined, false).text).toBe("a");
    expect(chooseRecognition(undefined, { text: "я", confidence: 0.5 }, false).text).toBe("я");
    expect(chooseRecognition(undefined, undefined, false)).toEqual({ text: "", confidence: 0 });
    expect(chooseRecognition({ text: " ", confidence: 0 }, { text: "ы", confidence: 0.4 }, false).text).toBe("ы");
    expect(chooseRecognition({ text: "a", confidence: 0.5 }, { text: "", confidence: 0 }, true).text).toBe("a");
  });
});

describe("metadane modelu ONNX", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "danaco-onnx-"));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  function varint(value: number): number[] {
    const bytes: number[] = [];
    let rest = value;
    while (rest > 127) {
      bytes.push((rest & 127) | 128);
      rest = Math.floor(rest / 128);
    }
    bytes.push(rest);
    return bytes;
  }

  function entry(key: string, value: string): number[] {
    const keyBytes = [...new TextEncoder().encode(key)];
    const valueBytes = [...new TextEncoder().encode(value)];
    const body = [0x0a, ...varint(keyBytes.length), ...keyBytes, 0x12, ...varint(valueBytes.length), ...valueBytes];
    return [0x72, ...varint(body.length), ...body];
  }

  test("odczytuje wpisy metadanych po pominięciu dużego grafu", async () => {
    const graph = new Uint8Array(300_000).fill(7);
    const bytes = new Uint8Array([0x08, 0x08, 0x12, 0x03, 0x61, 0x62, 0x63, 0x3a, ...varint(graph.length), ...graph, ...entry("character", "a\nb\nż\n"), ...entry("comment", "próba")]);
    writeFileSync(join(directory, "model.onnx"), bytes);
    const metadata = await readOnnxMetadata(join(directory, "model.onnx"));
    expect(metadata.get("character")).toBe("a\nb\nż\n");
    expect(metadata.get("comment")).toBe("próba");
    expect(metadata.size).toBe(2);
  });

  test("model bez metadanych daje pustą mapę, a nieobsługiwane pole kończy się błędem", async () => {
    writeFileSync(join(directory, "pusty.onnx"), new Uint8Array([0x08, 0x08]));
    expect((await readOnnxMetadata(join(directory, "pusty.onnx"))).size).toBe(0);
    writeFileSync(join(directory, "zly.onnx"), new Uint8Array([0x0b, 0x00]));
    await expect(readOnnxMetadata(join(directory, "zly.onnx"))).rejects.toThrow("nieobsługiwany");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
