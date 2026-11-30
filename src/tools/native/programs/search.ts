// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: search (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie wyszukiwania programów i skilli katalogu według
//   zadania, tematu albo nazwy, w obrębie przydziału profilu. Obsługuje pojedyncze i złożone
//   zapytania, zawężenie do kategorii oraz ograniczenie rodzaju i liczby wyników.
// Zależności: definicja narzędzia i typy z sektora współdzielonego, przygotowanie dostępu do
//   katalogu, stan odczytu kart oraz składanie wiersza trafienia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { openAccess, withWarning } from "./access.ts";
import type { CatalogAccess } from "./access.ts";
import { readMarks } from "./cards.ts";
import type { Hit } from "./catalog.ts";
import { hitLine, unknownCategory } from "./listing.ts";
import type { ListingOptions } from "./listing.ts";

const KIND_POOL = 60;

interface SearchInput extends Record<string, unknown> {
  query?: string;
  queries?: string[];
  category?: string;
  kind?: "all" | "programs" | "skills";
  limit?: number;
}

/**
 * Zbiera zapytania wskazane w wywołaniu, ucina odstępy, odrzuca zapytania puste i usuwa
 * powtórzenia.
 *
 * @param input Parametry wywołania zawierające pojedyncze zapytanie oraz listę zapytań.
 * @returns Lista unikatowych zapytań w kolejności wystąpienia.
 * @throws Błąd narzędzia, gdy nie podano żadnego zapytania.
 */
function requestedQueries(input: SearchInput): string[] {
  const queries = [...(input.query === undefined ? [] : [input.query]), ...(input.queries ?? [])].map((query) => query.trim()).filter((query) => query !== "");
  if (queries.length === 0) throw new ToolError("invalid_argument", "Brak zapytania.", "Podaj query albo queries.");
  return [...new Set(queries)];
}

/**
 * Wyszukuje trafienia jednego zapytania w katalogu z uwzględnieniem zawężenia do kategorii oraz
 * żądanego rodzaju wyników i ich liczby. Dla rodzaju innego niż wszystkie trafienia są filtrowane
 * według rodzaju, a następnie ograniczane do żądanej liczby.
 *
 * @param access Dostęp do katalogu dla bieżącego wywołania.
 * @param query Pojedyncze zapytanie wyszukiwania.
 * @param input Parametry wywołania określające kategorię, rodzaj oraz limit wyników.
 * @returns Lista trafień dopasowanych do zapytania w kolejności oceny.
 */
function findHits(access: CatalogAccess, query: string, input: SearchInput): Hit[] {
  const limit = input.limit ?? 15;
  const kind = input.kind ?? "all";
  const category = input.category === undefined || input.category === "" ? null : input.category;
  const hits = access.catalog.search(query, category, kind === "all" ? limit : KIND_POOL);
  return kind === "all" ? hits : hits.filter((hit) => (hit.kind === "skill") === (kind === "skills")).slice(0, limit);
}

/**
 * Realizuje narzędzie wyszukiwania programów. Wykonuje wszystkie zapytania wywołania i składa
 * wynik, w którym każda pozycja zajmuje jeden wiersz, a przy wielu zapytaniach każda grupa jest
 * poprzedzona wierszem nagłówka zapytania.
 *
 * @param input Parametry wywołania określające zapytania, kategorię, rodzaj oraz limit.
 * @param context Kontekst narzędzia udostępniający środowisko oraz obszar sesji.
 * @returns Wynik narzędzia z tekstem trafień oraz danymi strukturalnymi obejmującymi zapytania
 *   i nazwy znalezionych pozycji.
 * @throws Błąd narzędzia, gdy nie podano zapytania albo wskazano nieistniejącą kategorię.
 */
async function searchPrograms(input: SearchInput, context: ToolContext): Promise<ToolResult> {
  const queries = requestedQueries(input);
  const access = await openAccess(context);
  if (input.category !== undefined && input.category !== "" && access.catalog.categoryName(input.category) === null) throw unknownCategory(access.catalog, input.category);
  const options: ListingOptions = { catalog: access.catalog, marks: readMarks(context), lineChars: access.settings.lineChars };
  const blocks: string[] = [];
  const names: string[] = [];
  for (const query of queries) {
    const hits = findHits(access, query, input);
    names.push(...hits.map((hit) => hit.name));
    const body = hits.length === 0 ? "Brak wyników: „" + query + "”. Spróbuj synonimu albo wykazu ProgramsCatalog." : hits.map((hit) => hitLine(options, hit)).join("\n");
    blocks.push(queries.length === 1 ? body : "# " + query + "\n" + body);
  }
  return { text: withWarning(access, blocks.join("\n")), data: { queries, names: [...new Set(names)] } };
}

/**
 * Definicja narzędzia wyszukiwania programów i skilli katalogu. Narzędzie jest tylko do odczytu
 * i obejmuje wyłącznie pozycje z przydziału profilu.
 */
const searchTool = defineTool<SearchInput>({
  name: "SearchPrograms",
  title: "Wyszukiwanie programów katalogu",
  description:
    "Wyszukuje programy i skille katalogu według zadania, tematu albo nazwy; obejmuje wyłącznie programy z przydziału profilu. " +
    "Wynik: wiersz `nazwa [kategoria] — przeznaczenie` od najlepiej dopasowanej pozycji; znacznik `[karta]` oznacza program, którego kartę trzeba odczytać przed użyciem (ProgramsDescribe), " +
    "a dopisek „nie do tego; zamiast: …” program nieprzeznaczony do opisanego zadania. `queries` łączy kilka zapytań w jednym wywołaniu. " +
    "Gdy nazwa programu jest znana, właściwe jest ProgramsDescribe; przegląd kategorii daje ProgramsCatalog.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", minLength: 2, maxLength: 200, description: "Słowa kluczowe zadania, tematu albo nazwy po polsku lub angielsku. Domyślnie brak (wymagany, gdy brak queries)." },
      queries: { type: "array", minItems: 1, maxItems: 8, items: { type: "string", minLength: 2, maxLength: 200 }, description: "Kilka zapytań wykonywanych jednym wywołaniem; wynik każdego w osobnej grupie. Domyślnie brak." },
      category: { type: "string", maxLength: 60, description: "Kategoria katalogu, do której zawęża się wynik. Domyślnie wszystkie kategorie przydziału profilu." },
      kind: { type: "string", enum: ["all", "programs", "skills"], description: "Rodzaj wyników: all (programy i skille), programs albo skills. Domyślnie all." },
      limit: { type: "integer", minimum: 1, maximum: 60, description: "Najwyższa liczba pozycji wyniku jednego zapytania. Domyślnie 15." },
    },
    additionalProperties: false,
  },
  run: searchPrograms,
});

export { searchTool };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
