// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Generatory plików multimedialnych dla testów pliku wykonywalnego: dokument PDF z tekstem oraz obraz PNG
// z napisem narysowanym czcionką bitmapową.

import { encodePng } from "../../../src/tools/native/media/png.ts";

/** Stała zawiera bitmapową czcionkę 5x7: wiersze od góry, znak kratki oznacza zapalony punkt. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
  O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  E: ["#####", "#....", "####.", "#....", "#....", "#....", "#####"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

/**
 * Buduje dokument PDF z jedną stroną, na której leży podany tekst warstwą tekstową.
 *
 * @param text Tekst strony złożony z liter alfabetu łacińskiego, cyfr i spacji.
 * @returns Bajty dokumentu PDF.
 */
function textPdf(text: string): Uint8Array {
  const stream = `BT /F1 24 Tf 20 40 Td (${text}) Tj ET`;
  const lines = [
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 360 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    `4 0 obj << /Length ${stream.length} >> stream`,
    stream,
    "endstream endobj",
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
    "trailer << /Root 1 0 R /Size 6 >>",
    "%%EOF",
    "",
  ];
  return new TextEncoder().encode(lines.join("\n"));
}

/**
 * Buduje obraz PNG z napisem narysowanym czcionką bitmapową w dużej skali, czytelnym dla rozpoznawania tekstu.
 *
 * @param text Napis złożony z liter D, A, N, C, O, T, E, S i spacji.
 * @returns Bajty obrazu PNG.
 */
async function textPng(text: string): Promise<Uint8Array> {
  const scale = 10;
  const margin = 5;
  const advance = 6;
  const width = (margin * 2 + text.length * advance) * scale;
  const height = (margin * 2 + 7) * scale;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  [...text].forEach((letter, position) => {
    const glyph = GLYPHS[letter] ?? GLYPHS[" "] ?? [];
    glyph.forEach((row, y) => {
      [...row].forEach((cell, x) => {
        if (cell !== "#") return;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const px = (margin + position * advance + x) * scale + dx;
            const py = (margin + y) * scale + dy;
            const offset = (py * width + px) * 4;
            rgba[offset] = 0;
            rgba[offset + 1] = 0;
            rgba[offset + 2] = 0;
          }
        }
      });
    });
  });
  return encodePng({ width, height, rgba });
}

export { textPdf, textPng };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
