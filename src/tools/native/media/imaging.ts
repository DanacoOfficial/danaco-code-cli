// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: imaging (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł wykonuje operacje na pikselach obrazu w odcieniach szarości, które poprawiają
//   skan przed rozpoznawaniem tekstu i służą poleceniu poprawy obrazu: wyrównanie tła, rozciągnięcie
//   kontrastu, odszumianie, wyostrzanie, wykrycie i korekta pochylenia oraz skalowanie. Wszystkie operacje
//   działają w pamięci procesu, bez bibliotek natywnych, więc są takie same w każdym środowisku.
// Zależności: typ `Bitmap` z definicji backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Bitmap } from "./backends/types.ts";

/** Interfejs opisuje obraz w odcieniach szarości, którego wartości od 0 (czerń) do 255 (biel) leżą w kolejności wierszy. */
interface GrayImage {
  width: number;
  height: number;
  data: Float32Array;
}

/** Stała określa największy wymiar obrazu, przy którym wykrywanie pochylenia korzysta ze wszystkich pikseli tekstu. */
const SKEW_MAX_POINTS = 250_000;
/** Stała określa szerokość przedziału rzutu pikseli tekstu na oś pionową w pikselach; jest większa od kroku próbkowania. */
const SKEW_BIN = 3;
/** Stała określa największy kąt pochylenia, jaki moduł koryguje, w stopniach. */
const SKEW_LIMIT_DEGREES = 8;

/**
 * Zamienia obraz rastrowy na odcienie szarości; piksele przezroczyste są traktowane jak białe tło.
 *
 * @param bitmap Obraz RGBA.
 * @returns Obraz w odcieniach szarości.
 */
function toGray(bitmap: Bitmap): GrayImage {
  const { width, height, rgba } = bitmap;
  const data = new Float32Array(width * height);
  for (let index = 0; index < data.length; index += 1) {
    const offset = index * 4;
    const alpha = (rgba[offset + 3] ?? 255) / 255;
    const brightness = 0.299 * (rgba[offset] ?? 0) + 0.587 * (rgba[offset + 1] ?? 0) + 0.114 * (rgba[offset + 2] ?? 0);
    data[index] = brightness * alpha + 255 * (1 - alpha);
  }
  return { width, height, data };
}

/**
 * Zamienia obraz w odcieniach szarości na nieprzezroczysty obraz rastrowy RGBA.
 *
 * @param gray Obraz w odcieniach szarości.
 * @returns Obraz RGBA.
 */
function fromGray(gray: GrayImage): Bitmap {
  const rgba = new Uint8Array(gray.width * gray.height * 4);
  for (let index = 0; index < gray.data.length; index += 1) {
    const value = Math.max(0, Math.min(255, Math.round(gray.data[index] ?? 0)));
    rgba[index * 4] = value;
    rgba[index * 4 + 1] = value;
    rgba[index * 4 + 2] = value;
    rgba[index * 4 + 3] = 255;
  }
  return { width: gray.width, height: gray.height, rgba };
}

function clampIndex(value: number, limit: number): number {
  return value < 0 ? 0 : value >= limit ? limit - 1 : value;
}

/**
 * Rozmywa obraz filtrem uśredniającym o zadanym promieniu; krawędzie są uzupełniane najbliższym pikselem.
 *
 * @param gray Obraz źródłowy.
 * @param radius Promień okna w pikselach.
 * @returns Nowy obraz rozmyty.
 */
function boxBlur(gray: GrayImage, radius: number): GrayImage {
  const { width, height, data } = gray;
  const horizontal = new Float32Array(data.length);
  const window = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) sum += data[row + clampIndex(x, width)] ?? 0;
    for (let x = 0; x < width; x += 1) {
      horizontal[row + x] = sum / window;
      sum += (data[row + clampIndex(x + radius + 1, width)] ?? 0) - (data[row + clampIndex(x - radius, width)] ?? 0);
    }
  }
  const output = new Float32Array(data.length);
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) sum += horizontal[clampIndex(y, height) * width + x] ?? 0;
    for (let y = 0; y < height; y += 1) {
      output[y * width + x] = sum / window;
      sum += (horizontal[clampIndex(y + radius + 1, height) * width + x] ?? 0) - (horizontal[clampIndex(y - radius, height) * width + x] ?? 0);
    }
  }
  return { width, height, data: output };
}

/**
 * Rozmywa obraz przybliżeniem filtru Gaussa złożonym z trzech przebiegów filtru uśredniającego.
 *
 * @param gray Obraz źródłowy.
 * @param sigma Odchylenie standardowe w pikselach.
 * @returns Nowy obraz rozmyty.
 */
function gaussianBlur(gray: GrayImage, sigma: number): GrayImage {
  const radius = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2 - 0.5));
  return boxBlur(boxBlur(boxBlur(gray, radius), radius), radius);
}

function median9(values: Float32Array): number {
  const swap = (left: number, right: number): void => {
    const a = values[left] ?? 0;
    const b = values[right] ?? 0;
    if (a > b) {
      values[left] = b;
      values[right] = a;
    }
  };
  const network: ReadonlyArray<readonly [number, number]> = [[1, 2], [4, 5], [7, 8], [0, 1], [3, 4], [6, 7], [1, 2], [4, 5], [7, 8], [0, 3], [5, 8], [4, 7], [3, 6], [1, 4], [2, 5], [4, 7], [4, 2], [6, 4], [4, 2]];
  for (const [left, right] of network) swap(left, right);
  return values[4] ?? 0;
}

/**
 * Usuwa szum impulsowy filtrem medianowym o oknie 3×3.
 *
 * @param gray Obraz źródłowy.
 * @returns Nowy obraz po filtrowaniu.
 */
function medianFilter(gray: GrayImage): GrayImage {
  const { width, height, data } = gray;
  const output = new Float32Array(data.length);
  const window = new Float32Array(9);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let position = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const row = clampIndex(y + dy, height) * width;
        for (let dx = -1; dx <= 1; dx += 1) window[position++] = data[row + clampIndex(x + dx, width)] ?? 0;
      }
      output[y * width + x] = median9(window);
    }
  }
  return { width, height, data: output };
}

/**
 * Szacuje odchylenie standardowe szumu metodą opartą na filtrze Laplace'a, która pomija krawędzie tekstu.
 *
 * @param gray Obraz źródłowy.
 * @returns Oszacowane odchylenie standardowe szumu w skali 0–255.
 */
function estimateNoise(gray: GrayImage): number {
  const { width, height, data } = gray;
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const at = (dx: number, dy: number): number => data[(y + dy) * width + x + dx] ?? 0;
      const value = at(-1, -1) - 2 * at(0, -1) + at(1, -1) - 2 * at(-1, 0) + 4 * at(0, 0) - 2 * at(1, 0) + at(-1, 1) - 2 * at(0, 1) + at(1, 1);
      sum += Math.abs(value);
    }
  }
  return (Math.sqrt(Math.PI / 2) * sum) / (6 * (width - 2) * (height - 2));
}

/**
 * Usuwa szum z obrazu z siłą zależną od oszacowanego szumu. Obraz czysty pozostaje bez zmian, szum umiarkowany jest
 * rozmywany, a szum silny jest usuwany filtrem medianowym z następującym rozmyciem.
 *
 * @param gray Obraz źródłowy.
 * @returns Obraz po odszumianiu i oszacowany szum.
 */
function denoise(gray: GrayImage): { image: GrayImage; noise: number } {
  const noise = estimateNoise(gray);
  if (noise < 3) return { image: gray, noise };
  if (noise < 8) return { image: gaussianBlur(gray, 0.8), noise };
  return { image: gaussianBlur(medianFilter(gray), 1.0), noise };
}

/**
 * Wyrównuje nierówne oświetlenie: dzieli obraz przez jego silnie rozmyte tło i skaluje wynik do pełnego zakresu.
 *
 * @param gray Obraz źródłowy.
 * @returns Nowy obraz z wyrównanym tłem.
 */
function flattenBackground(gray: GrayImage): GrayImage {
  const radius = Math.max(8, Math.round(Math.min(gray.width, gray.height) / 12));
  const reduced = Math.max(1, Math.floor(Math.max(gray.width, gray.height) / 400));
  const small = resizeArea(gray, Math.max(1, Math.round(gray.width / reduced)), Math.max(1, Math.round(gray.height / reduced)));
  const blurred = boxBlur(boxBlur(small, Math.max(2, Math.round(radius / reduced))), Math.max(2, Math.round(radius / reduced)));
  const background = resizeBilinear(blurred, gray.width, gray.height);
  const data = new Float32Array(gray.data.length);
  for (let index = 0; index < data.length; index += 1) {
    const base = Math.max(1, background.data[index] ?? 255);
    data[index] = Math.min(255, ((gray.data[index] ?? 0) / base) * 245);
  }
  return { width: gray.width, height: gray.height, data };
}

/**
 * Rozciąga kontrast obrazu tak, aby wskazane percentyle jasności trafiły na czerń i biel.
 *
 * @param gray Obraz źródłowy.
 * @param low Dolny percentyl od 0 do 1.
 * @param high Górny percentyl od 0 do 1.
 * @returns Nowy obraz o rozciągniętym kontraście.
 */
function stretchContrast(gray: GrayImage, low = 0.01, high = 0.995): GrayImage {
  const histogram = new Uint32Array(256);
  for (const value of gray.data) histogram[Math.max(0, Math.min(255, Math.round(value)))] = (histogram[Math.max(0, Math.min(255, Math.round(value)))] ?? 0) + 1;
  const total = gray.data.length;
  const percentile = (share: number): number => {
    let seen = 0;
    for (let level = 0; level < 256; level += 1) {
      seen += histogram[level] ?? 0;
      if (seen >= share * total) return level;
    }
    return 255;
  };
  const bottom = percentile(low);
  const top = Math.max(bottom + 1, percentile(high));
  const data = new Float32Array(gray.data.length);
  for (let index = 0; index < data.length; index += 1) data[index] = Math.max(0, Math.min(255, (((gray.data[index] ?? 0) - bottom) / (top - bottom)) * 255));
  return { width: gray.width, height: gray.height, data };
}

/**
 * Wyostrza obraz maską wyostrzającą.
 *
 * @param gray Obraz źródłowy.
 * @param amount Siła wyostrzenia; wartość 1 daje dodanie pełnej różnicy względem obrazu rozmytego.
 * @param sigma Promień rozmycia maski w pikselach.
 * @returns Nowy obraz wyostrzony.
 */
function sharpen(gray: GrayImage, amount = 0.8, sigma = 1.2): GrayImage {
  const blurred = gaussianBlur(gray, sigma);
  const data = new Float32Array(gray.data.length);
  for (let index = 0; index < data.length; index += 1) {
    const original = gray.data[index] ?? 0;
    data[index] = Math.max(0, Math.min(255, original + amount * (original - (blurred.data[index] ?? 0))));
  }
  return { width: gray.width, height: gray.height, data };
}

/**
 * Oblicza próg rozdzielający tekst od tła metodą Otsu.
 *
 * @param gray Obraz źródłowy.
 * @returns Próg jasności; piksele ciemniejsze od progu są tekstem.
 */
function otsuThreshold(gray: GrayImage): number {
  const histogram = new Float64Array(256);
  for (const value of gray.data) histogram[Math.max(0, Math.min(255, Math.round(value)))] = (histogram[Math.max(0, Math.min(255, Math.round(value)))] ?? 0) + 1;
  const total = gray.data.length;
  let sumAll = 0;
  for (let level = 0; level < 256; level += 1) sumAll += level * (histogram[level] ?? 0);
  let weightBackground = 0;
  let sumBackground = 0;
  let best = 0;
  let bestVariance = -1;
  for (let level = 0; level < 256; level += 1) {
    weightBackground += histogram[level] ?? 0;
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += level * (histogram[level] ?? 0);
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sumAll - sumBackground) / weightForeground;
    const variance = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = level;
    }
  }
  return best;
}

/**
 * Szuka kąta obrotu, który ustawia wiersze tekstu poziomo: wybiera kąt, przy którym rzut ciemnych pikseli
 * na oś pionową jest najbardziej zróżnicowany.
 *
 * @param gray Obraz źródłowy.
 * @returns Kąt w stopniach, o który należy obrócić obraz zgodnie z ruchem wskazówek zegara, albo zero.
 */
function estimateDeskewAngle(gray: GrayImage): number {
  const smooth = gaussianBlur(gray, 1.0);
  const threshold = Math.min(otsuThreshold(smooth), 200);
  const xs: number[] = [];
  const ys: number[] = [];
  const stride = Math.max(1, Math.ceil(Math.sqrt((gray.width * gray.height) / SKEW_MAX_POINTS)));
  for (let y = 0; y < gray.height; y += stride) {
    for (let x = 0; x < gray.width; x += stride) {
      if ((smooth.data[y * gray.width + x] ?? 255) < threshold) {
        xs.push(x - gray.width / 2);
        ys.push(y - gray.height / 2);
      }
    }
  }
  if (xs.length < 200) return 0;
  const span = Math.ceil(Math.hypot(gray.width, gray.height));
  const score = (angle: number): number => {
    const radians = (angle * Math.PI) / 180;
    const sine = Math.sin(radians);
    const cosine = Math.cos(radians);
    const bins = new Float64Array(Math.ceil(span / SKEW_BIN) + 2);
    for (let index = 0; index < xs.length; index += 1) {
      const row = Math.floor(((xs[index] ?? 0) * sine + (ys[index] ?? 0) * cosine + span / 2) / SKEW_BIN);
      bins[row] = (bins[row] ?? 0) + 1;
    }
    let value = 0;
    for (const count of bins) value += count * count;
    return value;
  };
  let best = 0;
  let bestScore = score(0);
  for (let angle = -SKEW_LIMIT_DEGREES; angle <= SKEW_LIMIT_DEGREES; angle += 0.5) {
    const value = score(angle);
    if (value > bestScore) {
      bestScore = value;
      best = angle;
    }
  }
  const center = best;
  for (let angle = center - 0.5; angle <= center + 0.5; angle += 0.1) {
    const value = score(angle);
    if (value > bestScore) {
      bestScore = value;
      best = angle;
    }
  }
  return Math.abs(best) < 0.2 ? 0 : Math.round(best * 10) / 10;
}

function medianBorder(gray: GrayImage): number {
  const border: number[] = [];
  for (let x = 0; x < gray.width; x += 1) border.push(gray.data[x] ?? 255, gray.data[(gray.height - 1) * gray.width + x] ?? 255);
  for (let y = 0; y < gray.height; y += 1) border.push(gray.data[y * gray.width] ?? 255, gray.data[y * gray.width + gray.width - 1] ?? 255);
  border.sort((left, right) => left - right);
  return border[Math.floor(border.length / 2)] ?? 255;
}

/**
 * Obraca obraz o zadany kąt wokół środka z interpolacją dwuliniową; obszary spoza obrazu źródłowego dostają
 * kolor tła wyznaczony z krawędzi, a płótno zostaje powiększone tak, aby pomieścić cały obrócony obraz.
 *
 * @param gray Obraz źródłowy.
 * @param degrees Kąt obrotu w stopniach zgodnie z ruchem wskazówek zegara.
 * @returns Nowy obraz obrócony.
 */
function rotate(gray: GrayImage, degrees: number): GrayImage {
  if (degrees === 0) return gray;
  const radians = (degrees * Math.PI) / 180;
  const sine = Math.sin(radians);
  const cosine = Math.cos(radians);
  const width = Math.ceil(Math.abs(gray.width * cosine) + Math.abs(gray.height * sine));
  const height = Math.ceil(Math.abs(gray.width * sine) + Math.abs(gray.height * cosine));
  const fill = medianBorder(gray);
  const data = new Float32Array(width * height);
  const sourceCenterX = (gray.width - 1) / 2;
  const sourceCenterY = (gray.height - 1) / 2;
  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      const sx = dx * cosine + dy * sine + sourceCenterX;
      const sy = -dx * sine + dy * cosine + sourceCenterY;
      if (sx < 0 || sy < 0 || sx > gray.width - 1 || sy > gray.height - 1) {
        data[y * width + x] = fill;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(gray.width - 1, x0 + 1);
      const y1 = Math.min(gray.height - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const top = (gray.data[y0 * gray.width + x0] ?? 0) * (1 - fx) + (gray.data[y0 * gray.width + x1] ?? 0) * fx;
      const bottom = (gray.data[y1 * gray.width + x0] ?? 0) * (1 - fx) + (gray.data[y1 * gray.width + x1] ?? 0) * fx;
      data[y * width + x] = top * (1 - fy) + bottom * fy;
    }
  }
  return { width, height, data };
}

/**
 * Skaluje obraz interpolacją dwuliniową; stosowane do powiększania.
 *
 * @param gray Obraz źródłowy.
 * @param width Szerokość wyniku w pikselach.
 * @param height Wysokość wyniku w pikselach.
 * @returns Nowy obraz o zadanych wymiarach.
 */
function resizeBilinear(gray: GrayImage, width: number, height: number): GrayImage {
  const data = new Float32Array(width * height);
  const ratioX = gray.width / width;
  const ratioY = gray.height / height;
  for (let y = 0; y < height; y += 1) {
    const sy = Math.max(0, Math.min(gray.height - 1, (y + 0.5) * ratioY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(gray.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.max(0, Math.min(gray.width - 1, (x + 0.5) * ratioX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(gray.width - 1, x0 + 1);
      const fx = sx - x0;
      const top = (gray.data[y0 * gray.width + x0] ?? 0) * (1 - fx) + (gray.data[y0 * gray.width + x1] ?? 0) * fx;
      const bottom = (gray.data[y1 * gray.width + x0] ?? 0) * (1 - fx) + (gray.data[y1 * gray.width + x1] ?? 0) * fx;
      data[y * width + x] = top * (1 - fy) + bottom * fy;
    }
  }
  return { width, height, data };
}

/**
 * Pomniejsza obraz uśrednianiem powierzchni, co zachowuje drobne szczegóły lepiej niż interpolacja dwuliniowa.
 *
 * @param gray Obraz źródłowy.
 * @param width Szerokość wyniku w pikselach, nie większa niż szerokość źródła.
 * @param height Wysokość wyniku w pikselach, nie większa niż wysokość źródła.
 * @returns Nowy obraz pomniejszony.
 */
function resizeArea(gray: GrayImage, width: number, height: number): GrayImage {
  if (width >= gray.width && height >= gray.height) return resizeBilinear(gray, width, height);
  const data = new Float32Array(width * height);
  const ratioX = gray.width / width;
  const ratioY = gray.height / height;
  for (let y = 0; y < height; y += 1) {
    const top = y * ratioY;
    const bottom = Math.min(gray.height, (y + 1) * ratioY);
    for (let x = 0; x < width; x += 1) {
      const left = x * ratioX;
      const right = Math.min(gray.width, (x + 1) * ratioX);
      let sum = 0;
      let weight = 0;
      for (let sy = Math.floor(top); sy < Math.ceil(bottom); sy += 1) {
        const wy = Math.min(sy + 1, bottom) - Math.max(sy, top);
        for (let sx = Math.floor(left); sx < Math.ceil(right); sx += 1) {
          const w = wy * (Math.min(sx + 1, right) - Math.max(sx, left));
          sum += (gray.data[sy * gray.width + sx] ?? 0) * w;
          weight += w;
        }
      }
      data[y * width + x] = weight === 0 ? 255 : sum / weight;
    }
  }
  return { width, height, data };
}

/**
 * Wycina prostokąt obrazu; współrzędne są ograniczane do obrazu.
 *
 * @param gray Obraz źródłowy.
 * @param left Lewa krawędź prostokąta.
 * @param top Górna krawędź prostokąta.
 * @param right Prawa krawędź prostokąta, wyłączona.
 * @param bottom Dolna krawędź prostokąta, wyłączona.
 * @returns Nowy obraz o wymiarach wyciętego prostokąta, co najmniej 1×1.
 */
function crop(gray: GrayImage, left: number, top: number, right: number, bottom: number): GrayImage {
  const x0 = Math.max(0, Math.min(gray.width - 1, Math.floor(left)));
  const y0 = Math.max(0, Math.min(gray.height - 1, Math.floor(top)));
  const x1 = Math.max(x0 + 1, Math.min(gray.width, Math.ceil(right)));
  const y1 = Math.max(y0 + 1, Math.min(gray.height, Math.ceil(bottom)));
  const width = x1 - x0;
  const height = y1 - y0;
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) data.set(gray.data.subarray((y0 + y) * gray.width + x0, (y0 + y) * gray.width + x1), y * width);
  return { width, height, data };
}

export { SKEW_LIMIT_DEGREES, boxBlur, crop, denoise, estimateDeskewAngle, estimateNoise, flattenBackground, fromGray, gaussianBlur, medianFilter, otsuThreshold, resizeArea, resizeBilinear, rotate, sharpen, stretchContrast, toGray };
export type { GrayImage };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
