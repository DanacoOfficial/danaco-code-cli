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
import { encodeBmp } from "./sniff.ts";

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

/** Formaty obrazu przyjmowane przez bibliotekę rozpoznawania bez wcześniejszego dekodowania. */
const DIRECT_FORMATS: readonly string[] = ["png", "jpeg", "bmp", "webp"];
/** Najmniejsza liczba znaków warstwy tekstowej strony PDF, przy której rozpoznawanie jest zbędne. */
const TEXT_LAYER_MIN = 20;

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

async function recognizeImage(backends: MediaBackends, image: Uint8Array, options: OcrOptions): Promise<OcrPage> {
  const ocr = await backends.ocr();
  return filtered(await ocr.recognize({ image, languages: options.languages, layout: options.layout }), options.minConfidence);
}

async function pdfPage(backends: MediaBackends, document: PdfDocument, page: number, options: OcrOptions): Promise<PageText> {
  const layer = options.textLayer ? document.text(page - 1) : "";
  if (layer.length >= TEXT_LAYER_MIN) return { page, source: "text_layer", confidence: 100, text: layer, lines: [] };
  const bitmap = await document.render(page - 1, options.dpi / 72);
  return { page, source: "ocr", ...(await recognizeImage(backends, encodeBmp(bitmap), options)) };
}

async function pdfPages(context: ToolContext, backends: MediaBackends, file: InputFile, options: OcrOptions, settings: MediaSettings): Promise<PageText[]> {
  const pdf = await backends.pdf();
  const document = await pdf.open(new Uint8Array(await Bun.file(file.path).arrayBuffer()));
  try {
    const wanted = (options.pages ?? Array.from({ length: document.pages }, (_unused, index) => index + 1)).filter((page) => page <= document.pages).slice(0, settings.ocrMaxPages);
    const pages: PageText[] = [];
    for (const page of wanted) {
      if (context.signal.aborted) break;
      context.emit("Strona " + page + " (" + (pages.length + 1) + " z " + wanted.length + ")");
      pages.push(await pdfPage(backends, document, page, options));
    }
    return pages;
  } finally {
    document.close();
  }
}

/** Rozpoznaje tekst pliku: obrazu, skanu albo stron PDF. */
async function ocrFile(context: ToolContext, backends: MediaBackends, file: InputFile, options: OcrOptions, settings: MediaSettings): Promise<PageText[]> {
  if (file.type.kind === "pdf") return pdfPages(context, backends, file, options, settings);
  if (file.type.kind !== "image") throw new ToolError("unsupported_type", "Plik " + file.path + " nie jest obrazem ani dokumentem PDF.", "Typ pliku podaje polecenie info.");
  const direct = DIRECT_FORMATS.includes(file.type.format);
  const image = direct ? new Uint8Array(await Bun.file(file.path).arrayBuffer()) : encodeBmp(await (await backends.decode()).image(file.path));
  return [{ page: 1, source: "ocr", ...(await recognizeImage(backends, image, options)) }];
}

function pagesText(pages: PageText[]): string {
  if (pages.length === 1) return pages[0]?.text ?? "";
  return pages.map((page) => "[strona " + page.page + "]\n" + page.text).join("\n\n");
}

function averageConfidence(pages: PageText[]): number {
  return pages.length === 0 ? 0 : Math.round(pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length);
}

/** Wynik polecenia `ocr`: wiersz podsumowania, tekst i plik szczegółów z położeniem wierszy. */
function ocrResult(context: ToolContext, key: string, pages: PageText[], options: OcrOptions): CachedResult {
  const text = pagesText(pages);
  const details = writeAreaText(context, "ocr/" + key + ".json", JSON.stringify({ languages: options.languages, layout: options.layout, pages }));
  const layers = pages.filter((page) => page.source === "text_layer").length;
  const summary = "Strony: " + pages.length + (layers > 0 ? " (warstwa tekstowa: " + layers + ")" : "") + ", znaki: " + text.length + ", pewność: " + averageConfidence(pages) + "%, języki: " + options.languages.join("+") + ", układ wierszy: " + details;
  return { text: summary + "\n" + text, data: { pages: pages.length, chars: text.length, confidence: averageConfidence(pages), languages: options.languages, details }, artifacts: [details] };
}

export { averageConfidence, ocrFile, ocrOptions, ocrResult, pagesText, parsePages };
export type { OcrOptions, PageText };
