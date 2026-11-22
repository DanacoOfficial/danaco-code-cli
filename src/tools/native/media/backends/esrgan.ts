// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: backends/esrgan (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł powiększa obraz czterokrotnie siecią neuronową Real-ESRGAN (model realesr-general-x4v3)
//   uruchamianą w ONNX Runtime. Obraz jest przetwarzany w kafelkach z zakładką, co ogranicza zużycie pamięci
//   i usuwa szwy na granicach kafelków.
// Zależności: moduł `backends/onnx-runtime` oraz definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createOnnxSession, floatTensor } from "./onnx-runtime.ts";
import type { OnnxSession } from "./onnx-runtime.ts";
import type { Bitmap } from "./types.ts";

/** Stała określa współczynnik powiększenia modelu. */
const SCALE = 4;
/** Stała określa bok kafelka bez zakładki w pikselach obrazu źródłowego. */
const TILE = 128;
/** Stała określa szerokość zakładki, którą kafelek dzieli z sąsiadami, w pikselach obrazu źródłowego. */
const OVERLAP = 12;

/** Klasa powiększa obrazy siecią Real-ESRGAN. */
class Esrgan {
  private readonly modelPath: string;
  private readonly threads: number;
  private session: Promise<OnnxSession> | null = null;

  constructor(modelPath: string, threads: number) {
    this.modelPath = modelPath;
    this.threads = threads;
  }

  /**
   * Powiększa obraz czterokrotnie. Kanał przezroczystości jest pomijany, a wynik jest nieprzezroczysty.
   *
   * @param bitmap Obraz źródłowy RGBA.
   * @param signal Sygnał zatrzymania; zatrzymanie przerywa przetwarzanie kolejnych kafelków.
   * @returns Obraz RGBA o bokach czterokrotnie dłuższych.
   */
  async upscale(bitmap: Bitmap, signal?: AbortSignal): Promise<Bitmap> {
    this.session ??= createOnnxSession(this.modelPath, this.threads);
    const session = await this.session;
    const outWidth = bitmap.width * SCALE;
    const outHeight = bitmap.height * SCALE;
    const output = new Uint8Array(outWidth * outHeight * 4);
    for (let top = 0; top < bitmap.height; top += TILE) {
      for (let left = 0; left < bitmap.width; left += TILE) {
        if (signal?.aborted === true) throw new Error("powiększanie obrazu zatrzymane przed końcem");
        await this.tile(session, bitmap, output, left, top, outWidth);
      }
    }
    return { width: outWidth, height: outHeight, rgba: output };
  }

  async close(): Promise<void> {
    const pending = this.session;
    this.session = null;
    await pending?.then((session) => session.release?.(), () => undefined);
  }

  private async tile(session: OnnxSession, bitmap: Bitmap, output: Uint8Array, left: number, top: number, outWidth: number): Promise<void> {
    const x0 = Math.max(0, left - OVERLAP);
    const y0 = Math.max(0, top - OVERLAP);
    const x1 = Math.min(bitmap.width, left + TILE + OVERLAP);
    const y1 = Math.min(bitmap.height, top + TILE + OVERLAP);
    const width = x1 - x0;
    const height = y1 - y0;
    const planes = new Float32Array(width * height * 3);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const source = ((y0 + y) * bitmap.width + x0 + x) * 4;
        const target = y * width + x;
        planes[target] = (bitmap.rgba[source] ?? 0) / 255;
        planes[width * height + target] = (bitmap.rgba[source + 1] ?? 0) / 255;
        planes[width * height * 2 + target] = (bitmap.rgba[source + 2] ?? 0) / 255;
      }
    }
    const feeds = { [session.inputNames[0] ?? "input"]: floatTensor(planes, [1, 3, height, width]) };
    const result = (await session.run(feeds))[session.outputNames[0] ?? ""];
    if (result === undefined) throw new Error("model powiększania obrazu nie zwrócił wyniku");
    const data = result.data as Float32Array;
    const tileWidth = width * SCALE;
    const tileHeight = height * SCALE;
    const copyLeft = (left - x0) * SCALE;
    const copyTop = (top - y0) * SCALE;
    const copyWidth = Math.min(TILE, bitmap.width - left) * SCALE;
    const copyHeight = Math.min(TILE, bitmap.height - top) * SCALE;
    for (let y = 0; y < copyHeight; y += 1) {
      for (let x = 0; x < copyWidth; x += 1) {
        const source = (copyTop + y) * tileWidth + copyLeft + x;
        const target = ((top * SCALE + y) * outWidth + left * SCALE + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          output[target + channel] = Math.max(0, Math.min(255, Math.round((data[channel * tileWidth * tileHeight + source] ?? 0) * 255)));
        }
        output[target + 3] = 255;
      }
    }
  }
}

export { Esrgan, SCALE };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
