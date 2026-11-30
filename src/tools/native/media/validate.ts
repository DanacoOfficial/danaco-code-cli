// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: validate (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł kontroluje budowę plików obrazów oraz kontenerów dźwięku i obrazu
//   wideo przed przekazaniem ich do bibliotek dekodujących; wykrywa pliki ucięte, niespójne
//   nagłówki, błędne sumy kontrolne oraz brak wymaganych struktur, dzieląc pracę na odcinki.
// Zależności: typ `FileType` z modułu rozpoznawania typu pliku, funkcje skrótu ze środowiska
//   wykonawczego oraz moduł `node:fs`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, openSync, readSync } from "node:fs";
import type { FileType } from "./sniff.ts";

const PNG_SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const BMP_HEADERS: readonly number[] = [12, 40, 52, 56, 108, 124];
const BMP_DEPTHS: readonly number[] = [1, 4, 8, 16, 24, 32];
/** Najdłuższy odcinek pracy bez oddania pętli zdarzeń, w milisekundach. */
const SLICE_MS = 8;
const CRC_STEP = 1024 * 1024;
/** Największa liczba pudełek najwyższego poziomu pliku MP4 objęta kontrolą. */
const BOX_LIMIT = 10_000;

/**
 * Oddaje sterowanie pętli zdarzeń, umożliwiając obsłużenie oczekujących zadań przed wznowieniem.
 *
 * @returns Obietnica rozwiązywana po oddaniu sterowania pętli zdarzeń.
 */
function pause(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Licznik czasu odcinka pracy. Metoda `turn` oddaje pętlę zdarzeń po przekroczeniu progu czasu,
 * dzięki czemu długotrwałe obliczenia nie blokują obsługi innych zadań.
 */
class Slice {
  private mark = performance.now();

  /**
   * Oddaje pętlę zdarzeń, gdy od ostatniego oddania upłynął czas przekraczający próg odcinka.
   *
   * @returns Obietnica rozwiązywana po ewentualnym oddaniu sterowania.
   */
  async turn(): Promise<void> {
    if (performance.now() - this.mark < SLICE_MS) return;
    await pause();
    this.mark = performance.now();
  }
}

/**
 * Odczytuje fragment bufora jako ciąg znaków ASCII.
 *
 * @param bytes Bufor bajtów źródłowych.
 * @param start Pozycja pierwszego bajtu do odczytu.
 * @param length Liczba odczytywanych bajtów.
 * @returns Ciąg znaków ASCII odpowiadający odczytanym bajtom.
 */
function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

/**
 * Tworzy widok `DataView` obejmujący cały zakres przekazanego bufora.
 *
 * @param bytes Bufor bajtów źródłowych.
 * @returns Widok danych umożliwiający odczyt wartości wielobajtowych.
 */
function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
}

/**
 * Oblicza sumę kontrolną CRC-32 bufora odcinkami, oddając pętlę zdarzeń między odcinkami.
 *
 * @param bytes Bufor bajtów źródłowych.
 * @param slice Licznik czasu odcinka dzielący obliczenie na części.
 * @returns Suma kontrolna CRC-32 bufora.
 */
async function crc32(bytes: Uint8Array, slice: Slice): Promise<number> {
  let sum = 0;
  for (let start = 0; start < bytes.length; start += CRC_STEP) {
    sum = Bun.hash.crc32(bytes.subarray(start, start + CRC_STEP), sum);
    await slice.turn();
  }
  return sum;
}

/**
 * Sprawdza sygnaturę oraz blok nagłówka IHDR pliku PNG.
 *
 * @param bytes Bufor bajtów pliku.
 * @returns Opis uszkodzenia nagłówka albo pusty tekst, gdy nagłówek jest poprawny.
 */
function pngHeader(bytes: Uint8Array): string {
  if (bytes.length < 33 || !PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return "sygnatura PNG niepełna albo plik ucięty w nagłówku";
  const view = viewOf(bytes);
  if (view.getUint32(8) !== 13 || ascii(bytes, 12, 4) !== "IHDR") return "brak bloku nagłówka IHDR";
  return view.getUint32(16) === 0 || view.getUint32(20) === 0 ? "wymiary obrazu równe zeru" : "";
}

/**
 * Sprawdza bloki pliku PNG: długości, sumy kontrolne, obecność danych obrazu oraz blok końcowy.
 *
 * @param bytes Bufor bajtów pliku.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa pliku jest poprawna.
 */
async function pngDamage(bytes: Uint8Array): Promise<string> {
  const header = pngHeader(bytes);
  if (header !== "") return header;
  const view = viewOf(bytes);
  const slice = new Slice();
  let data = false;
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const end = offset + 12 + view.getUint32(offset);
    const type = ascii(bytes, offset + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(type)) return "blok o niepoprawnej nazwie na pozycji " + offset;
    if (end > bytes.length) return "plik ucięty w bloku " + type;
    if ((await crc32(bytes.subarray(offset + 4, end - 4), slice)) !== view.getUint32(end - 4)) return "błędna suma kontrolna bloku " + type;
    if (type === "IEND") return data ? "" : "brak danych obrazu";
    data ||= type === "IDAT";
    offset = end;
  }
  return "plik ucięty: brak bloku końcowego IEND";
}

/**
 * Sprawdza, czy znacznik JPEG oznacza nagłówek ramki zawierający wymiary obrazu.
 *
 * @param marker Wartość znacznika segmentu.
 * @returns Wartość logiczna informująca, czy znacznik oznacza nagłówek ramki.
 */
function jpegFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
}

/**
 * Sprawdza, czy znacznik JPEG jest znacznikiem samodzielnym bez segmentu danych.
 *
 * @param marker Wartość znacznika segmentu.
 * @returns Wartość logiczna informująca, czy znacznik jest samodzielny.
 */
function jpegStandalone(marker: number): boolean {
  return marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
}

/**
 * Sprawdza, czy za zadaną pozycją występuje znacznik końca obrazu JPEG.
 *
 * @param bytes Bufor bajtów pliku.
 * @param from Pozycja, od której poszukiwany jest znacznik końca.
 * @returns Wartość logiczna informująca o obecności znacznika końca za zadaną pozycją.
 */
function jpegTail(bytes: Uint8Array, from: number): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).lastIndexOf(Buffer.from([0xff, 0xd9])) > from;
}

/**
 * Ocenia koniec nagłówków JPEG: wymaga nagłówka ramki z wymiarami oraz obecności znacznika końca
 * obrazu po początku danych.
 *
 * @param bytes Bufor bajtów pliku.
 * @param marker Wartość znacznika napotkanego segmentu.
 * @param offset Pozycja napotkanego znacznika.
 * @param framed Znacznik obecności wcześniejszego nagłówka ramki z wymiarami.
 * @returns Opis uszkodzenia albo pusty tekst, gdy zakończenie nagłówków jest poprawne.
 */
function jpegEnd(bytes: Uint8Array, marker: number, offset: number, framed: boolean): string {
  if (!framed) return "brak nagłówka ramki z wymiarami obrazu";
  return marker === 0xd9 || jpegTail(bytes, offset) ? "" : "plik ucięty: brak znacznika końca obrazu";
}

/**
 * Sprawdza, czy segment ramki JPEG podaje wysokość i szerokość większe od zera.
 *
 * @param view Widok danych pliku.
 * @param offset Pozycja segmentu ramki.
 * @param length Długość segmentu ramki.
 * @returns Wartość logiczna informująca, czy ramka podaje poprawne wymiary.
 */
function jpegSized(view: DataView, offset: number, length: number): boolean {
  return length >= 7 && view.getUint16(offset + 5) > 0 && view.getUint16(offset + 7) > 0;
}

/**
 * Sprawdza segmenty pliku JPEG: obecność nagłówka ramki z wymiarami oraz znacznika końca obrazu.
 *
 * @param bytes Bufor bajtów pliku.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa pliku jest poprawna.
 */
function jpegDamage(bytes: Uint8Array): string {
  const view = viewOf(bytes);
  let framed = false;
  let offset = 2;
  while (offset + 2 <= bytes.length) {
    const marker = bytes[offset + 1] ?? 0;
    if (bytes[offset] !== 0xff) return "niepoprawny znacznik segmentu na pozycji " + offset;
    if (marker === 0xd9 || marker === 0xda) return jpegEnd(bytes, marker, offset, framed);
    if (jpegStandalone(marker)) {
      offset += marker === 0xff ? 1 : 2;
      continue;
    }
    const length = offset + 4 <= bytes.length ? view.getUint16(offset + 2) : 0;
    if (length < 2 || offset + 2 + length > bytes.length) return "plik ucięty w segmencie nagłówka";
    if (jpegFrame(marker)) framed = jpegSized(view, offset, length);
    offset += 2 + length;
  }
  return "plik ucięty: brak danych obrazu";
}

/**
 * Sprawdza dane obrazu BMP z nagłówkiem 40-bajtowym lub dłuższym: wymiary, głębię barw,
 * położenie danych oraz ich rozmiar.
 *
 * @param bytes Bufor bajtów pliku.
 * @param view Widok danych pliku.
 * @param header Długość nagłówka informacyjnego BMP.
 * @returns Opis uszkodzenia albo pusty tekst, gdy dane obrazu są poprawne.
 */
function bmpData(bytes: Uint8Array, view: DataView, header: number): string {
  const [width, height, depth, compression, start] = [view.getInt32(18, true), Math.abs(view.getInt32(22, true)), view.getUint16(28, true), view.getUint32(30, true), view.getUint32(10, true)];
  if (width <= 0 || height === 0) return "wymiary obrazu równe zeru albo ujemne";
  if (!BMP_DEPTHS.includes(depth)) return "niepoprawna głębia barw " + depth;
  if (start < 14 + header || start > bytes.length) return "położenie danych obrazu poza plikiem";
  const expected = (((width * depth + 31) >>> 5) << 2) * height;
  const plain = compression === 0 || compression === 3;
  return plain && start + expected > bytes.length ? "plik ucięty: dane obrazu mają " + (bytes.length - start) + " B zamiast " + expected + " B" : "";
}

/**
 * Sprawdza budowę pliku BMP: nagłówek informacyjny oraz dane obrazu.
 *
 * @param bytes Bufor bajtów pliku.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa pliku jest poprawna.
 */
function bmpDamage(bytes: Uint8Array): string {
  if (bytes.length < 26) return "plik ucięty w nagłówku";
  const view = viewOf(bytes);
  const header = view.getUint32(14, true);
  if (!BMP_HEADERS.includes(header) || bytes.length < 14 + header) return "niepoprawny nagłówek BMP";
  if (header !== 12) return bmpData(bytes, view, header);
  return view.getUint16(18, true) === 0 || view.getUint16(20, true) === 0 ? "wymiary obrazu równe zeru" : "";
}

/**
 * Sprawdza budowę pliku WebP: zgodność deklarowanego rozmiaru oraz obecność bloku obrazu.
 *
 * @param bytes Bufor bajtów pliku.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa pliku jest poprawna.
 */
function webpDamage(bytes: Uint8Array): string {
  if (bytes.length < 30) return "plik ucięty w nagłówku";
  const view = viewOf(bytes);
  const declared = view.getUint32(4, true) + 8;
  if (declared > bytes.length) return "plik ucięty: nagłówek deklaruje " + declared + " B, plik ma " + bytes.length + " B";
  if (!["VP8 ", "VP8L", "VP8X"].includes(ascii(bytes, 12, 4))) return "brak bloku obrazu VP8";
  return 20 + view.getUint32(16, true) > bytes.length ? "plik ucięty w bloku obrazu" : "";
}

/**
 * Sprawdza budowę pliku GIF: obecność nagłówka oraz niezerowe wymiary obrazu.
 *
 * @param bytes Bufor bajtów pliku.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa pliku jest poprawna.
 */
function gifDamage(bytes: Uint8Array): string {
  if (bytes.length < 13) return "plik ucięty w nagłówku";
  const view = viewOf(bytes);
  return view.getUint16(6, true) === 0 || view.getUint16(8, true) === 0 ? "wymiary obrazu równe zeru" : "";
}

/**
 * Sprawdza budowę pliku TIFF: obecność nagłówka oraz położenie katalogu obrazu w granicach pliku.
 *
 * @param bytes Bufor bajtów pliku.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa pliku jest poprawna.
 */
function tiffDamage(bytes: Uint8Array): string {
  if (bytes.length < 8) return "plik ucięty w nagłówku";
  const directory = viewOf(bytes).getUint32(4, bytes[0] === 0x49);
  return directory < 8 || directory + 2 > bytes.length ? "plik ucięty: katalog obrazu poza plikiem" : "";
}

/**
 * Kontroluje budowę pliku obrazu w zależności od jego formatu.
 *
 * @param bytes Bufor bajtów pliku.
 * @param format Nazwa formatu obrazu.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa pliku jest poprawna albo format nie jest
 *   objęty kontrolą.
 */
async function imageDamage(bytes: Uint8Array, format: string): Promise<string> {
  if (format === "png") return pngDamage(bytes);
  if (format === "jpeg") return jpegDamage(bytes);
  if (format === "bmp") return bmpDamage(bytes);
  if (format === "webp") return webpDamage(bytes);
  if (format === "gif") return gifDamage(bytes);
  return format === "tiff" ? tiffDamage(bytes) : "";
}

/**
 * Odczytuje fragment pliku o zadanej długości z podanej pozycji.
 *
 * @param descriptor Deskryptor otwartego pliku.
 * @param position Pozycja pierwszego bajtu do odczytu.
 * @param length Żądana liczba bajtów.
 * @returns Bufor odczytanych bajtów, nie dłuższy niż liczba bajtów dostępnych od pozycji.
 */
function readAt(descriptor: number, position: number, length: number): Uint8Array {
  const buffer = new Uint8Array(length);
  return buffer.subarray(0, readSync(descriptor, buffer, 0, length, position));
}

/**
 * Kontroluje budowę kontenera RIFF obejmującego formaty WAV oraz AVI: deklarowany rozmiar nie może
 * przekraczać rzeczywistego rozmiaru pliku.
 *
 * @param descriptor Deskryptor otwartego pliku.
 * @param size Rzeczywisty rozmiar pliku w bajtach.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa kontenera jest poprawna albo rozmiar jest
 *   oznaczony jako nieznany.
 */
function riffDamage(descriptor: number, size: number): string {
  const head = readAt(descriptor, 0, 12);
  if (head.length < 12) return "plik ucięty w nagłówku";
  const declared = viewOf(head).getUint32(4, true);
  // Wartości 0 i 0xFFFFFFFF zapisuje rejestrator strumieniowy: rozmiar nieznany.
  if (declared === 0 || declared === 0xffffffff) return "";
  return declared + 8 > size + 1 ? "plik ucięty: nagłówek deklaruje " + (declared + 8) + " B, plik ma " + size + " B" : "";
}

/**
 * Odczytuje długość pudełka kontenera ISO, obsługując wartości rozszerzone oraz długość do końca
 * pliku.
 *
 * @param head Początkowe bajty nagłówka pudełka.
 * @param remaining Liczba bajtów pozostałych do końca pliku od początku pudełka.
 * @returns Długość pudełka w bajtach.
 */
function boxSize(head: Uint8Array, remaining: number): number {
  const view = viewOf(head);
  const short = view.getUint32(0);
  if (short === 0) return remaining;
  return short === 1 && head.length >= 16 ? Number(view.getBigUint64(8)) : short;
}

/**
 * Kontroluje budowę kontenera ISO obejmującego formaty MP4, MOV oraz M4A: pudełka najwyższego
 * poziomu mieszczą się w pliku, a plik zawiera indeks `moov`.
 *
 * @param descriptor Deskryptor otwartego pliku.
 * @param size Rzeczywisty rozmiar pliku w bajtach.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa kontenera jest poprawna.
 */
function isoDamage(descriptor: number, size: number): string {
  let index = false;
  let offset = 0;
  for (let count = 0; offset < size && count < BOX_LIMIT; count += 1) {
    const head = readAt(descriptor, offset, 16);
    if (head.length < 8) return "plik ucięty w nagłówku pudełka na pozycji " + offset;
    const type = ascii(head, 4, 4);
    const length = boxSize(head, size - offset);
    if (length < 8) return "pudełko " + type + " o niepoprawnej długości";
    if (offset + length > size) return "plik ucięty w pudełku " + type + ": brakuje " + (offset + length - size) + " B";
    index ||= type === "moov";
    offset += length;
  }
  return index ? "" : "brak indeksu moov";
}

const ISO_FORMATS: readonly string[] = ["mp4", "mov", "m4a", "heif", "avif"];

/**
 * Kontroluje budowę kontenera dźwięku albo obrazu wideo na podstawie nagłówków, bez odczytu danych
 * strumieni.
 *
 * @param path Bezwzględna ścieżka pliku.
 * @param size Rzeczywisty rozmiar pliku w bajtach.
 * @param type Typ pliku rozpoznany na podstawie jego treści.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa kontenera jest poprawna albo typ nie jest
 *   objęty kontrolą.
 */
function containerDamage(path: string, size: number, type: FileType): string {
  const riff = type.format === "wav" || type.format === "avi";
  const iso = ISO_FORMATS.includes(type.format) && type.kind !== "image";
  if (!riff && !iso) return "";
  const descriptor = openSync(path, "r");
  try {
    return riff ? riffDamage(descriptor, size) : isoDamage(descriptor, size);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Kontroluje budowę pliku przed przekazaniem go do bibliotek dekodujących.
 *
 * @param path Bezwzględna ścieżka pliku.
 * @param size Rzeczywisty rozmiar pliku w bajtach.
 * @param type Typ pliku rozpoznany na podstawie jego treści.
 * @returns Opis uszkodzenia albo pusty tekst, gdy budowa pliku jest poprawna albo nie jest objęta
 *   kontrolą.
 */
async function fileDamage(path: string, size: number, type: FileType): Promise<string> {
  if (type.kind !== "image") return containerDamage(path, size, type);
  if (ISO_FORMATS.includes(type.format)) return "";
  return imageDamage(new Uint8Array(await Bun.file(path).arrayBuffer()), type.format);
}

export { Slice, containerDamage, fileDamage, imageDamage, pause };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
