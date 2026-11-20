// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { MediaBackends, OcrLayout, OcrLine, OcrPage, PdfDocument } from "./backends/types.ts";
import type { CachedResult } from "./cache.ts";
import { writeAreaText } from "./common.ts";
import type { InputFile } from "./common.ts";
import type { MediaSettings } from "./settings.ts";
import { encodePng } from "./png.ts";
import { imageHeader } from "./sniff.ts";

interface OcrOptions {
  languages: string[];
  layout: OcrLayout;
  /** Numery stron od 1; `null` oznacza wszystkie strony do limitu Operatora. */
  pages: number[] | null;
  dpi: number;
  minConfidence: number;
  textLayer: boolean;
}

interface PageText {
  page: number;
  source: "ocr" | "text_layer";
  confidence: number;
  text: string;
  lines: OcrLine[];
}

/** Wynik rozpoznawania: strony odczytane, strony pominięte po limicie czasu i znacznik zatrzymania. */
interface OcrOutcome {
  pages: PageText[];
  skipped: number[];
  stopped: boolean;
}

/**
 * Formaty obrazu przyjmowane przez bibliotekę rozpoznawania bez wcześniejszego dekodowania.
 * BMP jest dekodowany: biblioteka przepisuje go bajt po bajcie i przy dużym obrazie nie kończy pracy.
 */
const DIRECT_FORMATS: readonly string[] = ["png", "jpeg", "webp"];
/** Najmniejsza liczba znaków warstwy tekstowej strony PDF, przy której rozpoznawanie jest zbędne. */
const TEXT_LAYER_MIN = 20;
const HEADER_BYTES = 256 * 1024;
/** Największa liczba pikseli obrazu przyjmowanego do dekodowania. */
const IMAGE_MAX_PIXELS = 500_000_000;

/** Rozwija zapis stron `1-3,5` do listy numerów. */
function parsePages(value: string): number[] {
  const pages = new Set<number>();
  for (const part of value.split(",")) {
    const [first, last] = part.split("-").map(Number);
    const from = first ?? 0;
    const to = last ?? from;
    if (from < 1 || to < from || to - from > 10_000) throw new ToolError("invalid_argument", "Zakres stron „" + part + "” jest niepoprawny.", "Strony numeruje się od 1, np. 1-3,5.");
    for (let page = from; page <= to; page += 1) pages.add(page);
  }
  return [...pages].sort((left, right) => left - right);
}

function ocrOptions(input: Record<string, unknown>, settings: MediaSettings): OcrOptions {
  const languages = Array.isArray(input["languages"]) && input["languages"].length > 0 ? input["languages"].map(String) : settings.ocrLanguages;
  return {
    languages,
    layout: (input["layout"] as OcrLayout | undefined) ?? "auto",
    pages: typeof input["pages"] === "string" ? parsePages(input["pages"]) : null,
    dpi: typeof input["dpi"] === "number" ? input["dpi"] : settings.pdfDpi,
    minConfidence: typeof input["min_confidence"] === "number" ? input["min_confidence"] : 0,
    textLayer: input["text_layer"] !== "never",
  };
}

/** Odrzuca wiersze poniżej progu pewności i składa tekst strony z pozostałych. */
function filtered(page: OcrPage, minConfidence: number): OcrPage {
  if (minConfidence <= 0) return page;
  const lines = page.lines.filter((line) => line.confidence >= minConfidence);
  const confidence = lines.length === 0 ? 0 : Math.round(lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length);
  return { text: lines.map((line) => line.text).join("\n"), confidence, lines };
}

async function recognizeImage(context: ToolContext, backends: MediaBackends, image: Uint8Array, source: string, options: OcrOptions, settings: MediaSettings): Promise<OcrPage> {
  const ocr = await backends.ocr();
  const page = await ocr.recognize({ image, languages: options.languages, layout: options.layout, source, timeoutMs: settings.ocrPageTimeoutMs, signal: context.signal });
  return filtered(page, options.minConfidence);
}

/** Otwiera dokument PDF; błąd biblioteki zamienia na błąd narzędzia ze ścieżką pliku. */
async function openPdf(backends: MediaBackends, file: InputFile): Promise<PdfDocument> {
  const pdf = await backends.pdf();
  const bytes = new Uint8Array(await Bun.file(file.path).arrayBuffer());
  try {
    return await pdf.open(bytes, file.path);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError("decode_failed", "Nie udało się otworzyć dokumentu PDF " + file.path + ": plik uszkodzony (" + (error instanceof Error ? error.message : String(error)) + ").", "Stan pliku podaje polecenie info.");
  }
}

async function pdfPage(context: ToolContext, backends: MediaBackends, document: PdfDocument, file: InputFile, page: number, options: OcrOptions, settings: MediaSettings): Promise<PageText> {
  const layer = options.textLayer ? await document.text(page - 1) : "";
  if (layer.length >= TEXT_LAYER_MIN) return { page, source: "text_layer", confidence: 100, text: layer, lines: [] };
  const bitmap = await document.render(page - 1, options.dpi / 72, settings.ocrMaxPixels);
  const image = await encodePng(bitmap);
  return { page, source: "ocr", ...(await recognizeImage(context, backends, image, "strony " + page + " pliku " + file.path, options, settings)) };
}

function errorCode(error: unknown): string {
  return error instanceof ToolError ? error.code : "";
}

/** Czyta kolejne strony; strona po limicie czasu jest pomijana, a zatrzymanie kończy odczyt z wynikiem częściowym. */
async function pdfPages(context: ToolContext, backends: MediaBackends, file: InputFile, options: OcrOptions, settings: MediaSettings): Promise<OcrOutcome> {
  const document = await openPdf(backends, file);
  try {
    const wanted = (options.pages ?? Array.from({ length: document.pages }, (_unused, index) => index + 1)).filter((page) => page <= document.pages).slice(0, settings.ocrMaxPages);
    const outcome: OcrOutcome = { pages: [], skipped: [], stopped: false };
    for (const [index, page] of wanted.entries()) {
      if (context.signal.aborted) break;
      context.emit("Strona " + page + " (" + (index + 1) + " z " + wanted.length + ")");
      try {
        outcome.pages.push(await pdfPage(context, backends, document, file, page, options, settings));
      } catch (error) {
        if (errorCode(error) === "ocr_stopped") break;
        if (errorCode(error) !== "ocr_timeout") throw error;
        outcome.skipped.push(page);
        context.emit("Strona " + page + " pominięta: przekroczony limit czasu " + Math.round(settings.ocrPageTimeoutMs / 1000) + " s");
      }
    }
    outcome.stopped = outcome.pages.length + outcome.skipped.length < wanted.length;
    return outcome;
  } finally {
    document.close();
  }
}

/** Liczba pikseli z nagłówka WebP w odmianach VP8X, VP8L i VP8; 0 dla nagłówka nierozpoznanego. */
function webpPixels(head: Uint8Array): number {
  if (head.length < 31) return 0;
  const view = new DataView(head.buffer, head.byteOffset, head.length);
  const kind = String.fromCharCode(...head.subarray(12, 16));
  if (kind === "VP8X") return (1 + (view.getUint32(24, true) & 0xffffff)) * (1 + (view.getUint32(27, true) & 0xffffff));
  if (kind === "VP8L") return (1 + (view.getUint32(21, true) & 0x3fff)) * (1 + ((view.getUint32(21, true) >>> 14) & 0x3fff));
  return kind === "VP8 " ? (view.getUint16(26, true) & 0x3fff) * (view.getUint16(28, true) & 0x3fff) : 0;
}

/** Liczba pikseli obrazu z nagłówka pliku; 0, gdy nagłówek jej nie podaje. */
async function headerPixels(file: InputFile): Promise<number> {
  const head = new Uint8Array(await Bun.file(file.path).slice(0, HEADER_BYTES).arrayBuffer());
  if (file.type.format === "webp") return webpPixels(head);
  const header = imageHeader(head, file.type.format);
  return header === null ? 0 : header.width * header.height;
}

/** Obraz dla biblioteki rozpoznawania: plik bez zmian albo PNG po dekodowaniu i pomniejszeniu do limitu pikseli. */
async function ocrInput(backends: MediaBackends, file: InputFile, settings: MediaSettings): Promise<Uint8Array> {
  const pixels = await headerPixels(file);
  if (pixels > IMAGE_MAX_PIXELS) throw new ToolError("too_large", "Obraz " + file.path + " ma " + pixels + " pikseli; limit to " + IMAGE_MAX_PIXELS + ".");
  if (DIRECT_FORMATS.includes(file.type.format) && pixels <= settings.ocrMaxPixels) return new Uint8Array(await Bun.file(file.path).arrayBuffer());
  return encodePng(await (await backends.decode()).image(file.path, settings.ocrMaxPixels));
}

/** Rozpoznaje tekst pliku: obrazu, skanu albo stron PDF. */
async function ocrFile(context: ToolContext, backends: MediaBackends, file: InputFile, options: OcrOptions, settings: MediaSettings): Promise<OcrOutcome> {
  if (file.type.kind === "pdf") return pdfPages(context, backends, file, options, settings);
  if (file.type.kind !== "image") throw new ToolError("unsupported_type", "Plik " + file.path + " nie jest obrazem ani dokumentem PDF.", "Typ pliku podaje polecenie info.");
  const image = await ocrInput(backends, file, settings);
  return { pages: [{ page: 1, source: "ocr", ...(await recognizeImage(context, backends, image, "pliku " + file.path, options, settings)) }], skipped: [], stopped: false };
}

function pagesText(pages: PageText[]): string {
  if (pages.length === 1) return pages[0]?.text ?? "";
  return pages.map((page) => "[strona " + page.page + "]\n" + page.text).join("\n\n");
}

function averageConfidence(pages: PageText[]): number {
  return pages.length === 0 ? 0 : Math.round(pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length);
}

/** Opis niekompletności wyniku: strony pominięte po limicie czasu i zatrzymanie przed końcem. */
function incompleteText(outcome: OcrOutcome): string {
  const parts: string[] = [];
  if (outcome.skipped.length > 0) parts.push("strony pominięte po limicie czasu: " + outcome.skipped.join(", "));
  if (outcome.stopped) parts.push("zatrzymano przed końcem");
  return parts.length === 0 ? "" : ", wynik niekompletny (" + parts.join("; ") + ")";
}

/** Wynik polecenia `ocr`: wiersz podsumowania, tekst i plik szczegółów z położeniem wierszy. */
function ocrResult(context: ToolContext, key: string, outcome: OcrOutcome, options: OcrOptions): CachedResult {
  const pages = outcome.pages;
  const text = pagesText(pages);
  const complete = !outcome.stopped && outcome.skipped.length === 0;
  const details = writeAreaText(context, "ocr/" + key + ".json", JSON.stringify({ languages: options.languages, layout: options.layout, complete, skipped: outcome.skipped, pages }));
  const layers = pages.filter((page) => page.source === "text_layer").length;
  const summary = "Strony: " + pages.length + (layers > 0 ? " (warstwa tekstowa: " + layers + ")" : "") + incompleteText(outcome) + ", znaki: " + text.length + ", pewność: " + averageConfidence(pages) + "%, języki: " + options.languages.join("+") + ", układ wierszy: " + details;
  const data = { pages: pages.length, chars: text.length, confidence: averageConfidence(pages), languages: options.languages, details, partial: !complete, skipped: outcome.skipped };
  return { text: summary + "\n" + text, data, artifacts: [details], complete };
}

export { averageConfidence, ocrFile, ocrOptions, ocrResult, openPdf, pagesText, parsePages };
export type { OcrOptions, OcrOutcome, PageText };
