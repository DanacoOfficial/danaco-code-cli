// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/lsp-tool (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł buduje narzędzie nawigacji po kodzie udostępniane agentowi. Narzędzie łączy
//   operacje definicji, odwołań, podglądu, symboli pliku i projektu, diagnostyki, podglądu zmiany nazwy,
//   implementacji, definicji typu, hierarchii wywołań, akcji kodu oraz stanu puli serwerów w jeden zestaw
//   poleceń wybieranych parametrem, definiuje ich schematy wejścia i składa wynik według szczegółowości,
//   postaci oraz wybranych pól.
// Zależności: typ błędu narzędzia, konstruktor narzędzia poleceń i typy narzędzia z sektora rdzenia oraz
//   operacje i typy z modułów calls, diagnose, languages, navigate, rename i workbench programu analizy języka.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { callHierarchy, codeActions } from "./calls.ts";
import type { Direction } from "./calls.ts";
import { SEVERITIES, changedFiles, diagnostics } from "./diagnose.ts";
import type { Severity } from "./diagnose.ts";
import { LANGUAGES, LANGUAGE_NAMES, languageFor } from "./languages.ts";
import { definition, documentSymbols, hover, implementations, references, typeDefinition, workspaceSymbols } from "./navigate.ts";
import { planRename, renameReport } from "./rename.ts";
import { LspRuntime, Workbench, displayPath, resolveTarget, rootFor } from "./workbench.ts";
import type { Report, Target, TargetInput } from "./workbench.ts";

type Input = Record<string, unknown>;

const FILE: JsonSchemaProperty = { type: "string", minLength: 1, description: "Plik kodu; ścieżka względna liczona od katalogu roboczego. Domyślnie brak." };
const LINE: JsonSchemaProperty = { type: "integer", minimum: 1, description: "Wiersz od 1. Domyślnie 1." };
const COLUMN: JsonSchemaProperty = { type: "integer", minimum: 1, description: "Kolumna od 1. Domyślnie pierwszy identyfikator wiersza." };
const SYMBOL: JsonSchemaProperty = { type: "string", minLength: 1, description: "Nazwa symbolu albo Kontener.nazwa zamiast line i column; pozycję definicji wyznacza narzędzie (w pliku file albo w indeksie korzenia). Domyślnie brak." };
/** Wybór projektu i serwera języka; polecenie `servers` go nie przyjmuje, bo opisuje całą pulę serwerów. */
const PROJECT: Record<string, JsonSchemaProperty> = {
  language: { type: "string", enum: [...LANGUAGE_NAMES], description: "Język wymuszony zamiast wykrytego po rozszerzeniu. Domyślnie wykrywany." },
  root: { type: "string", minLength: 1, description: "Korzeń projektu. Domyślnie najbliższy katalog ze znacznikiem projektu." },
  timeout_s: { type: "number", minimum: 0.05, description: "Limit pracy serwera języka w sekundach; po limicie wynik pochodzi z analizy lokalnej, a serwer rozgrzewa się dalej; wartość ponad limit Operatora (zmienna DANACO_TOOLS_LSP_TIMEOUT_MAX_S, domyślnie 120) jest obniżana do limitu. Domyślnie 20." },
};
const LIMIT: JsonSchemaProperty = { type: "integer", minimum: 1, maximum: 5000, description: "Najwyżej tyle pozycji w wyniku. Domyślnie 100." };
/** Wskazanie symbolu z wyborem projektu; `hover` zwraca jedną pozycję, więc nie przyjmuje `limit`. */
const SINGLE = { file: FILE, line: LINE, column: COLUMN, symbol: SYMBOL, ...PROJECT };
const POSITION = { ...SINGLE, limit: LIMIT };

const SHARED: Record<string, JsonSchemaProperty> = {
  verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość: quiet (podsumowanie i liczniki), normal, verbose (pełna treść). Domyślnie normal." },
  format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json. Domyślnie text." },
  fields: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 20, description: "Nazwy pól pozycji wyniku do zwrócenia (np. path, line); reszta pomijana. Domyślnie wszystkie." },
};

/**
 * Odczytuje z danych wejściowych wartość tekstową pola.
 *
 * @param input Dane wejściowe wywołania narzędzia.
 * @param name Nazwa pola do odczytu.
 * @returns Wartość tekstowa pola albo `undefined`, gdy pole nie jest tekstem.
 */
function optionalString(input: Input, name: string): string | undefined {
  const value = input[name];
  return typeof value === "string" ? value : undefined;
}

/**
 * Odczytuje z danych wejściowych wartość liczbową pola.
 *
 * @param input Dane wejściowe wywołania narzędzia.
 * @param name Nazwa pola do odczytu.
 * @returns Wartość liczbowa pola albo `undefined`, gdy pole nie jest liczbą.
 */
function optionalNumber(input: Input, name: string): number | undefined {
  const value = input[name];
  return typeof value === "number" ? value : undefined;
}

function targetInput(input: Input): TargetInput {
  return { file: optionalString(input, "file"), line: optionalNumber(input, "line"), column: optionalNumber(input, "column"), symbol: optionalString(input, "symbol"), language: optionalString(input, "language"), root: optionalString(input, "root") };
}

function pick(item: unknown, fields: readonly string[]): unknown {
  if (typeof item !== "object" || item === null) return item;
  const source = item as Record<string, unknown>;
  return Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]));
}

function fieldText(field: string, value: unknown, root: string): string {
  if (value === undefined || value === null) return "";
  return field === "path" ? displayPath(String(value), root) : typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Składa wynik: podsumowanie w pierwszym wierszu, treść według `verbosity`, `format` i `fields`; dane strukturalne w `data`. */
function finish(report: Report, input: Input): ToolResult {
  const fields = Array.isArray(input["fields"]) ? (input["fields"] as string[]) : null;
  const rawItems = report.data["items"];
  const items = Array.isArray(rawItems) ? (rawItems as unknown[]) : [];
  const data = fields === null ? report.data : { ...report.data, items: items.map((item) => pick(item, fields)) };
  if (input["format"] === "json") return { text: JSON.stringify(data), data };
  if (fields !== null) {
    const root = typeof report.data["root"] === "string" ? report.data["root"] : "";
    const lines = items.map((item) => fields.map((field) => fieldText(field, (item as Record<string, unknown>)[field], root)).filter((value) => value !== "").join(" "));
    return { text: [report.summary, ...lines].join("\n"), data };
  }
  return { text: [report.summary, ...(input["verbosity"] === "quiet" ? report.brief : report.body)].join("\n"), data };
}

type TargetOperation = (bench: Workbench, target: Target, limit: number, input: Input) => Promise<Report>;

function serversReport(bench: Workbench): Report {
  const active = bench.runtime.pool(bench.context.session.dir, bench.context.clock).list();
  const available = LANGUAGE_NAMES.filter((name) => (LANGUAGES[name]?.servers.length ?? 0) > 0 || bench.settings.commands[name] !== undefined).map((name) => {
    const command = bench.serverCommand(name);
    return { language: name, server: command === null ? "" : (command[0] ?? "").split("/").pop() ?? "" };
  });
  return {
    summary: "serwery języka: aktywne " + String(active.length) + " (limit " + String(bench.settings.maxServers) + ", wygaszenie po " + String(bench.settings.idleMs / 1000) + " s bezczynności)",
    body: [...active.map((item) => item.server + " " + item.root + " pid " + String(item.pid) + (item.ready ? " gotowy" : " rozgrzewa się") + ", wywołań " + String(item.requests) + ", bezczynny " + String(Math.round(item.idleMs / 1000)) + " s"), "dostępne: " + available.map((item) => item.language + " " + (item.server === "" ? "—" : item.server)).join("; ")],
    brief: [],
    data: { count: active.length, items: active, available },
  };
}

async function diagnosticsOperation(bench: Workbench, input: Input, limit: number): Promise<Report> {
  const listed = [optionalString(input, "file"), ...(Array.isArray(input["files"]) ? (input["files"] as string[]) : [])].filter((item): item is string => item !== undefined).map((item) => bench.resolvePath(item));
  const changed = input["changed"] === true ? changedFiles(bench.context) : [];
  const paths = [...new Set([...listed, ...changed])];
  if (paths.length === 0 && input["changed"] === true) return { summary: "diagnostyka: brak plików zmienionych w sesji", body: [], brief: [], data: { count: 0, items: [] } };
  if (paths.length === 0) throw new ToolError("invalid_argument", "Operacja diagnostics wymaga file, files albo changed=true.");
  const root = rootFor(bench, targetInput(input), paths[0] ?? null);
  return diagnostics(bench, paths, (optionalString(input, "severity") ?? "hint") as Severity, root, limit);
}

/** Buduje narzędzie `Lsp`; operacje są poleceniami wybieranymi parametrem `operation` (zgodność z MCP). */
function createLspTool(runtime: LspRuntime): ToolDefinition {
  const start = (input: Input, context: ToolContext): { bench: Workbench; limit: number } => ({ bench: new Workbench(runtime, context, optionalNumber(input, "timeout_s")), limit: optionalNumber(input, "limit") ?? 100 });
  const onTarget = (operation: TargetOperation) => async (input: Input, context: ToolContext): Promise<ToolResult> => {
    const { bench, limit } = start(input, context);
    return finish(await operation(bench, await resolveTarget(bench, targetInput(input)), limit, input), input);
  };
  const requireFile = (bench: Workbench, input: Input): { path: string; language: string; root: string } => {
    const path = bench.resolvePath(optionalString(input, "file") ?? "");
    const language = optionalString(input, "language") ?? languageFor(path);
    if (language === null) throw new ToolError("unsupported_language", "Nieobsługiwane rozszerzenie pliku " + path + ".", "Podaj language.");
    return { path, language, root: rootFor(bench, targetInput(input), path) };
  };
  return defineCommandTool({
    name: "Lsp",
    title: "Lsp",
    description:
      "Nawigacja po kodzie przez serwer języka (pyright, typescript-language-server, gopls, rust-analyzer, clangd) z pulą serwerów utrzymywaną między wywołaniami; bez serwera albo po limicie czasu wynik pochodzi z analizy lokalnej (źródło podaje pierwszy wiersz). Pozycję wskazuje file z line i column albo sama nazwa w symbol. Do wyszukania definicji po nazwie w repozytorium służy SearchCode, do szukania tekstu SearchContent.",
    sideEffects: "read",
    annotations: { readOnlyHint: true, idempotentHint: true },
    parameter: "operation",
    shared: SHARED,
    commands: {
      definition: { description: "definicja symbolu pod pozycją", properties: POSITION, run: onTarget((bench, target, limit) => definition(bench, target, limit)) },
      references: {
        description: "odwołania pogrupowane według pliku z podziałem na definicję, import, użycie i test",
        properties: { ...POSITION, include_declaration: { type: "boolean", description: "Odwołania razem z deklaracją. Domyślnie true." } },
        run: onTarget((bench, target, limit, input) => references(bench, target, input["include_declaration"] !== false, limit)),
      },
      hover: { description: "sygnatura i pierwsze zdanie dokumentacji", properties: SINGLE, run: onTarget((bench, target, _limit, input) => hover(bench, target, input["verbosity"] === "verbose")) },
      document_symbols: {
        description: "symbole pliku",
        properties: { file: FILE, ...PROJECT, limit: LIMIT },
        required: ["file"],
        run: async (input, context) => {
          const { bench, limit } = start(input, context);
          const file = requireFile(bench, input);
          return finish(await documentSymbols(bench, file.path, file.language, file.root, limit), input);
        },
      },
      workspace_symbols: {
        description: "symbole projektu po fragmencie nazwy",
        properties: { ...PROJECT, limit: LIMIT, file: FILE, query: { type: "string", minLength: 1, description: "Fragment nazwy symbolu. Domyślnie brak (wymagany)." } },
        required: ["query"],
        run: async (input, context) => {
          const { bench, limit } = start(input, context);
          const file = optionalString(input, "file");
          const path = file === undefined ? null : bench.resolvePath(file);
          const language = optionalString(input, "language") ?? (path === null ? null : languageFor(path));
          return finish(await workspaceSymbols(bench, String(input["query"]), language, rootFor(bench, targetInput(input), path), limit), input);
        },
      },
      diagnostics: {
        description: "diagnostyka jednego albo wielu plików, posortowana według wagi",
        properties: {
          ...PROJECT,
          limit: LIMIT,
          file: FILE,
          files: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 200, description: "Dodatkowe pliki do sprawdzenia jednym wywołaniem. Domyślnie brak." },
          changed: { type: "boolean", description: "Dołącza pliki zmienione w sesji według dziennika operacji. Domyślnie false." },
          severity: { type: "string", enum: [...SEVERITIES], description: "Najniższa waga w wyniku: error, warning, info albo hint. Domyślnie hint (wszystkie)." },
        },
        run: async (input, context) => {
          const { bench, limit } = start(input, context);
          return finish(await diagnosticsOperation(bench, input, limit), input);
        },
      },
      rename: {
        description: "podgląd zmiany nazwy symbolu z kontrolą kompletności; niczego nie zapisuje (zapis wykonuje CodeRename)",
        properties: { ...POSITION, new_name: { type: "string", minLength: 1, maxLength: 200, description: "Nowa nazwa symbolu. Domyślnie brak (wymagany)." } },
        required: ["new_name"],
        run: onTarget(async (bench, target, limit, input) => renameReport(await planRename(bench, target, String(input["new_name"])), bench, limit)),
      },
      implementations: { description: "implementacje interfejsu albo typy pochodne", properties: POSITION, run: onTarget((bench, target, limit) => implementations(bench, target, limit)) },
      type_definition: { description: "definicja typu symbolu (wymaga serwera języka)", properties: POSITION, run: onTarget((bench, target, limit) => typeDefinition(bench, target, limit)) },
      call_hierarchy: {
        description: "wołający i wołani funkcji",
        properties: { ...POSITION, direction: { type: "string", enum: ["incoming", "outgoing", "both"], description: "Kierunek: incoming (wołający), outgoing (wołani) albo both. Domyślnie both." } },
        run: onTarget((bench, target, limit, input) => callHierarchy(bench, target, (optionalString(input, "direction") ?? "both") as Direction, limit)),
      },
      code_actions: {
        description: "akcje kodu serwera języka dla zakresu wierszy (wykaz bez wykonania)",
        properties: { ...POSITION, end_line: { type: "integer", minimum: 1, description: "Ostatni wiersz zakresu. Domyślnie wiersz z line." } },
        run: onTarget((bench, target, limit, input) => codeActions(bench, target, optionalNumber(input, "end_line") ?? target.line, limit)),
      },
      servers: { description: "stan puli serwerów języka i serwery dostępne na hoście", control: true, sideEffects: "read", run: async (input, context) => finish(serversReport(start(input, context).bench), input) },
    },
  });
}

export { createLspTool, finish, optionalString, optionalNumber };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
