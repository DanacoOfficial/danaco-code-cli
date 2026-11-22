// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: read-ocr (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł realizuje rozpoznawanie tekstu z obrazów, skanów oraz stron dokumentów
//   PDF; przygotowuje obraz wejściowy, wykorzystuje warstwę tekstową dokumentu, gdy jest dostępna,
//   obsługuje limity czasu i zatrzymanie oraz składa wynik tekstowy wraz z plikiem szczegółów.
// Zależności: klasa błędu i typy z sektora rdzenia, moduły `common`, `png`, `sniff`, `settings`
//   oraz definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { MediaBackends, OcrLayout, OcrLine, OcrPage, OcrRequest, PdfDocument } from "./backends/types.ts";
import type { CachedResult } from "./cache.ts";
import { writeAreaText } from "./common.ts";
import type { InputFile } from "./common.ts";
import type { MediaSettings } from "./settings.ts";
import { encodePng } from "./png.ts";
import { imageHeader } from "./sniff.ts";

/**
 * Interfejs opisuje opcje rozpoznawania tekstu. Pola określają języki rozpoznawania, układ treści, wybór stron,
 * rozdzielczość rasteryzacji, próg pewności wiersza oraz zgodę na użycie warstwy tekstowej.
 */
interface OcrOptions {
  languages: string[];
  layout: OcrLayout;
  /** Numery stron od 1; `null` oznacza wszystkie strony do limitu Operatora. */
  pages: number[] | null;
  dpi: number;
  minConfidence: number;
  textLayer: boolean;
}

/**
 * Interfejs opisuje tekst pojedynczej strony. Pola określają numer strony, źródło tekstu, poziom pewności, treść
 * tekstową oraz wiersze wraz z ich położeniem.
 */
interface PageText {
  page: number;
  source: "ocr" | "text_layer";
  confidence: number;
  text: string;
  lines: OcrLine[];
  /** Pole zawiera nazwę odczytu, który dał tekst strony: `ppocr` albo `tesseract`. */
  engine?: string;
  /** Pole zawiera kroki przygotowania obrazu wykonane przed odczytem strony. */
  preparation?: string[];
}

/**
 * Interfejs opisuje wynik rozpoznawania tekstu. Pole `pages` zawiera strony odczytane, pole `skipped` numery stron
 * pominiętych po limicie czasu, a pole `stopped` znacznik zatrzymania przed końcem.
 */
interface OcrOutcome {
  pages: PageText[];
  skipped: number[];
  stopped: boolean;
}

/**
 * Stała zawiera formaty obrazu przyjmowane przez bibliotekę rozpoznawania bez wcześniejszego dekodowania; format
 * BMP jest dekodowany, ponieważ biblioteka przepisuje go bajt po bajcie i przy dużym obrazie nie
 * kończy pracy.
 */
const DIRECT_FORMATS: readonly string[] = ["png", "jpeg", "webp"];
/** Najmniejsza liczba znaków warstwy tekstowej strony PDF, przy której rozpoznawanie jest zbędne. */
const TEXT_LAYER_MIN = 20;
/** Stała określa liczbę początkowych bajtów pliku odczytywanych w celu ustalenia liczby pikseli obrazu. */
const HEADER_BYTES = 256 * 1024;
/** Stała określa największą liczbę pikseli obrazu przyjmowanego do dekodowania. */
const IMAGE_MAX_PIXELS = 500_000_000;

/**
 * Rozwija zapis zakresów stron do uporządkowanej listy numerów stron bez powtórzeń.
 *
 * @param value Zapis stron złożony z liczb i zakresów rozdzielonych przecinkami.
 * @returns Uporządkowana lista numerów stron.
 * @throws ToolError, gdy zapis zawiera niepoprawny zakres stron.
 */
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

/**
 * Buduje opcje rozpoznawania tekstu na podstawie parametrów wejściowych oraz konfiguracji.
 *
 * @param input Parametry wejściowe polecenia.
 * @param settings Konfiguracja narzędzi mediów.
 * @returns Opcje rozpoznawania tekstu.
 */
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

/**
 * Odrzuca wiersze o pewności poniżej progu i składa tekst strony z wierszy pozostałych.
 *
 * @param page Strona rozpoznania wraz z wierszami i poziomem pewności.
 * @param minConfidence Próg pewności wiersza; wartość niedodatnia pozostawia stronę bez zmian.
 * @returns Strona z tekstem i wierszami ograniczonymi do wierszy spełniających próg.
 */
function filtered(page: OcrPage, minConfidence: number): OcrPage {
  if (minConfidence <= 0) return page;
  const lines = page.lines.filter((line) => line.confidence >= minConfidence);
  const confidence = lines.length === 0 ? 0 : Math.round(lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length);
  return { ...page, text: lines.map((line) => line.text).join("\n"), confidence, lines };
}

/**
 * Rozpoznaje tekst na pojedynczym obrazie i odfiltrowuje wiersze poniżej progu pewności.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania.
 * @param backends Zestaw backendów przetwarzania udostępniający rozpoznawanie tekstu.
 * @param image Dane obrazu w formacie przyjmowanym przez bibliotekę rozpoznawania.
 * @param source Opis źródła obrazu dołączany do komunikatów.
 * @param options Opcje rozpoznawania tekstu.
 * @param settings Konfiguracja narzędzi mediów, w tym limit czasu rozpoznawania.
 * @returns Strona rozpoznania z tekstem i wierszami po odfiltrowaniu.
 */
async function recognizeImage(context: ToolContext, backends: MediaBackends, image: Uint8Array, source: string, options: OcrOptions, settings: MediaSettings, extra: Pick<OcrRequest, "bitmap" | "path"> = {}): Promise<OcrPage> {
  const ocr = await backends.ocr();
  const page = await ocr.recognize({ image, ...extra, languages: options.languages, layout: options.layout, source, timeoutMs: settings.ocrPageTimeoutMs, signal: context.signal });
  return filtered(page, options.minConfidence);
}

/**
 * Otwiera dokument PDF, zamieniając błąd biblioteki na błąd narzędzia zawierający ścieżkę pliku.
 *
 * @param backends Zestaw backendów przetwarzania udostępniający odczyt dokumentu PDF.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @returns Otwarty dokument PDF.
 * @throws ToolError, gdy dokumentu nie udało się otworzyć z powodu uszkodzenia pliku.
 */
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

/**
 * Odczytuje tekst pojedynczej strony dokumentu PDF: korzysta z warstwy tekstowej, gdy jest
 * wystarczająca, albo rasteryzuje stronę i rozpoznaje jej treść.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania.
 * @param backends Zestaw backendów przetwarzania.
 * @param document Otwarty dokument PDF.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param page Numer strony liczony od jedności.
 * @param options Opcje rozpoznawania tekstu.
 * @param settings Konfiguracja narzędzi mediów.
 * @returns Tekst strony wraz ze źródłem, poziomem pewności oraz wierszami.
 */
async function pdfPage(context: ToolContext, backends: MediaBackends, document: PdfDocument, file: InputFile, page: number, options: OcrOptions, settings: MediaSettings): Promise<PageText> {
  const layer = options.textLayer ? await document.text(page - 1) : "";
  if (layer.length >= TEXT_LAYER_MIN) return { page, source: "text_layer", confidence: 100, text: layer, lines: [] };
  const bitmap = await document.render(page - 1, options.dpi / 72, settings.ocrMaxPixels);
  const image = await encodePng(bitmap);
  return { page, source: "ocr", ...(await recognizeImage(context, backends, image, "strony " + page + " pliku " + file.path, options, settings, { bitmap })) };
}

/**
 * Odczytuje kod błędu narzędzia, gdy wartość jest błędem narzędzia.
 *
 * @param error Przechwycona wartość błędu.
 * @returns Kod błędu narzędzia albo pusty tekst dla innych wartości.
 */
function errorCode(error: unknown): string {
  return error instanceof ToolError ? error.code : "";
}

/**
 * Odczytuje tekst kolejnych stron dokumentu PDF: strona przekraczająca limit czasu zostaje
 * pominięta, a zatrzymanie kończy odczyt z wynikiem częściowym.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania oraz zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param options Opcje rozpoznawania tekstu, w tym wybór stron.
 * @param settings Konfiguracja narzędzi mediów, w tym limit liczby stron i czasu.
 * @returns Wynik rozpoznawania z odczytanymi i pominiętymi stronami oraz znacznikiem zatrzymania.
 */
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

/**
 * Odczytuje liczbę pikseli obrazu z nagłówka pliku WebP w odmianach: rozszerzonej, bezstratnej oraz stratnej.
 *
 * @param head Bufor początkowych bajtów pliku.
 * @returns Liczba pikseli obrazu albo zero dla nagłówka nierozpoznanego.
 */
function webpPixels(head: Uint8Array): number {
  if (head.length < 31) return 0;
  const view = new DataView(head.buffer, head.byteOffset, head.length);
  const kind = String.fromCharCode(...head.subarray(12, 16));
  if (kind === "VP8X") return (1 + (view.getUint32(24, true) & 0xffffff)) * (1 + (view.getUint32(27, true) & 0xffffff));
  if (kind === "VP8L") return (1 + (view.getUint32(21, true) & 0x3fff)) * (1 + ((view.getUint32(21, true) >>> 14) & 0x3fff));
  return kind === "VP8 " ? (view.getUint16(26, true) & 0x3fff) * (view.getUint16(28, true) & 0x3fff) : 0;
}

/**
 * Odczytuje liczbę pikseli obrazu z nagłówka pliku.
 *
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @returns Liczba pikseli obrazu albo zero, gdy nagłówek jej nie podaje.
 */
async function headerPixels(file: InputFile): Promise<number> {
  const head = new Uint8Array(await Bun.file(file.path).slice(0, HEADER_BYTES).arrayBuffer());
  if (file.type.format === "webp") return webpPixels(head);
  const header = imageHeader(head, file.type.format);
  return header === null ? 0 : header.width * header.height;
}

/**
 * Przygotowuje obraz dla biblioteki rozpoznawania: plik bez zmian, gdy format jest przyjmowany
 * bezpośrednio, albo obraz PNG po dekodowaniu i pomniejszeniu do limitu pikseli.
 *
 * @param backends Zestaw backendów przetwarzania udostępniający dekoder.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param settings Konfiguracja narzędzi mediów, w tym limit pikseli obrazu.
 * @returns Dane obrazu w formacie przyjmowanym przez bibliotekę rozpoznawania.
 * @throws ToolError, gdy liczba pikseli obrazu przekracza dopuszczalny limit.
 */
async function ocrInput(backends: MediaBackends, file: InputFile, settings: MediaSettings): Promise<Uint8Array> {
  const pixels = await headerPixels(file);
  if (pixels > IMAGE_MAX_PIXELS) throw new ToolError("too_large", "Obraz " + file.path + " ma " + pixels + " pikseli; limit to " + IMAGE_MAX_PIXELS + ".");
  if (DIRECT_FORMATS.includes(file.type.format) && pixels <= settings.ocrMaxPixels) return new Uint8Array(await Bun.file(file.path).arrayBuffer());
  return encodePng(await (await backends.decode()).image(file.path, settings.ocrMaxPixels));
}

/**
 * Rozpoznaje tekst pliku: obrazu, skanu albo stron dokumentu PDF.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania oraz zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param options Opcje rozpoznawania tekstu.
 * @param settings Konfiguracja narzędzi mediów.
 * @returns Wynik rozpoznawania z odczytanymi stronami.
 * @throws ToolError, gdy plik nie jest obrazem ani dokumentem PDF.
 */
async function ocrFile(context: ToolContext, backends: MediaBackends, file: InputFile, options: OcrOptions, settings: MediaSettings): Promise<OcrOutcome> {
  if (file.type.kind === "pdf") return pdfPages(context, backends, file, options, settings);
  if (file.type.kind !== "image") throw new ToolError("unsupported_type", "Plik " + file.path + " nie jest obrazem ani dokumentem PDF.", "Typ pliku podaje polecenie info.");
  const image = await ocrInput(backends, file, settings);
  return { pages: [{ page: 1, source: "ocr", ...(await recognizeImage(context, backends, image, "pliku " + file.path, options, settings, { path: file.path })) }], skipped: [], stopped: false };
}

/**
 * Składa tekst wszystkich stron: pojedyncza strona daje sam tekst, a wiele stron tekst poprzedzony
 * oznaczeniem numeru strony.
 *
 * @param pages Lista tekstów stron.
 * @returns Połączony tekst stron.
 */
function pagesText(pages: PageText[]): string {
  if (pages.length === 1) return pages[0]?.text ?? "";
  return pages.map((page) => "[strona " + page.page + "]\n" + page.text).join("\n\n");
}

/**
 * Oblicza średni poziom pewności rozpoznania dla listy stron.
 *
 * @param pages Lista tekstów stron wraz z poziomem pewności.
 * @returns Średni poziom pewności albo zero dla pustej listy.
 */
function averageConfidence(pages: PageText[]): number {
  return pages.length === 0 ? 0 : Math.round(pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length);
}

/**
 * Składa opis niekompletności wyniku: strony pominięte po limicie czasu oraz zatrzymanie przed
 * końcem.
 *
 * @param outcome Wynik rozpoznawania tekstu.
 * @returns Opis niekompletności albo pusty tekst, gdy wynik jest kompletny.
 */
function incompleteText(outcome: OcrOutcome): string {
  const parts: string[] = [];
  if (outcome.skipped.length > 0) parts.push("strony pominięte po limicie czasu: " + outcome.skipped.join(", "));
  if (outcome.stopped) parts.push("zatrzymano przed końcem");
  return parts.length === 0 ? "" : ", wynik niekompletny (" + parts.join("; ") + ")";
}

/**
 * Buduje wynik polecenia rozpoznawania tekstu: wiersz podsumowania, treść tekstową oraz plik
 * szczegółów z położeniem wierszy.
 *
 * @param context Kontekst narzędzia udostępniający zapis w obszarze roboczym sesji.
 * @param key Klucz pamięci podręcznej wyznaczający nazwę pliku szczegółów.
 * @param outcome Wynik rozpoznawania tekstu.
 * @param options Opcje rozpoznawania tekstu.
 * @returns Wynik polecenia wraz z tekstem, danymi strukturalnymi oraz plikiem szczegółów.
 */
function ocrResult(context: ToolContext, key: string, outcome: OcrOutcome, options: OcrOptions): CachedResult {
  const pages = outcome.pages;
  const text = pagesText(pages);
  const complete = !outcome.stopped && outcome.skipped.length === 0;
  const details = writeAreaText(context, "ocr/" + key + ".json", JSON.stringify({ languages: options.languages, layout: options.layout, complete, skipped: outcome.skipped, pages }));
  const layers = pages.filter((page) => page.source === "text_layer").length;
  const engines = [...new Set(pages.flatMap((page) => (page.engine === undefined ? [] : [page.engine === "tesseract" ? "Tesseract" : "PP-OCR"])))];
  const steps = [...new Set(pages.flatMap((page) => page.preparation ?? []))];
  const reading = engines.length > 0 ? ", odczyt: " + engines.join("+") + (steps.length > 0 ? " (przygotowanie obrazu: " + steps.join("; ") + ")" : "") : "";
  const summary = "Strony: " + pages.length + (layers > 0 ? " (warstwa tekstowa: " + layers + ")" : "") + incompleteText(outcome) + ", znaki: " + text.length + ", pewność: " + averageConfidence(pages) + "%, języki: " + options.languages.join("+") + reading + ", układ wierszy: " + details;
  const data = { pages: pages.length, chars: text.length, confidence: averageConfidence(pages), languages: options.languages, engines, details, partial: !complete, skipped: outcome.skipped };
  return { text: summary + "\n" + text, data, artifacts: [details], complete };
}

export { averageConfidence, ocrFile, ocrOptions, ocrResult, openPdf, pagesText, parsePages };
export type { OcrOptions, OcrOutcome, PageText };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
