// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: git/common (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi fragmenty schematu wejścia wspólne dla narzędzi
//   programu oraz funkcje pomocnicze odczytu pól wejścia, składania wyniku tekstowego
//   albo strukturalnego, budowy bloku alarmu wstrzymującego operację i formatowania
//   liczników zmian.
// Zależności: stała `ALARM_MARK` warstwy bezpieczeństwa oraz typy `JsonSchemaProperty`
//   i `ToolResult` z sektora rdzenia narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ALARM_MARK } from "../safety/index.ts";
import type { JsonSchemaProperty, ToolResult } from "../core/index.ts";

/** Surowe wejście narzędzia: mapa nazw pól na wartości o nieustalonym typie. */
type Input = Record<string, unknown>;

/** Fragment schematu: katalog repozytorium wspólny dla narzędzi programu. */
const REPO: Record<string, JsonSchemaProperty> = {
  repo: { type: "string", minLength: 1, description: "Katalog w repozytorium git (także podkatalog). Domyślnie katalog roboczy." },
};

/** Fragment schematu: wspólne pola sterujące postacią i szczegółowością wyniku narzędzia. */
const COMMON: Record<string, JsonSchemaProperty> = {
  verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal." },
  format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json (dane strukturalne). Domyślnie text." },
  fields: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 30, description: "Nazwy pól danych do zwrócenia; podanie pól daje wynik json zawężony do nich. Domyślnie brak (wynik według format)." },
};

/** Fragment schematu: pole zawężające wynik do wskazanych ścieżek repozytorium. */
const PATHS: Record<string, JsonSchemaProperty> = {
  paths: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 200, description: "Ścieżki zawężające wynik (względem repozytorium albo bezwzględne). Domyślnie całe repozytorium." },
};

/** Fragment schematu: potwierdzenie elementów alarmu jako zamierzonych. */
const INTENDED: Record<string, JsonSchemaProperty> = {
  intended: { type: "array", items: { type: "string" }, maxItems: 500, description: "Elementy z alarmu potwierdzone jako zamierzone. Domyślnie brak." },
};

/** Fragment schematu: identyfikator planu wykonujący zaplanowaną operację dwuetapową. */
const PLAN: Record<string, JsonSchemaProperty> = {
  plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu; wykonuje zaplanowaną operację. Domyślnie brak (podgląd)." },
};

/** Odczytuje pole tekstowe wejścia i przycina białe znaki brzegowe; brak pola daje pusty napis. */
function text(input: Input, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value.trim() : "";
}

/** Odczytuje pole logiczne wejścia; brak pola albo wartość innego typu daje wartość domyślną. */
function flag(input: Input, name: string, fallback = false): boolean {
  const value = input[name];
  return typeof value === "boolean" ? value : fallback;
}

/** Odczytuje pole całkowite wejścia; wartość niebędąca liczbą całkowitą daje wartość domyślną. */
function integer(input: Input, name: string, fallback: number): number {
  const value = input[name];
  return typeof value === "number" && Number.isInteger(value) ? value : fallback;
}

/** Odczytuje pole tablicowe wejścia jako wykaz niepustych napisów; brak pola daje wykaz pusty. */
function list(input: Input, name: string): string[] {
  const value = input[name];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

/** Czy wywołanie żąda rozszerzonej postaci wyniku. */
function isVerbose(input: Input): boolean {
  return input["verbosity"] === "verbose";
}

/** Czy wywołanie żąda skróconej postaci wyniku. */
function isQuiet(input: Input): boolean {
  return input["verbosity"] === "quiet";
}

function pick(data: Record<string, unknown>, fields: string[]): Record<string, unknown> {
  if (fields.length === 0) return data;
  return Object.fromEntries(Object.entries(data).filter(([key]) => fields.includes(key)));
}

/** Składa wynik narzędzia: tekst zwięzły albo JSON danych strukturalnych; parametr `fields` zawęża dane i sam wybiera postać JSON. */
function finish(input: Input, body: string, data: Record<string, unknown>, isError = false): ToolResult {
  const fields = list(input, "fields");
  const shown = input["format"] === "json" || fields.length > 0 ? JSON.stringify(pick(data, fields)) : body;
  return isError ? { text: shown, data, isError: true } : { text: shown, data };
}

/** Blok alarmu wstrzymującego operację; zaczyna się znacznikiem wspólnym warstwy bezpieczeństwa. */
function alarm(title: string, lines: string[], instruction: string): string {
  return [ALARM_MARK + ": " + title + " !!!", ...lines, instruction, "!!!"].join("\n");
}

/** Skraca wykaz do limitu i dopisuje liczbę pominiętych pozycji. */
function capped(items: string[], limit: number): string[] {
  return items.length <= limit ? items : [...items.slice(0, limit), "… +" + String(items.length - limit)];
}

/** Zestawienie liczby dodanych i usuniętych wierszy w postaci „+A -U”. */
function signed(added: number, removed: number): string {
  return "+" + String(added) + " -" + String(removed);
}

export { REPO, COMMON, PATHS, INTENDED, PLAN, text, flag, integer, list, isVerbose, isQuiet, finish, alarm, capped, signed };
export type { Input };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
