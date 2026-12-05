// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/attach/detect.ts
// Responsibility:   moduł ustala format, typ MIME i kategorię pliku na podstawie sygnatur zawartości oraz dekoduje treść tekstową i rozpoznaje podtypy archiwów ZIP.
// Dependencies:     moduł nie korzysta z innych modułów produktu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Kategoria pliku ustalona z zawartości. */
type Category = "text" | "image" | "audio" | "video" | "document" | "archive" | "executable" | "font" | "data" | "binary";

/** Wynik rozpoznania pliku: kategoria, krótka nazwa formatu i pozostałe dane. */
interface Detected {
  category: Category;
  /** Krótka nazwa formatu, na przykład `png`, `zip`, `elf`, `plain`. */
  format: string;
  mime: string;
  /** Czy treść jest tekstem możliwym do pokazania. */
  text: boolean;
}

/** Sygnatura: przesunięcie, bajty w zapisie szesnastkowym, format, typ MIME, kategoria. */
type Signature = readonly [number, string, string, string, Category];

const STRONG: readonly Signature[] = [
  [0, "89504e470d0a1a0a", "png", "image/png", "image"],
  [0, "ffd8ff", "jpeg", "image/jpeg", "image"],
  [0, "474946383761", "gif", "image/gif", "image"],
  [0, "474946383961", "gif", "image/gif", "image"],
  [0, "49492a00", "tiff", "image/tiff", "image"],
  [0, "4d4d002a", "tiff", "image/tiff", "image"],
  [0, "38425053", "psd", "image/vnd.adobe.photoshop", "image"],
  [0, "25504446", "pdf", "application/pdf", "document"],
  [0, "d0cf11e0a1b11ae1", "ole", "application/x-ole-storage", "document"],
  [0, "7b5c72746631", "rtf", "application/rtf", "document"],
  [0, "504b0304", "zip", "application/zip", "archive"],
  [0, "504b0506", "zip", "application/zip", "archive"],
  [0, "504b0708", "zip", "application/zip", "archive"],
  [0, "1f8b", "gzip", "application/gzip", "archive"],
  [0, "425a68", "bzip2", "application/x-bzip2", "archive"],
  [0, "fd377a585a00", "xz", "application/x-xz", "archive"],
  [0, "28b52ffd", "zstd", "application/zstd", "archive"],
  [0, "377abcaf271c", "7z", "application/x-7z-compressed", "archive"],
  [0, "526172211a07", "rar", "application/vnd.rar", "archive"],
  [257, "7573746172", "tar", "application/x-tar", "archive"],
  [0, "7f454c46", "elf", "application/x-elf", "executable"],
  [0, "0061736d", "wasm", "application/wasm", "executable"],
  [0, "cafebabe", "class", "application/java-vm", "executable"],
  [0, "feedface", "macho", "application/x-mach-binary", "executable"],
  [0, "feedfacf", "macho", "application/x-mach-binary", "executable"],
  [0, "cefaedfe", "macho", "application/x-mach-binary", "executable"],
  [0, "cffaedfe", "macho", "application/x-mach-binary", "executable"],
  [0, "494433", "mp3", "audio/mpeg", "audio"],
  [0, "664c6143", "flac", "audio/flac", "audio"],
  [0, "4f676753", "ogg", "audio/ogg", "audio"],
  [0, "1a45dfa3", "matroska", "video/x-matroska", "video"],
  [0, "53514c69746520666f726d6174203300", "sqlite", "application/vnd.sqlite3", "data"],
  [0, "774f4646", "woff", "font/woff", "font"],
  [0, "774f4632", "woff2", "font/woff2", "font"],
  [0, "4f54544f", "otf", "font/otf", "font"],
  [0, "0001000000", "ttf", "font/ttf", "font"],
];

/** Sygnatury dwubajtowe sprawdzane dopiero wtedy, gdy treść nie jest tekstem. */
const WEAK: readonly Signature[] = [
  [0, "4d5a", "pe", "application/vnd.microsoft.portable-executable", "executable"],
  [0, "424d", "bmp", "image/bmp", "image"],
  [0, "fffb", "mp3", "audio/mpeg", "audio"],
  [0, "fff3", "mp3", "audio/mpeg", "audio"],
  [0, "00000100", "ico", "image/x-icon", "image"],
];

const RIFF: Readonly<Record<string, Detected>> = {
  WAVE: { category: "audio", format: "wav", mime: "audio/wav", text: false },
  "AVI ": { category: "video", format: "avi", mime: "video/x-msvideo", text: false },
  WEBP: { category: "image", format: "webp", mime: "image/webp", text: false },
};

const BRANDS: Readonly<Record<string, Detected>> = {
  avif: { category: "image", format: "avif", mime: "image/avif", text: false },
  heic: { category: "image", format: "heic", mime: "image/heic", text: false },
  heix: { category: "image", format: "heic", mime: "image/heic", text: false },
  mif1: { category: "image", format: "heic", mime: "image/heic", text: false },
  "M4A ": { category: "audio", format: "m4a", mime: "audio/mp4", text: false },
  "qt  ": { category: "video", format: "mov", mime: "video/quicktime", text: false },
};

const SAMPLE = 8192;
const JSON_LIMIT = 1024 * 1024;

function hasBytes(bytes: Uint8Array, offset: number, hex: string): boolean {
  const length = hex.length / 2;
  if (bytes.length < offset + length) return false;
  for (let index = 0; index < length; index += 1) {
    if (bytes[offset + index] !== Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)) return false;
  }
  return true;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, Math.min(end, bytes.length)));
}

function fromTable(bytes: Uint8Array, table: readonly Signature[]): Detected | null {
  const hit = table.find(([offset, hex]) => hasBytes(bytes, offset, hex));
  return hit === undefined ? null : { category: hit[4], format: hit[2], mime: hit[3], text: false };
}

/** Kontenery o wspólnej sygnaturze: RIFF i ISO BMFF rozróżnia znacznik wewnętrzny. */
function container(bytes: Uint8Array): Detected | null {
  if (hasBytes(bytes, 0, "52494646")) return RIFF[ascii(bytes, 8, 12)] ?? null;
  if (!hasBytes(bytes, 4, "66747970")) return null;
  return BRANDS[ascii(bytes, 8, 12)] ?? { category: "video", format: "mp4", mime: "video/mp4", text: false };
}

/** Ocenia, czy treść jest tekstem: znacznik kolejności bajtów albo poprawne UTF-8 bez bajtu zerowego. */
function isText(bytes: Uint8Array): boolean {
  if (hasBytes(bytes, 0, "fffe") || hasBytes(bytes, 0, "feff")) return true;
  const sample = bytes.subarray(0, SAMPLE);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample, { stream: sample.length < bytes.length });
    return true;
  } catch {
    return false;
  }
}

/** Dekoduje treść tekstową; UTF-16 rozpoznaje po znaczniku kolejności bajtów. */
function decode(bytes: Uint8Array): string {
  if (hasBytes(bytes, 0, "fffe")) return new TextDecoder("utf-16le").decode(bytes);
  if (hasBytes(bytes, 0, "feff")) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

function isJson(bytes: Uint8Array, head: string): boolean {
  if (bytes.length > JSON_LIMIT || !/^[[{]/.test(head)) return false;
  try {
    JSON.parse(decode(bytes));
    return true;
  } catch {
    return false;
  }
}

function textual(bytes: Uint8Array): Detected {
  const head = decode(bytes.subarray(0, 512)).replace(/^\uFEFF/, "").trimStart();
  const lower = head.toLowerCase();
  if (head.startsWith("#!")) return { category: "executable", format: "script", mime: "text/x-script", text: true };
  if (lower.startsWith("<svg") || (lower.startsWith("<?xml") && lower.includes("<svg"))) return { category: "image", format: "svg", mime: "image/svg+xml", text: true };
  if (lower.startsWith("<!doctype html") || lower.startsWith("<html")) return { category: "text", format: "html", mime: "text/html", text: true };
  if (lower.startsWith("<?xml")) return { category: "text", format: "xml", mime: "application/xml", text: true };
  if (isJson(bytes, head)) return { category: "text", format: "json", mime: "application/json", text: true };
  return { category: "text", format: "plain", mime: "text/plain", text: true };
}

/** Rozpoznaje typ pliku wyłącznie po zawartości; nazwa i rozszerzenie nie biorą udziału. */
function detect(bytes: Uint8Array): Detected {
  if (bytes.length === 0) return { category: "data", format: "empty", mime: "application/x-empty", text: false };
  const strong = fromTable(bytes, STRONG) ?? container(bytes);
  if (strong !== null) return strong.format === "rtf" ? { ...strong, text: true } : strong;
  if (isText(bytes)) return textual(bytes);
  return fromTable(bytes, WEAK) ?? { category: "binary", format: "binary", mime: "application/octet-stream", text: false };
}

/** Dokumenty biurowe i pakiety są archiwami ZIP; rozróżnia je spis treści. */
function refineZip(names: readonly string[]): Detected | null {
  const has = (prefix: string): boolean => names.some((name) => name.startsWith(prefix));
  if (has("word/")) return { category: "document", format: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", text: false };
  if (has("xl/")) return { category: "document", format: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", text: false };
  if (has("ppt/")) return { category: "document", format: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", text: false };
  if (has("META-INF/container.xml")) return { category: "document", format: "epub", mime: "application/epub+zip", text: false };
  if (names.includes("mimetype") && names.includes("content.xml")) return { category: "document", format: "odf", mime: "application/vnd.oasis.opendocument", text: false };
  if (names.includes("AndroidManifest.xml")) return { category: "executable", format: "apk", mime: "application/vnd.android.package-archive", text: false };
  if (has("META-INF/MANIFEST.MF")) return { category: "executable", format: "jar", mime: "application/java-archive", text: false };
  return null;
}

export { detect, decode, refineZip };
export type { Category, Detected };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
