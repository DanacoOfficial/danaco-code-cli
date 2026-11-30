// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/search-tool (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł buduje narzędzie wyszukiwania definicji symboli po nazwie udostępniane
//   agentowi. Narzędzie pobiera kandydatów z indeksu symboli sesji albo z serwera języka, filtruje je
//   według rodzaju, wzorca plików, języka, widoczności i plików testowych, ocenia dopasowanie nazwy,
//   opcjonalnie dolicza liczbę odwołań i składa z wyników raport prezentacyjny.
// Zależności: funkcje ścieżek środowiska wykonawczego, typ błędu narzędzia i konstruktor narzędzia z
//   sektora rdzenia oraz operacje i typy z modułów languages, lsp-tool, navigate, symbols i workbench
//   programu analizy języka.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { basename, dirname, relative, sep } from "node:path";
import { ToolError, defineTool } from "../core/index.ts";
import type { ToolDefinition } from "../core/index.ts";
import { LANGUAGE_NAMES, isDirectory, isTestPath, languageFor } from "./languages.ts";
import { finish } from "./lsp-tool.ts";
import { workspaceSymbols } from "./navigate.ts";
import { KINDS, nameMatcher, normalizeKind } from "./symbols.ts";
import type { CodeSymbol, MatchMode } from "./symbols.ts";
import { LspRuntime, Workbench, displayPath } from "./workbench.ts";
import type { Report } from "./workbench.ts";

/** Dane wejściowe wyszukiwania symboli: zapytania, zakres przeszukania oraz parametry zawężające i prezentacji. */
interface SearchInput extends Record<string, unknown> {
  query?: string;
  queries?: string[];
  path?: string;
  kind?: string;
  match?: MatchMode;
  glob?: string;
  language?: string;
  limit?: number;
  with_signature?: boolean;
  with_references?: boolean;
  exported_only?: boolean;
  exclude_tests?: boolean;
}

/** Trafienie wyszukiwania: symbol uzupełniony o zapytanie, które go wskazało, ocenę dopasowania oraz opcjonalną liczbę odwołań. */
interface Hit extends CodeSymbol {
  query: string;
  rank: number;
  references?: number;
}

const REFERENCE_NAMES_MAX = 20;

function queriesOf(input: SearchInput): string[] {
  const queries = [...new Set([input.query, ...(input.queries ?? [])].filter((item): item is string => item !== undefined && item.trim() !== ""))];
  if (queries.length === 0) throw new ToolError("invalid_argument", "Wymagany parametr query albo queries.");
  return queries;
}

function matcherFor(query: string, mode: MatchMode): (name: string) => number {
  try {
    return nameMatcher(query, mode);
  } catch (error) {
    throw new ToolError("invalid_argument", "query: błędne wyrażenie regularne (" + (error instanceof Error ? error.message : String(error)) + ").");
  }
}

/** Buduje filtr symboli z parametrów zawężających: rodzaj, wzorzec plików, język, widoczność, testy. */
function symbolFilter(input: SearchInput, root: string): (symbol: CodeSymbol) => boolean {
  const kind = input.kind === undefined ? null : normalizeKind(input.kind);
  if (kind !== null && !KINDS.includes(kind)) throw new ToolError("invalid_argument", "kind: nieznany rodzaj " + String(input.kind) + ".", "Dozwolone: " + KINDS.join(", ") + ".");
  const glob = input.glob === undefined ? null : new Bun.Glob(input.glob);
  return (symbol) => {
    if (kind !== null && symbol.kind !== kind) return false;
    if (input.language !== undefined && languageFor(symbol.path) !== input.language) return false;
    if (input.exported_only === true && !symbol.exported) return false;
    if (input.exclude_tests === true && isTestPath(symbol.path)) return false;
    return glob === null || glob.match(relative(root, symbol.path).split(sep).join("/")) || glob.match(basename(symbol.path));
  };
}

async function candidates(bench: Workbench, input: SearchInput, target: string, query: string): Promise<{ symbols: CodeSymbol[]; analysis: string; note: string }> {
  if (!isDirectory(target)) return { symbols: bench.symbols(target), analysis: "outline", note: "" };
  if (input.language !== undefined && input.match !== "regex" && bench.serverCommand(input.language) !== null) {
    const served = await workspaceSymbols(bench, query, input.language, target, 5000);
    const items = served.data["items"] as CodeSymbol[];
    if (served.data["analysis"] !== "index" && items.length > 0) return { symbols: items, analysis: String(served.data["analysis"]), note: "" };
  }
  const index = await bench.index(target);
  const note = "pliki " + String(index.stats.files) + ", odświeżone " + String(index.stats.reparsed) + (index.stats.truncated ? ", lista ucięta limitem" : "");
  return { symbols: index.symbols, analysis: "index", note };
}

async function countReferences(bench: Workbench, hits: Hit[], root: string): Promise<void> {
  const names = [...new Set(hits.map((hit) => hit.name))].slice(0, REFERENCE_NAMES_MAX);
  const index = isDirectory(root) ? (await bench.index(root)).symbols : bench.symbols(root);
  for (const name of names) {
    const report = await bench.scan(name, root, 5000);
    const definitions = index.filter((symbol) => symbol.name === name).length;
    const count = Math.max(0, report.references.filter((reference) => reference.region === "code" && reference.line > 0 && languageFor(reference.path) !== null).length - definitions);
    for (const hit of hits) if (hit.name === name) hit.references = count;
  }
}

function commonDirectory(paths: readonly string[], fallback: string): string {
  const first = paths[0];
  if (first === undefined) return fallback;
  let common = dirname(first);
  for (const path of paths) while (common !== dirname(common) && !(path + sep).startsWith(common + sep)) common = dirname(common);
  return common;
}

function hitLine(hit: Hit, base: string, withSignature: boolean): string {
  const line = hit.kind + " " + hit.name + " " + displayPath(hit.path, base) + ":" + String(hit.line) + (hit.container === "" ? "" : " [" + hit.container + "]") + (hit.references === undefined ? "" : " odwołań " + String(hit.references));
  return withSignature && hit.signature !== "" ? line + "\n  " + hit.signature : line;
}

function searchReport(hits: readonly Hit[], total: number, queries: readonly string[], analysis: string, note: string, bench: Workbench, target: string, input: SearchInput): Report {
  const base = commonDirectory(hits.map((hit) => hit.path), isDirectory(target) ? target : dirname(target));
  const notes = [note, ...bench.notes].filter((item) => item !== "").join("; ");
  const body: string[] = [];
  for (const query of queries) {
    const own = hits.filter((hit) => hit.query === query);
    if (queries.length > 1) body.push(query + ": " + String(own.length));
    for (const hit of own) body.push(hitLine(hit, base, input.with_signature === true));
  }
  return {
    summary: "symbole: " + String(hits.length) + (total > hits.length ? " z " + String(total) : "") + " (" + analysis + (notes === "" ? "" : "; " + notes) + ")" + bench.inPlace(base),
    body,
    brief: hits.map((hit) => hit.name + " " + displayPath(hit.path, base) + ":" + String(hit.line)),
    data: { analysis, root: base, count: hits.length, total, items: hits },
  };
}

function compareHits(left: Hit, right: Hit): number {
  return right.rank - left.rank || Number(isTestPath(left.path)) - Number(isTestPath(right.path)) || (left.path === right.path ? left.line - right.line : left.path < right.path ? -1 : 1);
}

/** Buduje narzędzie `SearchCode`: wyszukiwanie definicji symboli po nazwie z indeksu sesji albo serwera języka. */
function createSearchTool(runtime: LspRuntime): ToolDefinition {
  return defineTool<SearchInput>({
    name: "SearchCode",
    title: "SearchCode",
    description:
      "Wyszukuje definicje symboli (klasy, funkcje, metody, stałe, typy) po nazwie i zwraca rodzaj, plik, wiersz i kontener. Indeks symboli leży w pamięci podręcznej sesji i odświeża wyłącznie zmienione pliki; z language i dostępnym serwerem języka zapytanie trafia najpierw do serwera. Do szukania tekstu w treści plików służy SearchContent, do definicji w miejscu użycia i odwołań Lsp.",
    sideEffects: "read",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, description: "Nazwa lub fragment nazwy symbolu. Domyślnie brak (wymagany, gdy brak queries)." },
        queries: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "Kilka nazw wyszukiwanych jednym wywołaniem. Domyślnie brak." },
        path: { type: "string", minLength: 1, description: "Katalog lub plik do przeszukania. Domyślnie katalog roboczy." },
        kind: { type: "string", description: "Rodzaj symbolu: class, function, method, variable, constant, interface, type, enum, module, struct, field. Domyślnie wszystkie." },
        match: { type: "string", enum: ["substring", "prefix", "exact", "regex", "fuzzy"], description: "Dopasowanie nazwy; fuzzy rozbija camelCase i snake_case na słowa. Domyślnie substring." },
        glob: { type: "string", minLength: 1, description: "Wzorzec plików, np. *.py albo **/*.ts. Domyślnie wszystkie pliki źródłowe." },
        language: { type: "string", enum: [...LANGUAGE_NAMES], description: "Język; z dostępnym serwerem języka zapytanie trafia najpierw do niego. Domyślnie wszystkie." },
        limit: { type: "integer", minimum: 1, maximum: 5000, description: "Najwyżej tyle symboli w wyniku. Domyślnie 50." },
        with_signature: { type: "boolean", description: "Dodaje sygnaturę definicji pod każdym symbolem. Domyślnie false." },
        with_references: { type: "boolean", description: "Dodaje liczbę odwołań do symbolu w kodzie (dla najwyżej 20 nazw). Domyślnie false." },
        exported_only: { type: "boolean", description: "Wyłącznie symbole publiczne (export, pub, nazwa bez podkreślnika, wielka litera w Go). Domyślnie false." },
        exclude_tests: { type: "boolean", description: "Pomija pliki testów. Domyślnie false." },
        verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość: quiet (nazwa i miejsce), normal, verbose. Domyślnie normal." },
        format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json. Domyślnie text." },
        fields: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "Nazwy pól symbolu do zwrócenia (np. name, path, line); reszta pomijana. Domyślnie wszystkie." },
      },
      additionalProperties: false,
    },
    async run(input, context) {
      const bench = new Workbench(runtime, context);
      const queries = queriesOf(input);
      const target = bench.resolvePath(input.path ?? context.cwd);
      const accept = symbolFilter(input, isDirectory(target) ? target : dirname(target));
      const hits: Hit[] = [];
      const sources = new Set<string>();
      let note = "";
      for (const query of queries) {
        const score = matcherFor(query, input.match ?? "substring");
        const found = await candidates(bench, input, target, query);
        sources.add(found.analysis);
        note = found.note === "" ? note : found.note;
        for (const symbol of found.symbols) {
          const rank = accept(symbol) ? score(symbol.name) : 0;
          if (rank > 0) hits.push({ ...symbol, query, rank });
        }
      }
      hits.sort(compareHits);
      const shown = hits.slice(0, input.limit ?? 50);
      if (input.with_references === true) await countReferences(bench, shown, target);
      const report = searchReport(shown, hits.length, queries, [...sources].join(", "), note, bench, target, input);
      const result = finish(report, input);
      return { ...result, view: { kind: "search", queries, path: target, count: hits.length, items: shown.slice(0, 20).map((hit) => ({ name: hit.name, kind: hit.kind, path: hit.path, line: hit.line })) } };
    },
  });
}

export { createSearchTool };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
