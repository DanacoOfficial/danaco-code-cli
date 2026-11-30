// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: read (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie odczytu treści plików multimedialnych wraz z jego
//   poleceniami rozpoznawania tekstu, opisu obrazu, transkrypcji dźwięku, przetwarzania obrazu
//   wideo oraz rozpoznania typu pliku; porządkuje wspólny przebieg walidacji, pamięci podręcznej
//   i wyboru backendów przetwarzania.
// Zależności: komponent definicji narzędzia i klasa błędu z sektora rdzenia, moduły `cache`,
//   `common`, `read-image`, `read-media`, `read-ocr`, `validate`, `settings` oraz definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { cached } from "./cache.ts";
import type { CachedResult } from "./cache.ts";
import { backendsOf, inputFile, settingsOf } from "./common.ts";
import type { InputFile } from "./common.ts";
import type { MediaBackends } from "./backends/types.ts";
import { imageResult, infoResult } from "./read-image.ts";
import { OPERATIONS, enhanceOptions, enhanceResult } from "./read-enhance.ts";
import { audioResult, timeRange, transcribeFile, videoOptions, videoResult } from "./read-media.ts";
import { ocrFile, ocrOptions, ocrResult } from "./read-ocr.ts";
import type { MediaSettings } from "./settings.ts";
import { fileDamage } from "./validate.ts";

/** Stała zawiera wspólną definicję parametru początku zakresu czasu w sekundach. */
const START: JsonSchemaProperty = { type: "number", minimum: 0, description: "Początek zakresu w sekundach. Domyślnie 0." };
/** Stała zawiera wspólną definicję parametru końca zakresu czasu w sekundach. */
const END: JsonSchemaProperty = { type: "number", minimum: 0, description: "Koniec zakresu w sekundach; 0 oznacza koniec pliku. Domyślnie 0." };
/** Stała zawiera wspólną definicję parametru włączającego rozpoznawanie tekstu na obrazie albo klatkach. */
const OCR_FLAG: JsonSchemaProperty = { type: "boolean", description: "Rozpoznaje tekst widoczny na obrazie albo na klatkach. Domyślnie true." };

/** Stała zawiera wspólną definicję parametru włączającego opis obrazu albo klatek wideo przez model sesji. */
const DESCRIBE_FLAG: JsonSchemaProperty = { type: "boolean", description: "Przekazuje obraz (polecenie image) albo klatki kluczowe (polecenie video) modelowi sesji i dołącza opis. Domyślnie true." };

/**
 * Typ opisuje funkcję, która oblicza wynik polecenia na podstawie kontekstu, backendów, opisu pliku, klucza
 * pamięci podręcznej oraz konfiguracji.
 */
type Compute = (context: ToolContext, backends: MediaBackends, file: InputFile, key: string, settings: MediaSettings) => Promise<CachedResult>;

/**
 * Wykonuje wspólny przebieg polecenia odczytu: weryfikuje plik wejściowy, dobiera backendy, obsługuje
 * pamięć podręczną oraz, poza poleceniem rozpoznania typu, sprawdza spójność pliku przed obliczeniem.
 *
 * @param input Parametry wejściowe polecenia przekazane przez wywołującego.
 * @param context Kontekst narzędzia udostępniający kontrolę dostępu, środowisko oraz pamięć podręczną.
 * @param parameters Parametry wpływające na klucz pamięci podręcznej.
 * @param compute Funkcja obliczająca wynik polecenia.
 * @returns Wynik narzędzia, z pamięci podręcznej albo obliczony.
 */
async function run(input: Record<string, unknown>, context: ToolContext, parameters: Record<string, unknown>, compute: Compute): Promise<ToolResult> {
  const settings = settingsOf(context);
  const file = inputFile(context, input["file_path"], settings);
  const backends = backendsOf(context, settings);
  return cached(context, settings.cache && input["cache"] !== false, file, parameters, async (key) => {
    if (context.call.command !== "info") await requireIntact(file);
    return compute(context, backends, file, key, settings);
  });
}

/**
 * Sprawdza spójność budowy pliku i odrzuca plik uszkodzony przed przekazaniem go do bibliotek
 * dekodujących.
 *
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @returns Brak wartości, gdy plik jest spójny.
 * @throws ToolError, gdy wykryto uszkodzenie budowy pliku.
 */
async function requireIntact(file: InputFile): Promise<void> {
  const damage = await fileDamage(file.path, file.bytes, file.type);
  if (damage !== "") throw new ToolError("decode_failed", "Plik " + file.path + " jest uszkodzony: " + damage + ".", "Stan pliku podaje polecenie info.");
}

/**
 * Definicja narzędzia odczytu treści plików multimedialnych wraz z poleceniami rozpoznawania
 * tekstu, opisu obrazu, transkrypcji dźwięku, przetwarzania obrazu wideo oraz rozpoznania typu
 * pliku; każde polecenie określa własne parametry oraz procedurę obliczenia wyniku.
 */
const mediaRead = defineCommandTool({
  name: "MediaRead",
  title: "Odczyt obrazu, dźwięku i wideo",
  description:
    "Odczytuje treść plików multimedialnych w procesie Code CLI: tekst z obrazu, skanu i PDF, opis obrazu, transkrypcję dźwięku, klatki kluczowe i transkrypcję wideo, typ i parametry pliku. Wynik przychodzi samoczynnie; pełna treść i pliki pochodne trafiają do katalogu sesji.",
  sideEffects: "read",
  shared: {
    file_path: { type: "string", minLength: 1, description: "Ścieżka pliku do odczytu. Domyślnie brak (wymagany)." },
    cache: { type: "boolean", description: "Zwraca wynik zapisany wcześniej dla tej samej treści pliku i tych samych parametrów. Domyślnie true." },
  },
  commands: {
    ocr: {
      description: "tekst z obrazu, skanu albo stron PDF z pewnością i położeniem wierszy",
      properties: {
        languages: { type: "array", minItems: 1, maxItems: 6, items: { type: "string", pattern: "^[a-z_]{2,12}$" }, description: "Języki rozpoznawania w kodach trzyliterowych: pol, eng, deu, fra, ukr, rus. Domyślnie wszystkie sześć; zawężenie do jednego pisma przyspiesza odczyt." },
        layout: { type: "string", enum: ["auto", "block", "column", "line", "word", "sparse"], description: "Układ treści: strona z podziałem samoczynnym, jeden blok, jedna kolumna, jeden wiersz, jedno słowo albo tekst rozproszony. Domyślnie auto." },
        pages: { type: "string", pattern: "^[0-9]+(-[0-9]+)?(,[0-9]+(-[0-9]+)?)*$", description: "Strony PDF numerowane od 1, np. 1-3,5. Domyślnie wszystkie strony do limitu Operatora." },
        dpi: { type: "integer", minimum: 72, maximum: 600, description: "Rozdzielczość rasteryzacji stron PDF. Domyślnie 200." },
        min_confidence: { type: "number", minimum: 0, maximum: 100, description: "Najniższa pewność wiersza w procentach; wiersze poniżej progu są pomijane. Domyślnie 0." },
        text_layer: { type: "string", enum: ["auto", "never"], description: "Użycie warstwy tekstowej PDF zamiast rozpoznawania: auto albo never. Domyślnie auto." },
      },
      required: ["file_path"],
      run: (input, context) => {
        const options = ocrOptions(input, settingsOf(context));
        return run(input, context, { ...options }, async (inner, backends, file, key, settings) => ocrResult(inner, key, await ocrFile(inner, backends, file, options, settings), options));
      },
    },
    image: {
      description: "opis obrazu: format, wymiary, metadane, tekst oraz opis od modelu sesji",
      properties: {
        ocr: OCR_FLAG,
        describe: DESCRIBE_FLAG,
        question: { type: "string", minLength: 1, maxLength: 2000, description: "Pytanie do modelu sesji o zawartość obrazu. Domyślnie prośba o zwięzły opis." },
      },
      required: ["file_path"],
      run: (input, context) =>
        run(input, context, { ocr: input["ocr"] !== false, describe: input["describe"] !== false, question: input["question"] ?? "" }, (inner, backends, file, _key, settings) => imageResult(inner, backends, file, input, settings)),
    },
    audio: {
      description: "transkrypcja nagrania z sygnaturami czasu i rozpoznaniem języka",
      properties: {
        start_s: START,
        end_s: END,
        timestamps: { type: "string", enum: ["segment", "none"], description: "Sygnatury czasu w wyniku: segment (początek każdego odcinka) albo none (sam tekst). Domyślnie segment." },
      },
      required: ["file_path"],
      run: (input, context) => {
        const range = timeRange(input);
        const timestamps = typeof input["timestamps"] === "string" ? input["timestamps"] : "segment";
        return run(input, context, { ...range, timestamps }, async (inner, backends, file, key, settings) => audioResult(inner, key, await transcribeFile(inner, backends, file, range, settings), timestamps));
      },
    },
    video: {
      description: "metadane wideo, klatki kluczowe w zadanym odstępie, tekst z klatek i transkrypcja ścieżki dźwiękowej",
      properties: {
        start_s: START,
        end_s: END,
        ocr: OCR_FLAG,
        interval_s: { type: "number", minimum: 0, maximum: 3600, description: "Najmniejszy odstęp między klatkami kluczowymi w sekundach. Domyślnie 10." },
        max_frames: { type: "integer", minimum: 0, maximum: 2000, description: "Najwyższa liczba zapisanych klatek, w granicach limitu Operatora. Domyślnie 12." },
        transcribe: { type: "boolean", description: "Transkrybuje ścieżkę dźwiękową. Domyślnie true." },
        describe: DESCRIBE_FLAG,
      },
      required: ["file_path"],
      run: (input, context) => {
        const options = videoOptions(input, settingsOf(context));
        return run(input, context, { ...options }, (inner, backends, file, key, settings) => videoResult(inner, backends, file, key, options, settings));
      },
    },
    enhance: {
      description: "naprawa i poprawa obrazu: prostowanie, odszumianie, wyrównanie tła, kontrast, wyostrzanie i powiększanie siecią Real-ESRGAN",
      properties: {
        operations: { type: "array", minItems: 1, maxItems: OPERATIONS.length, items: { type: "string", enum: [...OPERATIONS] }, description: "Operacje do wykonania: deskew (prostowanie pochylenia), denoise (odszumianie), flatten (wyrównanie tła dokumentu), contrast (rozciągnięcie kontrastu), sharpen (wyostrzanie). Domyślnie deskew, denoise, contrast i sharpen." },
        scale: { type: "integer", minimum: 1, maximum: 4, description: "Współczynnik powiększenia; wartość większa od 1 włącza powiększanie siecią Real-ESRGAN. Domyślnie 1." },
      },
      required: ["file_path"],
      run: (input, context) => {
        const options = enhanceOptions(input);
        return run(input, context, { ...options }, (inner, backends, file, key, settings) => enhanceResult(inner, backends, file, key, options, settings));
      },
    },
    info: {
      description: "typ pliku rozpoznany po treści i jego parametry",
      required: ["file_path"],
      run: (input, context) => run(input, context, {}, (_inner, backends, file) => infoResult(backends, file)),
    },
  },
});

export { mediaRead };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
