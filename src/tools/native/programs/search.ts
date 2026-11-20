// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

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

function requestedQueries(input: SearchInput): string[] {
  const queries = [...(input.query === undefined ? [] : [input.query]), ...(input.queries ?? [])].map((query) => query.trim()).filter((query) => query !== "");
  if (queries.length === 0) throw new ToolError("invalid_argument", "Brak zapytania.", "Podaj query albo queries.");
  return [...new Set(queries)];
}

function findHits(access: CatalogAccess, query: string, input: SearchInput): Hit[] {
  const limit = input.limit ?? 15;
  const kind = input.kind ?? "all";
  const category = input.category === undefined || input.category === "" ? null : input.category;
  const hits = access.catalog.search(query, category, kind === "all" ? limit : KIND_POOL);
  return kind === "all" ? hits : hits.filter((hit) => (hit.kind === "skill") === (kind === "skills")).slice(0, limit);
}

/** Wynik: jeden wiersz na pozycję; przy kilku zapytaniach każda grupa zaczyna się wierszem `# zapytanie`. */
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
