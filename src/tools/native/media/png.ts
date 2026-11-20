// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { deflate } from "node:zlib";
import type { Bitmap } from "./backends/types.ts";
import { Slice } from "./validate.ts";

const SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Liczba wierszy przeliczanych między kontrolami czasu odcinka. */
const ROWS_STEP = 16;
const CRC_STEP = 1024 * 1024;

/** Wiersze PNG w odcieniach szarości: bajt filtra 0 i jasność każdego piksela. */
async function grayRows(bitmap: Bitmap, slice: Slice): Promise<Uint8Array> {
  const { width, height, rgba } = bitmap;
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    let source = y * width * 4;
    let target = y * (width + 1) + 1;
    for (let x = 0; x < width; x += 1) {
      rows[target] = ((rgba[source] ?? 0) * 77 + (rgba[source + 1] ?? 0) * 150 + (rgba[source + 2] ?? 0) * 29) >> 8;
      source += 4;
      target += 1;
    }
    if (y % ROWS_STEP === 0) await slice.turn();
  }
  return rows;
}

/** Kompresja w puli wątków biblioteki: pętla zdarzeń pozostaje wolna. */
function compress(rows: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => deflate(rows, { level: 1 }, (error, packed) => (error === null ? resolve(packed) : reject(error))));
}

async function chunk(type: string, data: Uint8Array, slice: Slice): Promise<Uint8Array> {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) bytes[4 + index] = type.charCodeAt(index);
  bytes.set(data, 8);
  let sum = 0;
  for (let start = 4; start < 8 + data.length; start += CRC_STEP) {
    sum = Bun.hash.crc32(bytes.subarray(start, Math.min(8 + data.length, start + CRC_STEP)), sum);
    await slice.turn();
  }
  view.setUint32(8 + data.length, sum);
  return bytes;
}

/**
 * Koduje obraz rastrowy jako PNG w odcieniach szarości: wejście rozpoznawania tekstu.
 * Praca w wątku głównym jest dzielona na odcinki, a kompresja biegnie poza nim.
 */
async function encodePng(bitmap: Bitmap): Promise<Uint8Array> {
  const slice = new Slice();
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, bitmap.width);
  view.setUint32(4, bitmap.height);
  header[8] = 8;
  const parts = [new Uint8Array(SIGNATURE), await chunk("IHDR", header, slice), await chunk("IDAT", await compress(await grayRows(bitmap, slice)), slice), await chunk("IEND", new Uint8Array(0), slice)];
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

export { encodePng };
