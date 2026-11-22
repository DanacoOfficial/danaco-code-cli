// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: backends/ppocr (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł rozpoznaje tekst modelami PP-OCR uruchamianymi w ONNX Runtime. Model wykrywania (DB)
//   wskazuje prostokąty wierszy tekstu na obrazie, a model rozpoznawania (CTC) odczytuje każdy wiersz. Moduł
//   zawiera przetwarzanie wstępne wejścia modeli i przetwarzanie końcowe ich wyników, w tym dekodowanie CTC.
//   Dostępne są dwa modele rozpoznawania: łaciński (polski, angielski, niemiecki, francuski) i cyrylicki
//   (ukraiński, rosyjski); dla tekstu mieszanego moduł wybiera dla każdego wiersza wynik o wyższej pewności.
// Zależności: moduły `imaging` i `backends/onnx-runtime` oraz definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { crop, resizeArea, resizeBilinear } from "../imaging.ts";
import type { GrayImage } from "../imaging.ts";
import { createOnnxSession, floatTensor, readOnnxMetadata } from "./onnx-runtime.ts";
import type { OnnxSession } from "./onnx-runtime.ts";
import type { OcrLine } from "./types.ts";

/** Typ opisuje rodzaj pisma, dla którego istnieje model rozpoznawania. */
type Script = "latin" | "cyrillic";

/** Interfejs opisuje prostokąt wiersza tekstu na obrazie wejściowym oraz pewność wykrycia. */
interface TextBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  score: number;
}

/** Interfejs opisuje ścieżki plików modeli. Model rozpoznawania danego pisma jest opcjonalny. */
interface PpOcrModels {
  detection: string;
  latin?: string;
  cyrillic?: string;
}

/** Interfejs opisuje wynik rozpoznawania jednego wiersza przez jeden model. */
interface Recognition {
  text: string;
  confidence: number;
}

/** Stała określa najmniejszą długość krótszego boku obrazu wejściowego modelu wykrywania. */
const DETECTION_MIN_SIDE = 736;
/** Stała określa największą długość dłuższego boku obrazu przed powiększeniem krótszego boku. */
const DETECTION_MAX_SIDE = 2000;
/** Stała określa próg binaryzacji mapy prawdopodobieństwa wykrywania. */
const BINARY_THRESHOLD = 0.3;
/** Stała określa najniższą średnią pewność obszaru, przy której prostokąt jest przyjmowany. */
const BOX_THRESHOLD = 0.5;
/** Stała określa współczynnik poszerzenia prostokąta wokół obszaru tekstu. */
const UNCLIP_RATIO = 1.6;
/** Stała określa wysokość obrazu wejściowego modelu rozpoznawania. */
const RECOGNITION_HEIGHT = 48;
/** Stała określa najmniejszy bok przyjmowanego prostokąta w pikselach. */
const MIN_BOX_SIDE = 4;

function normalizedPlanes(gray: GrayImage): Float32Array {
  const size = gray.width * gray.height;
  const planes = new Float32Array(size * 3);
  for (let index = 0; index < size; index += 1) {
    const value = ((gray.data[index] ?? 0) / 255 - 0.5) / 0.5;
    planes[index] = value;
    planes[size + index] = value;
    planes[size * 2 + index] = value;
  }
  return planes;
}

/**
 * Wyznacza wymiary obrazu wejściowego modelu wykrywania: dłuższy bok jest ograniczany, krótszy podnoszony do
 * minimum, a oba są zaokrąglane do wielokrotności 32.
 *
 * @param width Szerokość obrazu źródłowego.
 * @param height Wysokość obrazu źródłowego.
 * @returns Szerokość i wysokość wejścia modelu.
 */
function detectionSize(width: number, height: number): { width: number; height: number } {
  let ratio = 1;
  if (Math.max(width, height) > DETECTION_MAX_SIDE) ratio = DETECTION_MAX_SIDE / Math.max(width, height);
  if (Math.min(width, height) * ratio < DETECTION_MIN_SIDE) ratio = DETECTION_MIN_SIDE / Math.min(width, height);
  const round = (value: number): number => Math.max(32, Math.round((value * ratio) / 32) * 32);
  return { width: round(width), height: round(height) };
}

/**
 * Wyznacza prostokąty wierszy tekstu z mapy prawdopodobieństwa modelu wykrywania. Mapa jest binaryzowana,
 * pogrubiana oknem 2×2, dzielona na obszary spójne, a prostokąt każdego obszaru o dostatecznej pewności jest
 * poszerzany i przeliczany na współrzędne obrazu źródłowego.
 *
 * @param probability Mapa prawdopodobieństwa o wymiarach wejścia modelu.
 * @param mapWidth Szerokość mapy.
 * @param mapHeight Wysokość mapy.
 * @param sourceWidth Szerokość obrazu źródłowego.
 * @param sourceHeight Wysokość obrazu źródłowego.
 * @returns Prostokąty wierszy w kolejności wykrycia.
 */
function boxesFromProbability(probability: Float32Array, mapWidth: number, mapHeight: number, sourceWidth: number, sourceHeight: number): TextBox[] {
  const mask = new Uint8Array(mapWidth * mapHeight);
  for (let y = 0; y < mapHeight; y += 1) {
    for (let x = 0; x < mapWidth; x += 1) {
      if ((probability[y * mapWidth + x] ?? 0) <= BINARY_THRESHOLD) continue;
      for (let dy = 0; dy <= 1; dy += 1) {
        for (let dx = 0; dx <= 1; dx += 1) {
          if (x + dx < mapWidth && y + dy < mapHeight) mask[(y + dy) * mapWidth + x + dx] = 1;
        }
      }
    }
  }
  const labels = new Int32Array(mask.length);
  const stack: number[] = [];
  const boxes: TextBox[] = [];
  let label = 0;
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] === 0 || labels[start] !== 0) continue;
    label += 1;
    let minX = mapWidth;
    let minY = mapHeight;
    let maxX = 0;
    let maxY = 0;
    let count = 0;
    let sum = 0;
    stack.push(start);
    labels[start] = label;
    while (stack.length > 0) {
      const index = stack.pop() as number;
      const x = index % mapWidth;
      const y = (index - x) / mapWidth;
      count += 1;
      sum += probability[index] ?? 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= mapWidth || ny >= mapHeight) continue;
          const neighbor = ny * mapWidth + nx;
          if (mask[neighbor] === 1 && labels[neighbor] === 0) {
            labels[neighbor] = label;
            stack.push(neighbor);
          }
        }
      }
    }
    const width = maxX - minX + 1;
    const height = maxY - minY + 1;
    const score = sum / count;
    if (count < 8 || width < 3 || height < 3 || score < BOX_THRESHOLD) continue;
    const distance = (width * height * UNCLIP_RATIO) / (2 * (width + height));
    const scaleX = sourceWidth / mapWidth;
    const scaleY = sourceHeight / mapHeight;
    const box: TextBox = {
      left: Math.max(0, (minX - distance) * scaleX),
      top: Math.max(0, (minY - distance) * scaleY),
      right: Math.min(sourceWidth, (maxX + 1 + distance) * scaleX),
      bottom: Math.min(sourceHeight, (maxY + 1 + distance) * scaleY),
      score,
    };
    if (box.right - box.left >= MIN_BOX_SIDE && box.bottom - box.top >= MIN_BOX_SIDE) boxes.push(box);
  }
  return boxes;
}

/**
 * Układa prostokąty w kolejności czytania: od góry do dołu, a w obrębie jednego wiersza od lewej do prawej.
 *
 * @param boxes Prostokąty w dowolnej kolejności.
 * @returns Nowa lista prostokątów w kolejności czytania.
 */
function readingOrder(boxes: readonly TextBox[]): TextBox[] {
  const sorted = [...boxes].sort((left, right) => left.top + left.bottom - (right.top + right.bottom));
  const rows: TextBox[][] = [];
  for (const box of sorted) {
    const row = rows[rows.length - 1];
    const first = row?.[0];
    const center = (box.top + box.bottom) / 2;
    if (row !== undefined && first !== undefined && Math.abs(center - (first.top + first.bottom) / 2) < ((first.bottom - first.top) * 0.5)) row.push(box);
    else rows.push([box]);
  }
  return rows.flatMap((row) => row.sort((left, right) => left.left - right.left));
}

/**
 * Dekoduje wynik modelu rozpoznawania metodą CTC: wybiera najbardziej prawdopodobny znak w każdym kroku, pomija
 * znak pusty i powtórzenia sąsiednich kroków oraz liczy średnią pewność zachowanych znaków.
 *
 * @param scores Prawdopodobieństwa klas w kolejności kroków i klas.
 * @param steps Liczba kroków.
 * @param classes Liczba klas.
 * @param characters Tablica znaków, w której indeks zero jest znakiem pustym.
 * @returns Odczytany tekst i średnia pewność od 0 do 1.
 */
function decodeCtc(scores: Float32Array, steps: number, classes: number, characters: readonly string[]): Recognition {
  let text = "";
  let sum = 0;
  let kept = 0;
  let previous = -1;
  for (let step = 0; step < steps; step += 1) {
    let best = 0;
    let bestScore = -1;
    for (let index = 0; index < classes; index += 1) {
      const value = scores[step * classes + index] ?? 0;
      if (value > bestScore) {
        bestScore = value;
        best = index;
      }
    }
    if (best !== 0 && best !== previous) {
      text += characters[best] ?? "";
      sum += bestScore;
      kept += 1;
    }
    previous = best;
  }
  return { text, confidence: kept === 0 ? 0 : sum / kept };
}

/**
 * Buduje tablicę znaków modelu rozpoznawania ze słownika zapisanego w metadanych modelu: znak pusty na początku,
 * znaki słownika oraz spacja na końcu.
 *
 * @param dictionary Słownik z metadanych modelu, jeden znak w wierszu.
 * @returns Tablica znaków indeksowana klasą modelu.
 */
function characterTable(dictionary: string): string[] {
  const lines = dictionary.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return ["", ...lines, " "];
}

/**
 * Oblicza udział liter cyrylicy wśród wszystkich liter tekstu.
 *
 * @param text Odczytany tekst.
 * @returns Udział od 0 do 1; zero dla tekstu bez liter.
 */
function cyrillicShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return 0;
  return letters.filter((letter) => /\p{Script=Cyrillic}/u.test(letter)).length / letters.length;
}

/**
 * Oblicza udział liter cyrylicy, które nie mają odpowiednika w piśmie łacińskim, wśród wszystkich liter tekstu.
 * Model cyrylicki odczytuje pismo łacińskie, podstawiając cyrylickie litery podobne do łacińskich (na przykład „а”,
 * „е”, „о”), więc sam udział cyrylicy nie odróżnia tych pism, a litery bez odpowiednika (na przykład „б”, „д”, „ж”,
 * „и”, „л”, „п”, „ч”, „ш”, „я”) występują w tekście cyrylickim często, a w odczycie pisma łacińskiego rzadko.
 *
 * @param text Odczytany tekst.
 * @returns Udział od 0 do 1; zero dla tekstu bez liter.
 */
function distinctiveCyrillicShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return 0;
  return letters.filter((letter) => /[бгджзийлпфцчшщъыьэюяБГДЖЗИЙЛПФЦЧШЩЪЫЬЭЮЯїєґЇЄҐ]/u.test(letter)).length / letters.length;
}

/** Stała określa udział liter cyrylicy bez odpowiednika łacińskiego w odczycie całej strony, od którego strona jest uznana za cyrylicką. */
const CYRILLIC_PAGE_SHARE = 0.12;
/** Stała określa udział takich liter w wierszu, od którego wiersz strony łacińskiej jest uznany za cyrylicki. */
const CYRILLIC_LINE_SHARE = 0.3;

/**
 * Rozstrzyga, czy strona jest pisana cyrylicą: sumuje litery cyrylicy bez odpowiednika łacińskiego we wszystkich
 * odczytach modelu cyrylickiego i porównuje ich udział z progiem. Rozstrzygnięcie dla całej strony jest pewniejsze
 * niż dla pojedynczego wiersza, ponieważ krótki wiersz cyrylicki może składać się z liter podobnych do łacińskich.
 *
 * @param readings Odczyty modelu cyrylickiego wszystkich wierszy strony.
 * @returns Prawda, gdy strona jest cyrylicka.
 */
function pageIsCyrillic(readings: ReadonlyArray<Recognition | undefined>): boolean {
  let letters = 0;
  let distinct = 0;
  for (const reading of readings) {
    const count = (reading?.text.match(/\p{L}/gu) ?? []).length;
    letters += count;
    distinct += distinctiveCyrillicShare(reading?.text ?? "") * count;
  }
  return letters > 0 && distinct / letters >= CYRILLIC_PAGE_SHARE;
}

/**
 * Wybiera wynik odczytu wiersza spośród wyników modeli obu pism. Na stronie cyrylickiej wynik cyrylicki jest
 * wybierany dla każdego wiersza, który go ma. Na stronie łacińskiej model cyrylicki odczytuje litery podobnymi
 * literami cyrylicy i gubi litery diakrytyczne, więc wynik cyrylicki jest wybierany tylko dla wiersza, w którym
 * wyraźnie przeważają litery cyrylicy bez odpowiednika łacińskiego.
 *
 * @param latin Wynik modelu łacińskiego albo `undefined`.
 * @param cyrillic Wynik modelu cyrylickiego albo `undefined`.
 * @param cyrillicPage Wynik rozstrzygnięcia dla całej strony.
 * @returns Wybrany wynik; pusty, gdy żaden model nie dał wyniku.
 */
function chooseRecognition(latin: Recognition | undefined, cyrillic: Recognition | undefined, cyrillicPage: boolean): Recognition {
  const empty: Recognition = { text: "", confidence: 0 };
  if (latin === undefined) return cyrillic ?? empty;
  if (cyrillic === undefined) return latin;
  if (cyrillic.text.trim() === "") return latin;
  if (latin.text.trim() === "") return cyrillic;
  if (cyrillicPage) return cyrillic;
  return distinctiveCyrillicShare(cyrillic.text) >= CYRILLIC_LINE_SHARE && cyrillic.confidence >= latin.confidence * 0.8 ? cyrillic : latin;
}

interface Recognizer {
  session: OnnxSession;
  characters: string[];
}

/** Klasa łączy model wykrywania i modele rozpoznawania PP-OCR i odczytuje tekst z obrazu w odcieniach szarości. */
class PpOcrEngine {
  private readonly models: PpOcrModels;
  private readonly threads: number;
  private detector: Promise<OnnxSession> | null = null;
  private readonly recognizers = new Map<Script, Promise<Recognizer>>();

  constructor(models: PpOcrModels, threads: number) {
    this.models = models;
    this.threads = threads;
  }

  /** Zwraca rodzaje pisma, dla których skonfigurowano model rozpoznawania. */
  scripts(): Script[] {
    return (["latin", "cyrillic"] as const).filter((script) => this.models[script] !== undefined);
  }

  /**
   * Wykrywa wiersze tekstu na obrazie.
   *
   * @param gray Obraz w odcieniach szarości.
   * @returns Prostokąty wierszy w kolejności czytania.
   */
  async detect(gray: GrayImage): Promise<TextBox[]> {
    this.detector ??= createOnnxSession(this.models.detection, this.threads);
    const session = await this.detector;
    const size = detectionSize(gray.width, gray.height);
    const resized = size.width === gray.width && size.height === gray.height ? gray : size.width < gray.width ? resizeArea(gray, size.width, size.height) : resizeBilinear(gray, size.width, size.height);
    const feeds = { [session.inputNames[0] ?? "x"]: floatTensor(normalizedPlanes(resized), [1, 3, size.height, size.width]) };
    const outputs = await session.run(feeds);
    const output = outputs[session.outputNames[0] ?? ""];
    if (output === undefined) throw new Error("model wykrywania tekstu nie zwrócił wyniku");
    return readingOrder(boxesFromProbability(output.data as Float32Array, size.width, size.height, gray.width, gray.height));
  }

  /**
   * Odczytuje wiersz modelem wskazanego pisma.
   *
   * @param gray Obraz źródłowy.
   * @param box Prostokąt wiersza.
   * @param script Rodzaj pisma, którego model ma być użyty.
   * @returns Odczytany tekst i pewność od 0 do 1.
   */
  async recognize(gray: GrayImage, box: TextBox, script: Script): Promise<Recognition> {
    const recognizer = await this.recognizerFor(script);
    const line = crop(gray, box.left, box.top, box.right, box.bottom);
    const width = Math.max(RECOGNITION_HEIGHT / 2, Math.min(6000, Math.ceil((RECOGNITION_HEIGHT * line.width) / line.height)));
    const resized = line.height > RECOGNITION_HEIGHT ? resizeArea(line, width, RECOGNITION_HEIGHT) : resizeBilinear(line, width, RECOGNITION_HEIGHT);
    const feeds = { [recognizer.session.inputNames[0] ?? "x"]: floatTensor(normalizedPlanes(resized), [1, 3, RECOGNITION_HEIGHT, width]) };
    const outputs = await recognizer.session.run(feeds);
    const output = outputs[recognizer.session.outputNames[0] ?? ""];
    if (output === undefined) throw new Error("model rozpoznawania tekstu nie zwrócił wyniku");
    const steps = output.dims[1] ?? 0;
    const classes = output.dims[2] ?? 0;
    if (classes !== recognizer.characters.length) throw new Error(`słownik modelu rozpoznawania ma ${recognizer.characters.length} znaków, a model ${classes} klas`);
    return decodeCtc(output.data as Float32Array, steps, classes, recognizer.characters);
  }

  /**
   * Odczytuje wszystkie wiersze obrazu. Gdy dostępne są oba modele rozpoznawania i oba rodzaje pisma są dozwolone,
   * dla każdego wiersza wybierany jest wynik o wyższej pewności.
   *
   * @param gray Obraz źródłowy.
   * @param boxes Prostokąty wierszy.
   * @param allowed Rodzaje pisma dozwolone dla tego odczytu.
   * @param check Funkcja wywoływana przed odczytem każdego wiersza, która zgłasza błąd przy zatrzymaniu albo przekroczeniu limitu czasu.
   * @returns Wiersze z tekstem, pewnością w procentach i położeniem.
   */
  async read(gray: GrayImage, boxes: readonly TextBox[], allowed: readonly Script[], check?: () => void): Promise<OcrLine[]> {
    const lines: OcrLine[] = [];
    const usable = allowed.filter((item) => this.models[item] !== undefined);
    const readings: Array<Map<Script, Recognition>> = [];
    for (const box of boxes) {
      check?.();
      const found = new Map<Script, Recognition>();
      for (const script of usable) found.set(script, await this.recognize(gray, box, script));
      readings.push(found);
    }
    const cyrillicPage = pageIsCyrillic(readings.map((found) => found.get("cyrillic")));
    for (const [index, box] of boxes.entries()) {
      const found = readings[index] ?? new Map<Script, Recognition>();
      const best = chooseRecognition(found.get("latin"), found.get("cyrillic"), cyrillicPage);
      const text = best.text.trim();
      if (text !== "") lines.push({ text, confidence: Math.round(best.confidence * 100), box: [Math.round(box.left), Math.round(box.top), Math.round(box.right), Math.round(box.bottom)] });
    }
    return lines;
  }

  async close(): Promise<void> {
    const sessions: Array<Promise<OnnxSession>> = [...(this.detector === null ? [] : [this.detector]), ...[...this.recognizers.values()].map((item) => item.then((value) => value.session))];
    this.detector = null;
    this.recognizers.clear();
    for (const pending of sessions) await pending.then((session) => session.release?.(), () => undefined);
  }

  private recognizerFor(script: Script): Promise<Recognizer> {
    let pending = this.recognizers.get(script);
    if (pending === undefined) {
      const path = this.models[script];
      if (path === undefined) return Promise.reject(new Error(`brak modelu rozpoznawania pisma ${script}`));
      pending = (async () => {
        const dictionary = (await readOnnxMetadata(path)).get("character");
        if (dictionary === undefined) throw new Error(`model ${path} nie zawiera słownika znaków`);
        return { session: await createOnnxSession(path, this.threads), characters: characterTable(dictionary) };
      })();
      this.recognizers.set(script, pending);
      pending.catch(() => this.recognizers.delete(script));
    }
    return pending;
  }
}

export { PpOcrEngine, boxesFromProbability, characterTable, chooseRecognition, cyrillicShare, decodeCtc, detectionSize, distinctiveCyrillicShare, pageIsCyrillic, readingOrder };
export type { PpOcrModels, Recognition, Script, TextBox };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
