// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: read-enhance (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł realizuje polecenie naprawy i poprawy obrazu. Dekoduje obraz, wykonuje wskazane
//   operacje (prostowanie, odszumianie, wyrównanie tła, rozciągnięcie kontrastu, wyostrzanie i powiększanie siecią
//   Real-ESRGAN), zapisuje wynik jako plik PNG w obszarze roboczym sesji i składa wynik tekstowy z opisem kroków.
// Zależności: klasa błędu i typy z sektora rdzenia, moduły `common`, `enhance`, `png` oraz definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { MediaBackends } from "./backends/types.ts";
import type { CachedResult } from "./cache.ts";
import { writeArea } from "./common.ts";
import type { InputFile } from "./common.ts";
import { enhanceBitmap } from "./enhance.ts";
import type { EnhanceOptions } from "./enhance.ts";
import { encodePng } from "./png.ts";
import type { MediaSettings } from "./settings.ts";

/** Stała zawiera nazwy operacji poprawy obrazu przyjmowane w parametrze `operations`. */
const OPERATIONS = ["deskew", "denoise", "flatten", "contrast", "sharpen"] as const;

/** Stała zawiera operacje wykonywane, gdy parametr `operations` nie został podany. */
const DEFAULT_OPERATIONS: readonly string[] = ["deskew", "denoise", "contrast", "sharpen"];

/** Stała określa największą liczbę pikseli obrazu wynikowego. */
const OUTPUT_MAX_PIXELS = 80_000_000;

/**
 * Buduje opcje poprawy obrazu z parametrów wejściowych polecenia.
 *
 * @param input Parametry wejściowe polecenia.
 * @returns Opcje poprawy obrazu.
 * @throws ToolError, gdy lista operacji zawiera nieznaną operację.
 */
function enhanceOptions(input: Record<string, unknown>): EnhanceOptions {
  const requested = Array.isArray(input["operations"]) && input["operations"].length > 0 ? input["operations"].map(String) : DEFAULT_OPERATIONS;
  const unknown = requested.filter((name) => !(OPERATIONS as readonly string[]).includes(name));
  if (unknown.length > 0) throw new ToolError("invalid_argument", "Nieznana operacja poprawy obrazu: " + unknown.join(", ") + ".", "Dostępne operacje: " + OPERATIONS.join(", ") + ".");
  const scale = typeof input["scale"] === "number" ? Math.max(1, Math.min(4, Math.round(input["scale"]))) : 1;
  return { deskew: requested.includes("deskew"), denoise: requested.includes("denoise"), flatten: requested.includes("flatten"), contrast: requested.includes("contrast"), sharpen: requested.includes("sharpen"), scale };
}

/**
 * Buduje wynik polecenia poprawy obrazu: zapisuje obraz po poprawie w obszarze roboczym sesji i opisuje wykonane kroki.
 *
 * @param context Kontekst narzędzia udostępniający zapis w obszarze roboczym sesji i zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania udostępniający dekoder i sieć powiększającą.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param key Klucz pamięci podręcznej wyznaczający nazwę pliku wynikowego.
 * @param options Opcje poprawy obrazu.
 * @param settings Konfiguracja narzędzi mediów.
 * @returns Wynik polecenia wraz z tekstem, danymi strukturalnymi i ścieżką pliku wynikowego.
 * @throws ToolError, gdy plik nie jest obrazem albo wynik przekroczyłby limit pikseli.
 */
async function enhanceResult(context: ToolContext, backends: MediaBackends, file: InputFile, key: string, options: EnhanceOptions, settings: MediaSettings): Promise<CachedResult> {
  if (file.type.kind !== "image") throw new ToolError("unsupported_type", "Plik " + file.path + " nie jest obrazem.", "Typ pliku podaje polecenie info.");
  const bitmap = await (await backends.decode()).image(file.path, settings.ocrMaxPixels);
  if (bitmap.width * bitmap.height * options.scale * options.scale > OUTPUT_MAX_PIXELS) throw new ToolError("too_large", "Obraz po powiększeniu miałby ponad " + OUTPUT_MAX_PIXELS + " pikseli.", "Parametr scale zmniejsza wynik.");
  context.emit("Poprawa obrazu: " + bitmap.width + "×" + bitmap.height);
  const upscaler = options.scale > 1 && backends.upscaler !== undefined ? await backends.upscaler() : null;
  const { bitmap: improved, report } = await enhanceBitmap(bitmap, options, upscaler, context.signal);
  const path = writeArea(context, "image/" + key + ".png", await encodePng(improved));
  const steps = report.steps.length > 0 ? report.steps.join("; ") : "bez zmian";
  const text = "Obraz poprawiony: " + bitmap.width + "×" + bitmap.height + " → " + report.width + "×" + report.height + ", kroki: " + steps + ", plik: " + path;
  return { text, data: { width: report.width, height: report.height, steps: report.steps, deskew_degrees: report.deskewDegrees, noise: report.noise, neural: report.neural, path }, artifacts: [path], complete: !context.signal.aborted };
}

export { OPERATIONS, enhanceOptions, enhanceResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
