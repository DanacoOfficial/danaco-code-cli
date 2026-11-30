// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: backends/ocr-pipeline (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł składa potok rozpoznawania tekstu. Głównym odczytem są modele PP-OCR w ONNX Runtime,
//   a uzupełnieniem jest Tesseract. Potok najpierw przygotowuje obraz (prostowanie, odszumianie, wyrównanie tła
//   i kontrastu), wykrywa wiersze, w razie niskiej rozdzielczości powiększa obraz siecią Real-ESRGAN i powtarza
//   wykrywanie, a następnie odczytuje wiersze modelem właściwym dla pisma. Gdy wynik jest pusty albo mało
//   pewny, potok uruchamia Tesseract na tym samym przygotowanym obrazie i wybiera wynik o wyższej pewności.
//   Obsługiwane języki to polski, angielski, niemiecki, francuski, ukraiński i rosyjski.
// Zależności: moduły `assets`, `enhance`, `imaging`, `png`, `backends/esrgan`, `backends/ppocr` oraz
//   klasa błędu z sektora rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { AssetStore } from "../assets.ts";
import { prepareForOcr, upscaleGray } from "../enhance.ts";
import { crop, fromGray } from "../imaging.ts";
import type { GrayImage } from "../imaging.ts";
import { encodePng } from "../png.ts";
import { Esrgan } from "./esrgan.ts";
import { PpOcrEngine } from "./ppocr.ts";
import type { Script, TextBox } from "./ppocr.ts";
import type { Bitmap, DecodeBackend, ImageUpscaler, OcrBackend, OcrLine, OcrPage, OcrRequest } from "./types.ts";

/** Interfejs opisuje odczyt wierszy tekstu: wykrywanie prostokątów wierszy i rozpoznawanie ich treści. */
interface LineReader {
  detect(gray: GrayImage): Promise<TextBox[]>;
  read(gray: GrayImage, boxes: readonly TextBox[], allowed: readonly Script[], check?: () => void): Promise<OcrLine[]>;
  close(): Promise<void>;
}

/**
 * Interfejs opisuje zależności potoku rozpoznawania tekstu. Pola `reader` i `upscaler` zastępują modele
 * ładowane z zasobów, co pozwala sprawdzić politykę potoku bez bibliotek natywnych.
 */
interface PipelineDeps {
  store: AssetStore;
  tesseract: OcrBackend;
  decode: () => Promise<DecodeBackend>;
  threads: number;
  maxPixels: number;
  reader?: LineReader;
  upscaler?: ImageUpscaler | null;
}

/** Interfejs opisuje wynik odczytu modelami PP-OCR wraz z obrazem, na którym odczyt wykonano. */
interface PrimaryPage extends OcrPage {
  gray?: GrayImage;
}

/** Stała przypisuje kodom języków rodzaj pisma, dla którego istnieje model PP-OCR. */
const SCRIPT_OF_LANGUAGE: Readonly<Record<string, Script>> = { pol: "latin", eng: "latin", deu: "latin", fra: "latin", ukr: "cyrillic", rus: "cyrillic" };
/** Stała określa pewność w procentach, poniżej której potok sprawdza wynik Tesseractem. */
const FALLBACK_BELOW = 70;
/** Stała określa przewagę pewności w punktach procentowych, jakiej wymaga wynik Tesseractu, aby zastąpić wynik PP-OCR. */
const FALLBACK_MARGIN = 5;
/** Stała określa wysokość wiersza w pikselach, poniżej której obraz jest powiększany przed odczytem. */
const MIN_LINE_HEIGHT = 20;
/** Stała określa wysokość wiersza w pikselach, do której powiększany jest obraz o drobnym tekście. */
const TARGET_LINE_HEIGHT = 30;
/** Stała określa najwyższy współczynnik powiększenia obrazu przed odczytem. */
const MAX_UPSCALE = 4;

function interrupted(request: OcrRequest, startedAt: number): ToolError | null {
  if (request.signal?.aborted === true) return new ToolError("ocr_stopped", "Rozpoznawanie tekstu zatrzymane przed końcem.");
  const limit = request.timeoutMs ?? 0;
  if (limit > 0 && Date.now() - startedAt > limit) return new ToolError("ocr_timeout", "Rozpoznawanie tekstu przekroczyło limit " + Math.round(limit / 1000) + " s.", "Limit ustawia Operator zmienną DANACO_TOOLS_MEDIA_OCR_PAGE_TIMEOUT_S.");
  return null;
}

function rowsText(lines: readonly OcrLine[]): string {
  const rows: OcrLine[][] = [];
  for (const line of lines) {
    const row = rows[rows.length - 1];
    const first = row?.[0];
    const center = (line.box[1] + line.box[3]) / 2;
    if (row !== undefined && first !== undefined && Math.abs(center - (first.box[1] + first.box[3]) / 2) < (first.box[3] - first.box[1]) * 0.5) row.push(line);
    else rows.push([line]);
  }
  return rows.map((row) => row.map((line) => line.text).join(" ")).join("\n");
}

function weightedConfidence(lines: readonly OcrLine[]): number {
  const total = lines.reduce((sum, line) => sum + line.text.length, 0);
  if (total === 0) return 0;
  return Math.round(lines.reduce((sum, line) => sum + line.confidence * line.text.length, 0) / total);
}

/** Klasa udostępnia potok rozpoznawania tekstu, który zastępuje rozpoznawanie jedną biblioteką. */
class PipelineOcr implements OcrBackend {
  readonly name = "ppocr-onnx+tesseract";
  private readonly deps: PipelineDeps;
  private engine: LineReader | null = null;
  private upscaler: ImageUpscaler | null = null;

  constructor(deps: PipelineDeps) {
    this.deps = deps;
  }

  languages(): string[] {
    return this.deps.store.group("ocr").map((asset) => asset.id.replace(/^ocr-/, "")).filter((language) => language !== "osd");
  }

  async recognize(request: OcrRequest): Promise<OcrPage> {
    const known = this.languages();
    const missing = request.languages.filter((language) => !known.includes(language));
    if (missing.length > 0) throw new ToolError("invalid_argument", "Rozpoznawanie tekstu: brak danych języka " + missing.join(", ") + "; dostępne: " + known.join(", ") + ".");
    const scripts = [...new Set(request.languages.flatMap((language) => (SCRIPT_OF_LANGUAGE[language] === undefined ? [] : [SCRIPT_OF_LANGUAGE[language] as Script])))];
    if (scripts.length === 0 || request.languages.some((language) => SCRIPT_OF_LANGUAGE[language] === undefined)) return this.deps.tesseract.recognize(request);
    const startedAt = Date.now();
    const bitmap = await this.bitmapOf(request);
    const { gray, report } = prepareForOcr(bitmap);
    const early = interrupted(request, startedAt);
    if (early !== null) throw early;
    let primary: PrimaryPage;
    try {
      primary = await this.primary(request, gray, scripts, startedAt);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError("ocr_failed", "Rozpoznawanie tekstu modelami PP-OCR nie powiodło się: " + (error instanceof Error ? error.message : String(error)) + ".", "Modele i biblioteka ONNX Runtime należą do komponentów instalowanych przy pierwszym uruchomieniu Code CLI.");
    }
    const preparation = [...report.steps, ...(primary.preparation ?? [])];
    if (primary.lines.length > 0 && primary.confidence >= FALLBACK_BELOW) return { ...primary, preparation };
    const stop = interrupted(request, startedAt);
    if (stop !== null) throw stop;
    const supplement = await this.deps.tesseract.recognize({ ...request, image: await encodePng(fromGray(primary.gray ?? gray)), layout: request.layout }).catch(() => null);
    if (supplement !== null && supplement.text !== "" && (primary.lines.length === 0 || supplement.confidence > primary.confidence + FALLBACK_MARGIN)) return { ...supplement, engine: "tesseract", preparation };
    return { text: primary.text, confidence: primary.confidence, lines: primary.lines, engine: primary.engine ?? "ppocr", preparation };
  }

  async close(): Promise<void> {
    await this.engine?.close();
    await this.upscaler?.close();
    this.engine = null;
    this.upscaler = null;
    await this.deps.tesseract.close();
  }

  private async models(scripts: readonly Script[]): Promise<{ engine: LineReader; upscaler: ImageUpscaler | null }> {
    if (this.engine === null && this.deps.reader !== undefined) {
      this.engine = this.deps.reader;
      this.upscaler = this.deps.upscaler ?? null;
    }
    if (this.engine === null) {
      const { store, threads } = this.deps;
      const ids = ["ppocr-det", ...scripts.map((script) => (script === "latin" ? "ppocr-rec-latin" : "ppocr-rec-cyrillic"))];
      await store.require("rozpoznawania tekstu", ids);
      this.engine = new PpOcrEngine({ detection: store.path("ppocr-det"), latin: store.path("ppocr-rec-latin"), cyrillic: store.path("ppocr-rec-cyrillic") }, threads);
      this.upscaler = new Esrgan(store.path("image-esrgan"), threads);
    }
    return { engine: this.engine, upscaler: this.upscaler };
  }

  private async bitmapOf(request: OcrRequest): Promise<Bitmap> {
    if (request.bitmap !== undefined) return request.bitmap;
    const decode = await this.deps.decode();
    if (request.path !== undefined) return decode.image(request.path, this.deps.maxPixels);
    const temporary = join(tmpdir(), "danaco-ocr-" + randomUUID());
    await writeFile(temporary, request.image);
    try {
      return await decode.image(temporary, this.deps.maxPixels);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  private async primary(request: OcrRequest, source: GrayImage, scripts: readonly Script[], startedAt: number): Promise<PrimaryPage> {
    const { engine, upscaler } = await this.models(scripts);
    const steps: string[] = [];
    let gray = source;
    const single = request.layout === "line" || request.layout === "word";
    let boxes: TextBox[] = single ? [{ left: 0, top: 0, right: gray.width, bottom: gray.height, score: 1 }] : await engine.detect(gray);
    const heights = boxes.map((box) => box.bottom - box.top).sort((left, right) => left - right);
    const median = heights[Math.floor(heights.length / 2)] ?? 0;
    const wanted = boxes.length === 0 ? 2 : median < MIN_LINE_HEIGHT && !single ? Math.min(MAX_UPSCALE, TARGET_LINE_HEIGHT / Math.max(median, 1)) : 1;
    if (wanted > 1) {
      const stop = interrupted(request, startedAt);
      if (stop !== null) throw stop;
      const result = await upscaleGray(gray, wanted, upscaler, request.signal);
      gray = result.image;
      steps.push("powiększenie " + (Math.round(wanted * 10) / 10) + "× (" + (result.neural ? "sieć Real-ESRGAN" : "interpolacja") + ")");
      boxes = await engine.detect(gray);
    }
    const lines = await engine.read(gray, boxes, scripts, () => {
      const stop = interrupted(request, startedAt);
      if (stop !== null) throw stop;
    });
    return { text: rowsText(lines), confidence: weightedConfidence(lines), lines, engine: "ppocr", gray, preparation: steps };
  }
}

export { PipelineOcr, rowsText, weightedConfidence };
export type { LineReader, PipelineDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
