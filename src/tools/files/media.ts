// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł obrazów i PDF podsystemu files. Odpowiada za odczyt wymiarów PNG, GIF, JPEG i WebP,
// przygotowanie obrazu do bloku (skalowanie i konwersja programem magick) oraz liczbę stron,
// tekst i render stron PDF programami pdfinfo, pdftotext i pdftoppm.

import type { EnvSource } from "../../config/index.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { IMAGE_MIME } from "./ops.ts";
import { findProgram, runProgram } from "./programs.ts";
import { tempDir } from "./settings.ts";

// --- Wymiary obrazów ---
/** Wymiary WebP z nagłówka VP8X, VP8L albo VP8. */
function webpSize(raw: Uint8Array): [number, number] | undefined {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const kind = Buffer.from(raw.subarray(12, 16)).toString("latin1");
  if (raw.length < 30) return undefined;
  if (kind === "VP8X") return [1 + (raw[24]! | (raw[25]! << 8) | (raw[26]! << 16)), 1 + (raw[27]! | (raw[28]! << 8) | (raw[29]! << 16))];
  if (kind === "VP8L") {
    const bits = view.getUint32(21, true);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  if (kind === "VP8 ") return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
  return undefined;
}

/** Wymiary z pierwszego znacznika ramki (SOFn) w strumieniu JPEG. */
function jpegSize(raw: Uint8Array): [number, number] | undefined {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let position = 2;
  while (position + 9 < raw.length) {
    if (raw[position] !== 0xff) {
      position++;
      continue;
    }
    const marker = raw[position + 1]!;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      position += 2;
      continue;
    }
    const length = view.getUint16(position + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return [view.getUint16(position + 7), view.getUint16(position + 5)];
    position += 2 + length;
  }
  return undefined;
}

/** `[szerokość, wysokość]` dla PNG, GIF, JPEG i WebP; `undefined`, gdy nierozpoznane. */
function imageSize(raw: Uint8Array): [number, number] | undefined {
  try {
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const head = Buffer.from(raw.subarray(0, 12)).toString("latin1");
    if (head.startsWith("\x89PNG\r\n\x1a\n")) return [view.getUint32(16), view.getUint32(20)];
    if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return [view.getUint16(6, true), view.getUint16(10 - 2, true)];
    if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return webpSize(raw);
    if (raw[0] === 0xff && raw[1] === 0xd8) return jpegSize(raw);
    return undefined;
  } catch {
    return undefined;
  }
}

// --- Przygotowanie obrazu do bloku ---
/** Obraz gotowy do bloku albo błąd z wymiarami. */
interface PreparedImage {
  data?: Uint8Array;
  mime: string;
  width: number;
  height: number;
  converted: boolean;
  original?: string;
  error?: string;
}

/** Limity zasobów konwersji `magick`: pamięć i dysk pomocniczy. */
const IMAGE_RESOURCE_LIMITS = ["-limit", "memory", "512MiB", "-limit", "disk", "2GiB"];

/**
 * Zmniejsza obraz programem `magick` (do 4 prób, bok ×0,7); PNG zostaje PNG, reszta staje się JPEG.
 */
function convertImage(path: string, mime: string, maxBytes: number, maxDim: number, converter: string, timeoutS: number, env: EnvSource): PreparedImage {
  let targetPng = mime === IMAGE_MIME["png"];
  let dim = maxDim;
  for (let attempt = 0; attempt < 4; attempt++) {
    const args = [...IMAGE_RESOURCE_LIMITS, path + "[0]", "-resize", dim + "x" + dim + ">", "-strip", ...(targetPng ? ["png:-"] : ["-background", "white", "-flatten", "-quality", "85", "jpeg:-"])];
    const done = runProgram(env, converter, args, timeoutS);
    if (done.code !== 0 || done.stdout.length === 0) return { mime, width: 0, height: 0, converted: false, error: "image conversion failed: " + (done.stderr || "no data") + "." };
    if (done.stdout.length <= maxBytes) {
      const dims = imageSize(done.stdout) ?? [0, 0];
      return { data: done.stdout, mime: targetPng ? IMAGE_MIME["png"]! : IMAGE_MIME["jpeg"]!, width: dims[0], height: dims[1], converted: true };
    }
    dim = Math.floor(dim * 0.7);
    targetPng = false;
  }
  return { mime, width: 0, height: 0, converted: false, error: "image still exceeds the size limit after scaling." };
}

/**
 * Obraz do bloku `image`: w limitach i w formacie PNG/JPEG/GIF/WebP bez zmian; inaczej skalowany
 * albo konwertowany programem `magick` (lub `convert`); brak programu daje błąd z wymiarami.
 */
function prepareImage(path: string, mime: string, maxBytes: number, maxDim: number, timeoutS: number, env: EnvSource): PreparedImage {
  const raw = readFileSync(path).subarray(0, maxBytes + 1);
  const size = Object.values(IMAGE_MIME).includes(mime) ? imageSize(raw) : undefined;
  const [width, height] = size ?? [0, 0];
  if (size !== undefined && Math.max(width, height) <= maxDim && raw.length <= maxBytes) return { data: raw, mime, width, height, converted: false };
  const converter = findProgram(env, "magick") !== "" ? "magick" : findProgram(env, "convert") !== "" ? "convert" : "";
  if (converter === "") return { mime, width, height, converted: false, error: "image exceeds the limits or has a format outside PNG/JPEG/GIF/WebP, and the magick program is unavailable." };
  const converted = convertImage(path, mime, maxBytes, maxDim, converter, timeoutS, env);
  if (converted.error !== undefined) return { ...converted, width, height };
  return { ...converted, original: size !== undefined ? width + "x" + height : "" };
}

// --- PDF ---
/** Liczba stron PDF z `pdfinfo`; 0 przy błędzie albo braku programu. */
function pdfPageCount(path: string, timeoutS: number, env: EnvSource): number {
  const done = runProgram(env, "pdfinfo", [path], timeoutS);
  if (done.code !== 0) return 0;
  const match = /^Pages:\s+(\d+)/m.exec(Buffer.from(done.stdout).toString("utf-8"));
  return match === null ? 0 : Number(match[1]);
}

/** Teksty stron `first`…`last` (`pdftotext -layout`) i komunikat błędu (pusty, gdy ok). */
function pdfText(path: string, first: number, last: number, timeoutS: number, env: EnvSource): [string[], string] {
  const done = runProgram(env, "pdftotext", ["-layout", "-enc", "UTF-8", "-f", String(first), "-l", String(last), path, "-"], timeoutS);
  if (done.code !== 0) return [[], done.stderr || "pdftotext exited with an error"];
  const pages = Buffer.from(done.stdout).toString("utf-8").split("\f");
  if (pages.length > 0 && pages[pages.length - 1]!.trim() === "") pages.pop();
  return [pages, ""];
}

/** Strona PDF jako PNG (`pdftoppm`); puste bajty przy błędzie. */
function pdfRender(path: string, page: number, dpi: number, timeoutS: number, env: EnvSource): Uint8Array {
  const directory = mkdtempSync(join(tempDir(env), "danaco-pdf-"));
  try {
    const root = join(directory, "p");
    const done = runProgram(env, "pdftoppm", ["-png", "-r", String(dpi), "-f", String(page), "-l", String(page), "-singlefile", path, root], timeoutS);
    if (done.code !== 0) return new Uint8Array();
    try {
      return readFileSync(root + ".png");
    } catch {
      return new Uint8Array();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export { IMAGE_RESOURCE_LIMITS, imageSize, pdfPageCount, pdfRender, pdfText, prepareImage };
export type { PreparedImage };
