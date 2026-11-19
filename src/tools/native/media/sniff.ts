// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { Bitmap } from "./backends/types.ts";

type FileKind = "image" | "pdf" | "audio" | "video" | "text" | "unknown";

interface FileType {
  kind: FileKind;
  /** Nazwa formatu, np. `png`, `jpeg`, `pdf`, `wav`, `mp4`. */
  format: string;
  mime: string;
}

interface ImageHeader {
  width: number;
  height: number;
  /** Wybrane pola EXIF pliku JPEG. */
  exif: Record<string, string>;
}

const EXIF_TAGS: Record<number, string> = { 0x010f: "producent", 0x0110: "model", 0x0112: "orientacja", 0x0131: "oprogramowanie", 0x0132: "data" };

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((value, index) => bytes[offset + index] === value);
}

const IMAGE_SIGNATURES: ReadonlyArray<readonly [string, string, readonly number[]]> = [
  ["png", "image/png", [0x89, 0x50, 0x4e, 0x47]],
  ["jpeg", "image/jpeg", [0xff, 0xd8, 0xff]],
  ["gif", "image/gif", [0x47, 0x49, 0x46, 0x38]],
  ["bmp", "image/bmp", [0x42, 0x4d]],
  ["tiff", "image/tiff", [0x49, 0x49, 0x2a, 0x00]],
  ["tiff", "image/tiff", [0x4d, 0x4d, 0x00, 0x2a]],
];
const MEDIA_SIGNATURES: ReadonlyArray<readonly [FileKind, string, string, readonly number[]]> = [
  ["audio", "flac", "audio/flac", [0x66, 0x4c, 0x61, 0x43]],
  ["audio", "ogg", "audio/ogg", [0x4f, 0x67, 0x67, 0x53]],
  ["audio", "mp3", "audio/mpeg", [0x49, 0x44, 0x33]],
  ["audio", "mp3", "audio/mpeg", [0xff, 0xfb]],
  ["audio", "mp3", "audio/mpeg", [0xff, 0xf3]],
  ["video", "matroska", "video/x-matroska", [0x1a, 0x45, 0xdf, 0xa3]],
];

function riffType(bytes: Uint8Array): FileType | null {
  if (ascii(bytes, 0, 4) !== "RIFF") return null;
  const form = ascii(bytes, 8, 4);
  if (form === "WAVE") return { kind: "audio", format: "wav", mime: "audio/wav" };
  if (form === "WEBP") return { kind: "image", format: "webp", mime: "image/webp" };
  return form === "AVI " ? { kind: "video", format: "avi", mime: "video/x-msvideo" } : null;
}

function isoType(bytes: Uint8Array): FileType | null {
  if (ascii(bytes, 4, 4) !== "ftyp") return null;
  const brand = ascii(bytes, 8, 4);
  if (brand.startsWith("M4A")) return { kind: "audio", format: "m4a", mime: "audio/mp4" };
  if (["heic", "heix", "avif", "mif1"].includes(brand)) return { kind: "image", format: brand === "avif" ? "avif" : "heif", mime: "image/" + (brand === "avif" ? "avif" : "heif") };
  return { kind: "video", format: brand === "qt  " ? "mov" : "mp4", mime: brand === "qt  " ? "video/quicktime" : "video/mp4" };
}

function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 4096);
  return sample.length > 0 && !sample.some((value) => value === 0 || (value < 9 && value !== 0));
}

/** Rozpoznaje typ pliku po pierwszych bajtach, bez zaufania do rozszerzenia nazwy. */
function sniff(bytes: Uint8Array): FileType {
  if (ascii(bytes, 0, 5) === "%PDF-") return { kind: "pdf", format: "pdf", mime: "application/pdf" };
  for (const [format, mime, signature] of IMAGE_SIGNATURES) if (startsWith(bytes, signature)) return { kind: "image", format, mime };
  const container = riffType(bytes) ?? isoType(bytes);
  if (container !== null) return container;
  for (const [kind, format, mime, signature] of MEDIA_SIGNATURES) if (startsWith(bytes, signature)) return { kind, format, mime };
  return looksLikeText(bytes) ? { kind: "text", format: "text", mime: "text/plain" } : { kind: "unknown", format: "", mime: "application/octet-stream" };
}

function exifFields(bytes: Uint8Array, start: number): Record<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.length - start);
  const little = view.getUint16(0) === 0x4949;
  const fields: Record<string, string> = {};
  const directory = view.getUint32(4, little);
  const count = view.getUint16(directory, little);
  for (let index = 0; index < count; index += 1) {
    const entry = directory + 2 + index * 12;
    const name = EXIF_TAGS[view.getUint16(entry, little)];
    if (name === undefined) continue;
    const type = view.getUint16(entry + 2, little);
    const length = view.getUint32(entry + 4, little);
    if (type === 3) fields[name] = String(view.getUint16(entry + 8, little));
    else if (type === 2) fields[name] = ascii(bytes, start + (length > 4 ? view.getUint32(entry + 8, little) : entry + 8), Math.max(0, length - 1)).trim();
  }
  return fields;
}

/** Odczytuje wymiary i pola EXIF z segmentów pliku JPEG. */
function jpegHeader(bytes: Uint8Array): ImageHeader | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let exif: Record<string, string> = {};
  let offset = 2;
  while (offset + 9 < bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1] ?? 0;
    const length = view.getUint16(offset + 2);
    if (marker === 0xe1 && ascii(bytes, offset + 4, 4) === "Exif") {
      try {
        exif = exifFields(bytes, offset + 10);
      } catch {
        exif = {};
      }
    }
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5), exif };
    offset += 2 + length;
  }
  return null;
}

/** Wymiary obrazu z nagłówka pliku; `null`, gdy format wymaga pełnego dekodowania. */
function imageHeader(bytes: Uint8Array, format: string): ImageHeader | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (bytes.length < 30) return null;
  if (format === "png") return { width: view.getUint32(16), height: view.getUint32(20), exif: {} };
  if (format === "gif") return { width: view.getUint16(6, true), height: view.getUint16(8, true), exif: {} };
  if (format === "bmp") return { width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)), exif: {} };
  return format === "jpeg" ? jpegHeader(bytes) : null;
}

/** Koduje obraz rastrowy jako BMP 24-bitowy: wejście rozpoznawania tekstu bez kodeka. */
function encodeBmp(bitmap: Bitmap): Uint8Array {
  const row = (bitmap.width * 3 + 3) & ~3;
  const bytes = new Uint8Array(54 + row * bitmap.height);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x42;
  bytes[1] = 0x4d;
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, bitmap.width, true);
  view.setInt32(22, -bitmap.height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, row * bitmap.height, true);
  for (let y = 0; y < bitmap.height; y += 1) {
    for (let x = 0; x < bitmap.width; x += 1) {
      const source = (y * bitmap.width + x) * 4;
      const target = 54 + y * row + x * 3;
      bytes[target] = bitmap.rgba[source + 2] ?? 0;
      bytes[target + 1] = bitmap.rgba[source + 1] ?? 0;
      bytes[target + 2] = bitmap.rgba[source] ?? 0;
    }
  }
  return bytes;
}

export { encodeBmp, imageHeader, sniff };
export type { FileKind, FileType, ImageHeader };
