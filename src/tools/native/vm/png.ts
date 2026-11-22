// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: kodowanie, dekodowanie i porównywanie obrazów PNG na potrzeby zrzutów ekranu maszyn.
// Odpowiedzialność: moduł rozpoznaje format PNG i odczytuje wymiary obrazu, dekoduje obrazy
// ośmiobitowe bez przeplotu do postaci RGBA, koduje obrazy RGBA do PNG, wycina i skaluje fragmenty
// oraz wyznacza różnice między dwoma obrazami wraz z prostokątem obejmującym zmiany.
// Zależności: moduł korzysta z funkcji kompresji i dekompresji środowiska wykonawczego.

import { deflateSync, inflateSync } from "node:zlib";

/** Obraz rastrowy po dekodowaniu: wymiary oraz piksele w zapisie RGBA po cztery bajty na piksel. */
interface Raster {
  width: number;
  height: number;
  pixels: Uint8Array;
}

/** Prostokątny obszar obrazu: współrzędne lewego górnego narożnika oraz wymiary. */
interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PixelDiff {
  /** Udział zmienionych pikseli w procentach. */
  percent: number;
  /** Prostokąt obejmujący zmiany albo `null`, gdy obrazy są identyczne. */
  box: Region | null;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Liczba kanałów na piksel dla typów barwnych PNG: szarość, RGB, szarość z alfą, RGBA. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/**
 * Sprawdza, czy dane zaczynają się sygnaturą formatu PNG.
 *
 * @param bytes Dane binarne do sprawdzenia.
 * @returns Prawda, gdy dane są dłuższe niż nagłówek i rozpoczynają się sygnaturą PNG.
 */
function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 24 && SIGNATURE.every((value, index) => bytes[index] === value);
}

/** Wymiary obrazu z nagłówka IHDR albo `null`, gdy plik nie jest obrazem PNG. */
function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isPng(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function paeth(left: number, up: number, corner: number): number {
  const estimate = left + up - corner;
  const dl = Math.abs(estimate - left);
  const du = Math.abs(estimate - up);
  const dc = Math.abs(estimate - corner);
  if (dl <= du && dl <= dc) return left;
  return du <= dc ? up : corner;
}

/** Odwraca filtr jednego wiersza PNG w miejscu. */
function unfilterRow(filter: number, row: Uint8Array, previous: Uint8Array | null, step: number): void {
  for (let index = 0; index < row.length; index += 1) {
    const left = index >= step ? (row[index - step] ?? 0) : 0;
    const up = previous?.[index] ?? 0;
    const corner = index >= step ? (previous?.[index - step] ?? 0) : 0;
    const base = row[index] ?? 0;
    if (filter === 1) row[index] = (base + left) & 255;
    else if (filter === 2) row[index] = (base + up) & 255;
    else if (filter === 3) row[index] = (base + ((left + up) >> 1)) & 255;
    else if (filter === 4) row[index] = (base + paeth(left, up, corner)) & 255;
  }
}

function toRgba(row: Uint8Array, channels: number, target: Uint8Array, offset: number): void {
  const count = row.length / channels;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const source = pixel * channels;
    const gray = channels <= 2;
    target[offset + pixel * 4] = row[source] ?? 0;
    target[offset + pixel * 4 + 1] = row[source + (gray ? 0 : 1)] ?? 0;
    target[offset + pixel * 4 + 2] = row[source + (gray ? 0 : 2)] ?? 0;
    target[offset + pixel * 4 + 3] = channels === 2 ? (row[source + 1] ?? 255) : channels === 4 ? (row[source + 3] ?? 255) : 255;
  }
}

function dataChunks(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [];
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === "IDAT") parts.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  return Buffer.concat(parts);
}

/** Dekoduje PNG 8-bitowy bez przeplotu (szarość, RGB, z alfą albo bez); inny wariant daje `null`. */
function decodePng(bytes: Uint8Array): Raster | null {
  const size = pngSize(bytes);
  const channels = CHANNELS[bytes[25] ?? -1];
  if (size === null || channels === undefined || bytes[24] !== 8 || bytes[28] !== 0) return null;
  let raw: Uint8Array;
  try {
    raw = inflateSync(dataChunks(bytes));
  } catch {
    return null;
  }
  const stride = size.width * channels;
  if (raw.length < (stride + 1) * size.height) return null;
  const pixels = new Uint8Array(size.width * size.height * 4);
  let previous: Uint8Array | null = null;
  for (let line = 0; line < size.height; line += 1) {
    const start = line * (stride + 1);
    const row = raw.subarray(start + 1, start + 1 + stride);
    unfilterRow(raw[start] ?? 0, row, previous, channels);
    toRgba(row, channels, pixels, line * size.width * 4);
    previous = row;
  }
  return { ...size, pixels };
}

const CRC_TABLE = Array.from({ length: 256 }, (_unused, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 255] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

/** Koduje obraz RGBA jako PNG 8-bitowy bez filtrów. */
function encodePng(raster: Raster): Uint8Array {
  const stride = raster.width * 4;
  const raw = Buffer.alloc((stride + 1) * raster.height);
  for (let line = 0; line < raster.height; line += 1) raw.set(raster.pixels.subarray(line * stride, (line + 1) * stride), line * (stride + 1) + 1);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(raster.width, 0);
  header.writeUInt32BE(raster.height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from(SIGNATURE), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

/** Wycina prostokąt i skaluje go metodą najbliższego sąsiada; prostokąt jest przycinany do granic obrazu. */
function transform(raster: Raster, region: Region | null, scale: number): Raster {
  const x = Math.min(Math.max(region?.x ?? 0, 0), raster.width - 1);
  const y = Math.min(Math.max(region?.y ?? 0, 0), raster.height - 1);
  const sourceWidth = Math.min(region?.width ?? raster.width, raster.width - x);
  const sourceHeight = Math.min(region?.height ?? raster.height, raster.height - y);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const sourceRow = y + Math.min(sourceHeight - 1, Math.floor(row / scale));
    for (let column = 0; column < width; column += 1) {
      const source = (sourceRow * raster.width + x + Math.min(sourceWidth - 1, Math.floor(column / scale))) * 4;
      pixels.set(raster.pixels.subarray(source, source + 4), (row * width + column) * 4);
    }
  }
  return { width, height, pixels };
}

/** Porównuje dwa obrazy tych samych wymiarów; różne wymiary dają 100% zmian na całym obrazie. */
function diffRasters(before: Raster, after: Raster): PixelDiff {
  if (before.width !== after.width || before.height !== after.height) return { percent: 100, box: { x: 0, y: 0, width: after.width, height: after.height } };
  let changed = 0;
  let left = after.width;
  let top = after.height;
  let right = -1;
  let bottom = -1;
  const words = { before: new Uint32Array(before.pixels.buffer, before.pixels.byteOffset, before.width * before.height), after: new Uint32Array(after.pixels.buffer, after.pixels.byteOffset, after.width * after.height) };
  for (let index = 0; index < words.after.length; index += 1) {
    if (words.before[index] === words.after[index]) continue;
    changed += 1;
    const column = index % after.width;
    const row = (index - column) / after.width;
    left = Math.min(left, column);
    right = Math.max(right, column);
    top = Math.min(top, row);
    bottom = Math.max(bottom, row);
  }
  if (changed === 0) return { percent: 0, box: null };
  return { percent: Math.round((changed / words.after.length) * 10000) / 100, box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } };
}

export { isPng, pngSize, decodePng, encodePng, transform, diffRasters };
export type { Raster, Region, PixelDiff };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
