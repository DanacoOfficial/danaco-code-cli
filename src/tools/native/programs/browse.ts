// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: browse (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzia przeglądania katalogu programów: narzędzie wykazu
//   kategorii i ich zawartości oraz zbiór narzędzi zbudowanych po jednym na kategorię katalogu.
//   Narzędzia kategorii powstają na podstawie tabeli nazw kategorii.
// Zależności: definicja narzędzia i typy z sektora współdzielonego, przygotowanie dostępu do
//   katalogu, stan odczytu kart, składanie wykazów oraz położenie plików danych grupy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { readResource } from "../../../core/resources.ts";
import { defineTool, ToolError } from "../core/index.ts";
import type { ToolAnnotations, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { openAccess, withWarning } from "./access.ts";
import { readMarks } from "./cards.ts";
import { categoriesList, categoryList, hitLine } from "./listing.ts";
import type { ListingOptions } from "./listing.ts";
import { DATA_RESOURCES } from "./settings.ts";

const CATEGORY_QUERY_LIMIT = 30;
const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

interface CatalogInput extends Record<string, unknown> {
  category?: string;
  subcategory?: string;
}

interface CategoryInput extends Record<string, unknown> {
  query?: string;
  subcategory?: string;
}

/**
 * Wpis tabeli nazw kategorii. Pole `member` niesie człon nazwy narzędzia dopisywany po przedrostku
 * „Programs”, pole `summary` jednozdaniowy opis kategorii, a opcjonalne pole `title` nazwę
 * kategorii w tytule narzędzia.
 */
interface CategoryName {
  member: string;
  summary: string;
  /** Nazwa kategorii w tytule narzędzia, gdy klucz kategorii zawiera słowo niedozwolone w nazwach narzędzi. */
  title?: string;
}

async function listingOptions(context: ToolContext) {
  const access = await openAccess(context);
  const options: ListingOptions = { catalog: access.catalog, marks: readMarks(context), lineChars: access.settings.lineChars };
  return { access, options };
}

/**
 * Realizuje narzędzie wykazu katalogu. Bez wskazania kategorii zwraca wykaz kategorii; wskazanie
 * kategorii zwraca jej podkategorie albo programy, a wskazanie podkategorii jej programy.
 *
 * @param input Parametry wywołania zawierające opcjonalną kategorię i podkategorię.
 * @param context Kontekst narzędzia udostępniający środowisko oraz obszar sesji.
 * @returns Wynik narzędzia z tekstem wykazu, poprzedzonym ewentualnym ostrzeżeniem
 *   synchronizacji.
 * @throws Błąd narzędzia, gdy podano podkategorię bez kategorii nadrzędnej.
 */
async function programsCatalog(input: CatalogInput, context: ToolContext): Promise<ToolResult> {
  const { access, options } = await listingOptions(context);
  const category = input.category ?? "";
  if (category === "" && (input.subcategory ?? "") !== "") throw new ToolError("invalid_argument", "Pole subcategory wymaga pola category.", "Podaj kategorię, do której należy podkategoria; wykaz kategorii zwraca wywołanie bez parametrów.");
  const text = category === "" ? categoriesList(options) : categoryList(options, category, input.subcategory ?? "");
  return { text: withWarning(access, text) };
}

/**
 * Definicja narzędzia przeglądu katalogu programów. Narzędzie jest tylko do odczytu i zwraca
 * wykaz kategorii, ich podkategorii albo programów zależnie od podanych parametrów.
 */
const catalogTool = defineTool<CatalogInput>({
  name: "ProgramsCatalog",
  title: "Katalog programów",
  description:
    "Przegląda katalog programów: bez `category` zwraca wykaz kategorii (`kategoria (liczba programów) — opis`), z `category` jej podkategorie z licznikami albo programy kategorii bez podziału, " +
    "a z `subcategory` programy podkategorii. Znacznik `[karta]` oznacza program, którego kartę trzeba odczytać przed użyciem. " +
    "Właściwe przed wyborem programu w nieznanej dziedzinie i przed uznaniem, że programu brak; wyszukiwanie według zadania wykonuje SearchPrograms.",
  sideEffects: "read",
  annotations: READ_ONLY,
  inputSchema: {
    type: "object",
    properties: {
      category: { type: "string", maxLength: 60, description: "Kategoria do otwarcia; bez niej wynikiem jest wykaz kategorii. Domyślnie brak." },
      subcategory: { type: "string", maxLength: 120, description: "Klucz podkategorii z wykazu kategorii; zwraca jej programy; wymaga pola category, a kategoria bez podziału nie przyjmuje tego pola. Domyślnie brak." },
    },
    additionalProperties: false,
  },
  run: programsCatalog,
});

/**
 * Wczytuje tabelę nazw narzędzi kategorii odwzorowującą klucz kategorii na człon nazwy narzędzia
 * i opis. Tabela jest jedynym miejscem definiującym aliasy nazw kategorii.
 *
 * @param file Ścieżka pliku tabeli nazw kategorii; domyślnie zasób danych grupy programów odczytywany loaderem zasobów.
 * @returns Odwzorowanie klucza kategorii na wpis tabeli nazw.
 */
function categoryNames(file?: string): Record<string, CategoryName> {
  const text = file === undefined ? readResource(`${DATA_RESOURCES}/categories.json`) : readFileSync(file, "utf8");
  return JSON.parse(text) as Record<string, CategoryName>;
}

/**
 * Buduje definicję narzędzia dla jednej kategorii katalogu. Bez parametrów narzędzie zwraca
 * podkategorie z licznikami, parametr podkategorii jej programy, a parametr zapytania programy
 * kategorii pasujące do słów kluczowych.
 *
 * @param category Klucz kategorii katalogu.
 * @param info Wpis tabeli nazw opisujący człon nazwy, opis oraz tytuł narzędzia.
 * @returns Definicja narzędzia kategorii gotowa do rejestracji.
 */
function categoryTool(category: string, info: CategoryName): ToolDefinition {
  return defineTool<CategoryInput>({
    name: "Programs" + info.member,
    title: "Kategoria " + (info.title ?? category),
    description:
      info.summary +
      " Bez parametrów zwraca podkategorie z licznikami (kategoria bez podziału: wszystkie programy), `subcategory` programy podkategorii, a `query` programy kategorii pasujące do słów kluczowych. " +
      "Znacznik `[karta]` oznacza program, którego kartę trzeba odczytać przed użyciem (ProgramsDescribe). Wyszukiwanie w całym katalogu wykonuje SearchPrograms.",
    sideEffects: "read",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 2, maxLength: 200, description: "Słowa kluczowe zawężające wykaz do programów tej kategorii. Domyślnie brak." },
        subcategory: { type: "string", maxLength: 120, description: "Klucz podkategorii z wykazu kategorii; zwraca jej programy; pomijany, gdy podano query, i odrzucany w kategorii bez podziału. Domyślnie brak; kategoria z podziałem zwraca wtedy wykaz podkategorii." },
      },
      additionalProperties: false,
    },
    async run(input, context) {
      const { access, options } = await listingOptions(context);
      if (input.query === undefined || input.query.trim() === "") return { text: withWarning(access, categoryList(options, category, input.subcategory ?? "")) };
      const hits = access.catalog.search(input.query, category, CATEGORY_QUERY_LIMIT);
      const text = hits.length === 0 ? "Brak wyników: „" + input.query + "” w kategorii " + category + "." : hits.map((hit) => hitLine(options, hit)).join("\n");
      return { text: withWarning(access, text) };
    },
  }) as ToolDefinition;
}

/**
 * Buduje zbiór definicji narzędzi kategorii na podstawie tabeli nazw, uporządkowany alfabetycznie
 * według klucza kategorii. Integrator może podać tabelę zbudowaną z rejestru katalogu.
 *
 * @param names Tabela nazw kategorii; domyślnie tabela wczytana z pliku danych grupy.
 * @returns Lista definicji narzędzi, po jednej na kategorię.
 */
function categoryTools(names: Record<string, CategoryName> = categoryNames()): ToolDefinition[] {
  return Object.keys(names)
    .sort()
    .map((category) => categoryTool(category, names[category] as CategoryName));
}

export { catalogTool, categoryTools, categoryNames };
export type { CategoryName };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
