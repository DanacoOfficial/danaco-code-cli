// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/media/ocr-pipeline.test.ts
// Responsibility:   Testy polityki potoku rozpoznawania tekstu na zastępczych odczytach: wybór między PP-OCR a Tesseractem, powiększanie obrazu o drobnym tekście, rozpoznawanie pisma, odrzucanie nieznanych języków oraz zatrzymanie. Testy nie wymagają bibliotek natywnych ani modeli.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { PipelineOcr, rowsText, weightedConfidence } from "@danaco-code-cli/engine/tools/native/media/backends/ocr-pipeline.ts";
import type { LineReader } from "@danaco-code-cli/engine/tools/native/media/backends/ocr-pipeline.ts";
import type { TextBox } from "@danaco-code-cli/engine/tools/native/media/backends/ppocr.ts";
import type { Bitmap, DecodeBackend, ImageUpscaler, OcrBackend, OcrLine, OcrPage, OcrRequest } from "@danaco-code-cli/engine/tools/native/media/backends/types.ts";
import { AssetStore } from "@danaco-code-cli/engine/tools/native/media/assets.ts";
import type { GrayImage } from "@danaco-code-cli/engine/tools/native/media/imaging.ts";

const BOX = (top: number, height: number): TextBox => ({ left: 10, top, right: 300, bottom: top + height, score: 0.9 });
const LINE = (text: string, confidence: number, top = 0): OcrLine => ({ text, confidence, box: [10, top, 300, top + 30] });

function bitmap(width = 400, height = 200): Bitmap {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let y = 40; y < 60; y += 1) for (let x = 20; x < 200; x += 1) rgba.set([20, 20, 20, 255], (y * width + x) * 4);
  return { width, height, rgba };
}

class FakeReader implements LineReader {
  detections: GrayImage[] = [];
  reads: Array<{ scripts: readonly string[] }> = [];
  constructor(private readonly plan: { boxes: TextBox[][]; lines: OcrLine[] }) {}
  async detect(gray: GrayImage): Promise<TextBox[]> {
    this.detections.push(gray);
    return this.plan.boxes[Math.min(this.detections.length - 1, this.plan.boxes.length - 1)] ?? [];
  }
  async read(_gray: GrayImage, _boxes: readonly TextBox[], scripts: readonly string[]): Promise<OcrLine[]> {
    this.reads.push({ scripts });
    return this.plan.lines;
  }
  async close(): Promise<void> {}
}

class FakeTesseract implements OcrBackend {
  readonly name = "tesseract";
  calls: OcrRequest[] = [];
  constructor(private readonly page: OcrPage | null) {}
  languages(): string[] {
    return ["pol", "eng"];
  }
  async recognize(request: OcrRequest): Promise<OcrPage> {
    this.calls.push(request);
    if (this.page === null) throw new Error("Tesseract niedostępny");
    return this.page;
  }
  async close(): Promise<void> {}
}

const DECODE: DecodeBackend = {
  name: "fake",
  probe: async () => ({ format: "x", durationS: 0, bitRate: 0, tags: {}, streams: [] }),
  audio: async () => ({ samples: new Float32Array(0), rate: 16000 }),
  keyframes: async () => 0,
  image: async () => bitmap(),
};

function pipeline(reader: LineReader, tesseract: FakeTesseract, upscaler: ImageUpscaler | null = null): PipelineOcr {
  const store = new AssetStore("/nieistniejacy", "size");
  return new PipelineOcr({ store, tesseract, decode: async () => DECODE, threads: 1, maxPixels: 12_000_000, reader, upscaler });
}

function request(overrides: Partial<OcrRequest> = {}): OcrRequest {
  return { image: new Uint8Array([1]), bitmap: bitmap(), languages: ["pol", "eng"], layout: "auto", ...overrides };
}

describe("wynik odczytu", () => {
  test("składa wiersze w tekst, łącząc prostokąty jednego wiersza spacją, i liczy pewność ważoną długością", () => {
    const lines = [LINE("Ala", 90, 0), { text: "ma kota", confidence: 100, box: [320, 2, 500, 32] as [number, number, number, number] }, LINE("Drugi wiersz", 80, 100)];
    expect(rowsText(lines)).toBe("Ala ma kota\nDrugi wiersz");
    expect(weightedConfidence([LINE("aaaa", 100), LINE("bb", 50)])).toBe(83);
    expect(weightedConfidence([])).toBe(0);
  });
});

describe("polityka potoku", () => {
  test("pewny wynik PP-OCR jest zwracany bez uruchamiania Tesseractu, z krokami przygotowania obrazu", async () => {
    const reader = new FakeReader({ boxes: [[BOX(40, 30)]], lines: [LINE("Umowa najmu", 97)] });
    const tesseract = new FakeTesseract(null);
    const page = await pipeline(reader, tesseract).recognize(request());
    expect(page).toMatchObject({ text: "Umowa najmu", confidence: 97, engine: "ppocr" });
    expect(page.preparation?.some((step) => step.includes("wyrównanie tła"))).toBe(true);
    expect(tesseract.calls).toHaveLength(0);
    expect(reader.reads[0]?.scripts).toEqual(["latin"]);
  });

  test("pusty wynik PP-OCR zastępuje Tesseract uruchomiony na przygotowanym obrazie", async () => {
    const reader = new FakeReader({ boxes: [[]], lines: [] });
    const tesseract = new FakeTesseract({ text: "z tesseractu", confidence: 61, lines: [] });
    const page = await pipeline(reader, tesseract).recognize(request());
    expect(page).toMatchObject({ text: "z tesseractu", engine: "tesseract" });
    expect(tesseract.calls).toHaveLength(1);
    expect(tesseract.calls[0]?.image.length).toBeGreaterThan(8);
    expect(reader.detections.length).toBe(2);
  });

  test("mało pewny wynik PP-OCR zostaje zastąpiony wynikiem Tesseractu tylko przy wyraźnej przewadze pewności", async () => {
    const reader = new FakeReader({ boxes: [[BOX(40, 30)]], lines: [LINE("niepewny", 55)] });
    const better = await pipeline(reader, new FakeTesseract({ text: "pewniejszy", confidence: 80, lines: [] })).recognize(request());
    expect(better.engine).toBe("tesseract");
    const close = await pipeline(new FakeReader({ boxes: [[BOX(40, 30)]], lines: [LINE("niepewny", 55)] }), new FakeTesseract({ text: "podobny", confidence: 58, lines: [] })).recognize(request());
    expect(close).toMatchObject({ text: "niepewny", engine: "ppocr" });
  });

  test("błąd Tesseractu nie psuje wyniku PP-OCR", async () => {
    const reader = new FakeReader({ boxes: [[BOX(40, 30)]], lines: [LINE("niepewny", 40)] });
    const page = await pipeline(reader, new FakeTesseract(null)).recognize(request());
    expect(page).toMatchObject({ text: "niepewny", engine: "ppocr" });
  });

  test("obraz o drobnym tekście jest powiększany i wykrywanie jest powtarzane", async () => {
    const reader = new FakeReader({ boxes: [[BOX(40, 10)], [BOX(120, 40)]], lines: [LINE("drobny tekst", 95)] });
    const upscaler: ImageUpscaler = {
      upscale: async (source) => ({ width: source.width * 4, height: source.height * 4, rgba: new Uint8Array(source.width * 4 * source.height * 4 * 4).fill(255) }),
      close: async () => undefined,
    };
    const page = await pipeline(reader, new FakeTesseract(null), upscaler).recognize(request());
    expect(reader.detections).toHaveLength(2);
    expect((reader.detections[1]?.width ?? 0)).toBeGreaterThan(reader.detections[0]?.width ?? 0);
    expect(page.preparation?.some((step) => step.includes("powiększenie") && step.includes("Real-ESRGAN"))).toBe(true);
    expect(page.text).toBe("drobny tekst");
  });

  test("język cyrylicki i łaciński razem dopuszcza oba modele rozpoznawania, a jedno pismo tylko jeden", async () => {
    const both = new FakeReader({ boxes: [[BOX(40, 30)]], lines: [LINE("Договор", 98)] });
    await pipeline(both, new FakeTesseract(null)).recognize(request({ languages: ["pol", "rus", "ukr"] }));
    expect([...(both.reads[0]?.scripts ?? [])].sort()).toEqual(["cyrillic", "latin"]);
    const cyrillic = new FakeReader({ boxes: [[BOX(40, 30)]], lines: [LINE("Договор", 98)] });
    await pipeline(cyrillic, new FakeTesseract(null)).recognize(request({ languages: ["rus"] }));
    expect(cyrillic.reads[0]?.scripts).toEqual(["cyrillic"]);
  });

  test("układ wiersza pomija wykrywanie i odczytuje cały obraz jako jeden wiersz", async () => {
    const reader = new FakeReader({ boxes: [[]], lines: [LINE("jeden wiersz", 99)] });
    const page = await pipeline(reader, new FakeTesseract(null)).recognize(request({ layout: "line" }));
    expect(reader.detections).toHaveLength(0);
    expect(page.text).toBe("jeden wiersz");
  });

  test("nieznany język jest odrzucany z listą dostępnych, a obraz bez ścieżki i bez rastra jest dekodowany z danych", async () => {
    const reader = new FakeReader({ boxes: [[BOX(40, 30)]], lines: [LINE("x", 99)] });
    const store = new AssetStore("/nieistniejacy", "size", { version: 1, assets: [{ id: "ocr-pol", group: "ocr", file: "ocr/pol", bytes: 1, sha256: "", source: "", license: "", build: "link" }], voices: [] });
    const target = new PipelineOcr({ store, tesseract: new FakeTesseract(null), decode: async () => DECODE, threads: 1, maxPixels: 1, reader });
    await expect(target.recognize(request({ languages: ["ces"] }))).rejects.toMatchObject({ code: "invalid_argument" });
    const page = await target.recognize({ image: new Uint8Array([1, 2, 3]), languages: ["pol"], layout: "auto" });
    expect(page.text).toBe("x");
  });

  test("zatrzymanie sygnałem i przekroczenie limitu czasu kończą odczyt właściwym kodem błędu", async () => {
    const reader = new FakeReader({ boxes: [[BOX(40, 30)]], lines: [LINE("x", 99)] });
    const controller = new AbortController();
    controller.abort();
    await expect(pipeline(reader, new FakeTesseract(null)).recognize(request({ signal: controller.signal }))).rejects.toMatchObject({ code: "ocr_stopped" });
    const slow: LineReader = { detect: async () => (await Bun.sleep(30), [BOX(40, 30)]), read: async () => [LINE("x", 99)], close: async () => undefined };
    await expect(pipeline(slow, new FakeTesseract(null)).recognize(request({ timeoutMs: 5 }))).rejects.toMatchObject({ code: "ocr_timeout" });
  });

  test("języki spoza pisma łacińskiego i cyrylicy trafiają bezpośrednio do Tesseractu", async () => {
    const store = new AssetStore("/nieistniejacy", "size", { version: 1, assets: [{ id: "ocr-ces", group: "ocr", file: "ocr/ces", bytes: 1, sha256: "", source: "", license: "", build: "link" }], voices: [] });
    const tesseract = new FakeTesseract({ text: "česky", confidence: 90, lines: [] });
    const reader = new FakeReader({ boxes: [[]], lines: [] });
    const target = new PipelineOcr({ store, tesseract, decode: async () => DECODE, threads: 1, maxPixels: 1, reader });
    expect((await target.recognize(request({ languages: ["ces"] }))).text).toBe("česky");
    expect(reader.detections).toHaveLength(0);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
