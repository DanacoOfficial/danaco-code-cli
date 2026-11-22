// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: enhance (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł naprawia i poprawia obraz. Wykonuje prostowanie pochylenia, odszumianie, wyrównanie tła
//   dokumentu, rozciągnięcie kontrastu, wyostrzanie i powiększanie. Powiększanie korzysta z sieci Real-ESRGAN,
//   gdy sieć jest dostępna, a w przeciwnym razie z interpolacji. Ten sam potok przygotowuje skan przed
//   rozpoznawaniem tekstu i obsługuje polecenie poprawy obrazu.
// Zależności: moduły `imaging` i `backends/esrgan` oraz definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { SCALE } from "./backends/esrgan.ts";
import type { Bitmap, ImageUpscaler } from "./backends/types.ts";
import { denoise, estimateDeskewAngle, flattenBackground, fromGray, resizeArea, resizeBilinear, rotate, sharpen, stretchContrast, toGray } from "./imaging.ts";
import type { GrayImage } from "./imaging.ts";

/** Interfejs opisuje operacje poprawy obrazu; każda jest włączana osobno. */
interface EnhanceOptions {
  deskew: boolean;
  denoise: boolean;
  flatten: boolean;
  contrast: boolean;
  sharpen: boolean;
  /** Współczynnik powiększenia od 1 do 4; wartość 1 oznacza brak powiększania. */
  scale: number;
}

/** Interfejs opisuje przebieg poprawy obrazu: wykonane kroki i zmierzone wielkości. */
interface EnhanceReport {
  steps: string[];
  deskewDegrees: number;
  noise: number;
  neural: boolean;
  width: number;
  height: number;
}

/** Stała określa największą liczbę pikseli obrazu przekazywanego sieci powiększającej. */
const NEURAL_MAX_INPUT_PIXELS = 1_200_000;

/**
 * Powiększa obraz w odcieniach szarości: siecią Real-ESRGAN, gdy jest dostępna, a poza tym interpolacją.
 * Sieć powiększa czterokrotnie, więc wynik o mniejszym współczynniku jest pomniejszany uśrednianiem powierzchni.
 *
 * @param gray Obraz źródłowy.
 * @param factor Współczynnik powiększenia większy od 1.
 * @param upscaler Sieć powiększająca albo `null`.
 * @param signal Sygnał zatrzymania.
 * @returns Obraz powiększony oraz znacznik użycia sieci.
 */
async function upscaleGray(gray: GrayImage, factor: number, upscaler: ImageUpscaler | null, signal?: AbortSignal): Promise<{ image: GrayImage; neural: boolean }> {
  const width = Math.round(gray.width * factor);
  const height = Math.round(gray.height * factor);
  if (upscaler === null || gray.width * gray.height > NEURAL_MAX_INPUT_PIXELS) return { image: resizeBilinear(gray, width, height), neural: false };
  const large = toGray(await upscaler.upscale(fromGray(gray), signal));
  return { image: factor >= SCALE ? large : resizeArea(large, width, height), neural: true };
}

function planeOf(bitmap: Bitmap, channel: number): GrayImage {
  const data = new Float32Array(bitmap.width * bitmap.height);
  for (let index = 0; index < data.length; index += 1) data[index] = bitmap.rgba[index * 4 + channel] ?? 0;
  return { width: bitmap.width, height: bitmap.height, data };
}

function bitmapOfPlanes(planes: readonly GrayImage[]): Bitmap {
  const first = planes[0];
  if (first === undefined) throw new Error("obraz bez kanałów");
  const rgba = new Uint8Array(first.width * first.height * 4);
  for (let index = 0; index < first.data.length; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) rgba[index * 4 + channel] = Math.max(0, Math.min(255, Math.round((planes[channel] ?? first).data[index] ?? 0)));
    rgba[index * 4 + 3] = 255;
  }
  return { width: first.width, height: first.height, rgba };
}

/**
 * Poprawia obraz kolorowy albo w odcieniach szarości wskazanymi operacjami. Kąt pochylenia i zakres kontrastu są
 * wyznaczane z jasności obrazu i stosowane do wszystkich kanałów, więc kolory nie zmieniają odcienia.
 *
 * @param bitmap Obraz źródłowy RGBA.
 * @param options Operacje do wykonania.
 * @param upscaler Sieć powiększająca albo `null`.
 * @param signal Sygnał zatrzymania.
 * @returns Obraz poprawiony i raport z przebiegu.
 */
async function enhanceBitmap(bitmap: Bitmap, options: EnhanceOptions, upscaler: ImageUpscaler | null, signal?: AbortSignal): Promise<{ bitmap: Bitmap; report: EnhanceReport }> {
  const report: EnhanceReport = { steps: [], deskewDegrees: 0, noise: 0, neural: false, width: bitmap.width, height: bitmap.height };
  let planes = [planeOf(bitmap, 0), planeOf(bitmap, 1), planeOf(bitmap, 2)];
  if (options.deskew) {
    const angle = estimateDeskewAngle(toGray(bitmap));
    report.deskewDegrees = angle;
    if (angle !== 0) {
      planes = planes.map((plane) => rotate(plane, angle));
      report.steps.push(`prostowanie o ${angle}°`);
    }
  }
  if (options.denoise) {
    const results = planes.map((plane) => denoise(plane));
    report.noise = Math.round(Math.max(...results.map((item) => item.noise)) * 10) / 10;
    if (results.some((item) => item.image !== planes[results.indexOf(item)])) report.steps.push(`odszumianie (szum ${report.noise})`);
    planes = results.map((item) => item.image);
  }
  if (options.flatten) {
    planes = planes.map((plane) => flattenBackground(plane));
    report.steps.push("wyrównanie tła");
  }
  if (options.contrast) {
    planes = planes.map((plane) => stretchContrast(plane));
    report.steps.push("rozciągnięcie kontrastu");
  }
  let result = bitmapOfPlanes(planes);
  if (options.scale > 1) {
    const grayPlanes = planes;
    const first = grayPlanes[0];
    if (first !== undefined && upscaler !== null && first.width * first.height <= NEURAL_MAX_INPUT_PIXELS) {
      const large = await upscaler.upscale(result, signal);
      const width = Math.round(first.width * options.scale);
      const height = Math.round(first.height * options.scale);
      result = options.scale >= SCALE ? large : bitmapOfPlanes([0, 1, 2].map((channel) => resizeArea(planeOf(large, channel), width, height)));
      report.neural = true;
    } else {
      result = bitmapOfPlanes(planes.map((plane) => resizeBilinear(plane, Math.round(plane.width * options.scale), Math.round(plane.height * options.scale))));
    }
    report.steps.push(`powiększenie ${options.scale}× (${report.neural ? "sieć Real-ESRGAN" : "interpolacja"})`);
  }
  if (options.sharpen) {
    result = bitmapOfPlanes([0, 1, 2].map((channel) => sharpen(planeOf(result, channel), report.neural ? 0.3 : 0.8)));
    report.steps.push("wyostrzanie");
  }
  report.width = result.width;
  report.height = result.height;
  return { bitmap: result, report };
}

/**
 * Przygotowuje skan do rozpoznawania tekstu: prostuje, odszumia, wyrównuje tło i rozciąga kontrast. Wynik jest
 * obrazem w odcieniach szarości.
 *
 * @param bitmap Obraz źródłowy.
 * @returns Obraz przygotowany i raport z przebiegu.
 */
function prepareForOcr(bitmap: Bitmap): { gray: GrayImage; report: EnhanceReport } {
  const report: EnhanceReport = { steps: [], deskewDegrees: 0, noise: 0, neural: false, width: bitmap.width, height: bitmap.height };
  let gray = toGray(bitmap);
  const angle = estimateDeskewAngle(gray);
  report.deskewDegrees = angle;
  if (angle !== 0) {
    gray = rotate(gray, angle);
    report.steps.push(`prostowanie o ${angle}°`);
  }
  const cleaned = denoise(gray);
  report.noise = Math.round(cleaned.noise * 10) / 10;
  if (cleaned.image !== gray) report.steps.push(`odszumianie (szum ${report.noise})`);
  gray = stretchContrast(flattenBackground(cleaned.image));
  report.steps.push("wyrównanie tła i kontrastu");
  report.width = gray.width;
  report.height = gray.height;
  return { gray, report };
}

export { NEURAL_MAX_INPUT_PIXELS, enhanceBitmap, prepareForOcr, upscaleGray };
export type { EnhanceOptions, EnhanceReport };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
