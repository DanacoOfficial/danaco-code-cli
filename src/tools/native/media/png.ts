// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: png (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł koduje obraz rastrowy jako plik PNG w odcieniach szarości, który
//   stanowi wejście rozpoznawania tekstu; przeliczanie wierszy i sumy kontrolnej w wątku głównym
//   jest dzielone na odcinki, a kompresja przebiega poza wątkiem głównym.
// Zależności: typ `Bitmap` z definicji backendów, klasa `Slice` z modułu walidacji, funkcja
//   `deflate` z modułu `node:zlib` oraz funkcja skrótu `Bun.hash.crc32` ze środowiska wykonawczego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { deflate } from "node:zlib";
import type { Bitmap } from "./backends/types.ts";
import { Slice } from "./validate.ts";

const SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Liczba wierszy przeliczanych między kontrolami czasu odcinka. */
const ROWS_STEP = 16;
const CRC_STEP = 1024 * 1024;

/**
 * Buduje wiersze obrazu PNG w odcieniach szarości: każdy wiersz rozpoczyna się bajtem filtra
 * o wartości zero, po którym następuje jasność kolejnych pikseli wyznaczona z kanałów barwnych.
 *
 * @param bitmap Obraz źródłowy w formacie RGBA wraz z szerokością i wysokością.
 * @param slice Mechanizm oddawania sterowania dzielący pracę wątku głównego na odcinki.
 * @returns Bufor bajtów wierszy obrazu przygotowany do kompresji.
 */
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

/**
 * Kompresuje bufor wierszy obrazu algorytmem deflate w puli wątków biblioteki, dzięki czemu
 * pętla zdarzeń pozostaje nieobciążona.
 *
 * @param rows Bufor bajtów wierszy obrazu do skompresowania.
 * @returns Obietnica rozwiązywana skompresowanym buforem bajtów albo odrzucana błędem kompresji.
 */
function compress(rows: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => deflate(rows, { level: 1 }, (error, packed) => (error === null ? resolve(packed) : reject(error))));
}

/**
 * Składa pojedynczy segment pliku PNG złożony z długości, czteroznakowego typu, danych oraz sumy
 * kontrolnej CRC-32 obliczanej odcinkami, aby nie blokować pętli zdarzeń.
 *
 * @param type Czteroznakowy identyfikator typu segmentu.
 * @param data Dane segmentu.
 * @param slice Mechanizm oddawania sterowania dzielący obliczenie sumy kontrolnej na odcinki.
 * @returns Bufor bajtów kompletnego segmentu pliku PNG.
 */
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
 * Koduje obraz rastrowy jako kompletny plik PNG w odcieniach szarości, stanowiący wejście
 * rozpoznawania tekstu.
 *
 * Praca w wątku głównym jest dzielona na odcinki, a kompresja danych obrazu przebiega poza wątkiem
 * głównym. Wynik łączy sygnaturę pliku oraz segmenty nagłówka, danych obrazu i znacznika końca.
 *
 * @param bitmap Obraz źródłowy w formacie RGBA wraz z szerokością i wysokością.
 * @returns Bufor bajtów kompletnego pliku PNG w odcieniach szarości.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
