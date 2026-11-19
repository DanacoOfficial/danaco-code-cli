// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineTool, ToolError } from "../core/index.ts";
import type { ToolAnnotations, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { openAccess, withWarning } from "./access.ts";
import { readMarks } from "./cards.ts";
import { categoriesList, categoryList, hitLine } from "./listing.ts";
import type { ListingOptions } from "./listing.ts";
import { DATA_DIRECTORY } from "./settings.ts";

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

/** Wpis tabeli kategorii: człon nazwy narzędzia po „Programs” i jednozdaniowy opis. */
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

async function programsCatalog(input: CatalogInput, context: ToolContext): Promise<ToolResult> {
  const { access, options } = await listingOptions(context);
  const category = input.category ?? "";
  if (category === "" && (input.subcategory ?? "") !== "") throw new ToolError("invalid_argument", "Pole subcategory wymaga pola category.", "Podaj kategorię, do której należy podkategoria; wykaz kategorii zwraca wywołanie bez parametrów.");
  const text = category === "" ? categoriesList(options) : categoryList(options, category, input.subcategory ?? "");
  return { text: withWarning(access, text) };
}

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

/** Tabela nazw narzędzi kategorii (klucz kategorii → człon nazwy i opis); jedyne miejsce z aliasami, np. `danaco` → `Own`. */
function categoryNames(file = join(DATA_DIRECTORY, "categories.json")): Record<string, CategoryName> {
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, CategoryName>;
}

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

/** Narzędzia kategorii z tabeli nazw; integrator może podać tabelę zbudowaną z rejestru katalogu. */
function categoryTools(names: Record<string, CategoryName> = categoryNames()): ToolDefinition[] {
  return Object.keys(names)
    .sort()
    .map((category) => categoryTool(category, names[category] as CategoryName));
}

export { catalogTool, categoryTools, categoryNames };
export type { CategoryName };
