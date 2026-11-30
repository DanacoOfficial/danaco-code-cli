// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/common (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi wspólne definicje i funkcje pomocnicze narzędzi
//   odczytu oraz wyszukiwania programu files: zestaw parametrów zgodnych z protokołem,
//   odczyt i walidację wartości wejściowych, formatowanie rozmiarów i znaczników czasu,
//   wyznaczanie skrótu wyniku, stronicowanie oraz składanie wyniku końcowego narzędzia.
// Zależności: moduł `node:fs`, moduł `node:path`, typy i klasa błędu z sektora rdzenia
//   narzędzi oraz funkcja skrótu z programu bezpieczeństwa.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { statSync } from "node:fs";
import { sep } from "node:path";
import { ToolError } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { sha256 } from "../safety/index.ts";

type Input = Record<string, unknown>;

const TIME_UNITS: Readonly<Record<string, number>> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
const SIZE_UNITS: readonly string[] = ["B", "K", "M", "G", "T"];

/** Parametry wspólne narzędzi odczytu i wyszukiwania, zgodne z MCP. */
const SHARED_PROPERTIES: Readonly<Record<string, JsonSchemaProperty>> = {
  verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal." },
  format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json. Domyślnie text." },
  fields: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 30, description: "Nazwy pól wyniku w postaci json; reszta jest pomijana. Domyślnie wszystkie." },
  unchanged_since: { type: "string", minLength: 6, maxLength: 64, description: "Etag poprzedniego wyniku; zgodny daje potwierdzenie bez treści. Domyślnie brak." },
};

const CURSOR_PROPERTY: JsonSchemaProperty = { type: "string", pattern: "^[0-9]+$", description: "Wartość cursor z pierwszego wiersza poprzedniego wyniku; zwraca kolejną stronę. Domyślnie brak." };

/**
 * Tworzy błąd narzędzia klasy `invalid_argument` z opisem oraz opcjonalną podpowiedzią.
 *
 * @param message Opis przyczyny odrzucenia argumentu.
 * @param hint Opcjonalna podpowiedź wskazująca poprawne użycie.
 * @returns Obiekt błędu narzędzia gotowy do zgłoszenia.
 */
function invalid(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

/** Limit znaków wyniku w kontekście: parametr `max_chars` w granicach ustawień Operatora. */
function charLimit(input: Input, context: ToolContext): number {
  const value = input["max_chars"];
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.min(Math.trunc(value), context.settings.resultLimitMax);
  return context.settings.resultLimit;
}

/**
 * Odczytuje wartość całkowitą z pola wejściowego, obcinając część ułamkową.
 *
 * @param input Mapa wartości wejściowych wywołania narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @param fallback Wartość domyślna stosowana, gdy pole nie jest skończoną liczbą.
 * @returns Wartość całkowita pola albo wartość domyślna.
 */
function integerOf(input: Input, name: string, fallback: number): number {
  const value = input[name];
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
}

/**
 * Odczytuje wartość logiczną z pola wejściowego.
 *
 * @param input Mapa wartości wejściowych wywołania narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @param fallback Wartość domyślna stosowana, gdy pole nie jest wartością logiczną.
 * @returns Wartość logiczna pola albo wartość domyślna.
 */
function flagOf(input: Input, name: string, fallback: boolean): boolean {
  const value = input[name];
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Odczytuje niepustą wartość tekstową z pola wejściowego.
 *
 * @param input Mapa wartości wejściowych wywołania narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @returns Tekst pola albo wartość `undefined`, gdy pole jest puste lub nie jest tekstem.
 */
function textOf(input: Input, name: string): string | undefined {
  const value = input[name];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Odczytuje listę niepustych wartości tekstowych z pola wejściowego będącego tablicą.
 *
 * @param input Mapa wartości wejściowych wywołania narzędzia.
 * @param name Nazwa odczytywanego pola.
 * @returns Lista niepustych napisów; lista pusta, gdy pole nie jest tablicą.
 */
function listOf(input: Input, name: string): string[] {
  const value = input[name];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "") : [];
}

/** Najdłuższy wspólny katalog ścieżek bezwzględnych zakończony separatorem; pusty napis, gdy wspólny jest tylko korzeń. */
function commonDirectory(paths: readonly string[]): string {
  const first = paths[0];
  if (first === undefined) return "";
  let shared = first.split(sep).slice(0, -1);
  for (const path of paths) {
    const parts = path.split(sep).slice(0, -1);
    let index = 0;
    while (index < shared.length && index < parts.length && shared[index] === parts[index]) index += 1;
    shared = shared.slice(0, index);
  }
  return shared.length <= 1 ? "" : shared.join(sep) + sep;
}

/**
 * Formatuje liczbę bajtów jako zwięzły napis z jednostką binarną (B, K, M, G, T).
 *
 * @param bytes Liczba bajtów do sformatowania.
 * @returns Napis z wartością i jednostką dobraną do rzędu wielkości.
 */
function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return (unit === 0 || value >= 100 ? String(Math.round(value)) : value.toFixed(1)) + (SIZE_UNITS[unit] ?? "B");
}

/** Czas w postaci ISO 8601 z dokładnością do sekundy (UTC). */
function formatTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19) + "Z";
}

/** Zamienia datę ISO, czas względny (`2h`, `7d`) albo ścieżkę pliku wzorcowego na znacznik czasu w milisekundach. */
function parseTimeSpec(value: string, name: string, context: ToolContext): number {
  const relative = /^(\d+)\s*([smhdw])$/.exec(value.trim());
  if (relative !== null) return context.clock.now() - Number(relative[1]) * (TIME_UNITS[relative[2] ?? "s"] ?? 1000);
  if (/^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    const parsed = Date.parse(value.trim());
    if (!Number.isNaN(parsed)) return parsed;
  }
  try {
    return statSync(context.guard.check("stat", value, context.cwd)).mtimeMs;
  } catch (failure) {
    if (failure instanceof ToolError) throw failure;
    throw invalid("Pole " + name + " nie jest datą ISO, czasem względnym ani istniejącym plikiem: " + value + ".", "Przykłady: 2026-01-31, 2h, 7d.");
  }
}

/**
 * Wyznacza skrót wyniku stosowany jako etag na podstawie początkowych znaków skrótu sha256 tekstu.
 *
 * @param text Tekst wyniku, dla którego wyznaczany jest etag.
 * @returns Dwunastoznakowy skrót wyniku.
 */
function etagOf(text: string): string {
  return sha256(text).slice(0, 12);
}

/**
 * Ogranicza mapę danych do wskazanych pól, zachowując tylko klucze obecne w danych.
 *
 * @param data Pełna mapa danych wyniku.
 * @param fields Lista nazw pól do zachowania; lista pusta zwraca całą mapę.
 * @returns Mapa ograniczona do wskazanych pól albo pełna mapa, gdy lista pól jest pusta.
 */
function pickFields(data: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  if (fields.length === 0) return data;
  const picked: Record<string, unknown> = {};
  for (const field of fields) if (field in data) picked[field] = data[field];
  return picked;
}

/**
 * Rozstrzyga, czy wynik ma zostać zwrócony w postaci json na podstawie pola `format` lub `fields`.
 *
 * @param input Mapa wartości wejściowych wywołania narzędzia.
 * @returns Prawda, gdy żądana jest postać json albo wskazano niepustą listę pól.
 */
function wantsJson(input: Input): boolean {
  return input["format"] === "json" || listOf(input, "fields").length > 0;
}

/**
 * Składa wynik listy: zgodny `unchanged_since` daje potwierdzenie bez treści, postać json zwraca dane strukturalne,
 * a etag jest dopisywany w pierwszym wierszu tylko przy verbosity=verbose albo po podaniu `unchanged_since`.
 */
function finishResult(input: Input, text: string, data: Record<string, unknown>): ToolResult {
  const etag = etagOf(text);
  const expected = textOf(input, "unchanged_since");
  if (expected !== undefined && etag.startsWith(expected.slice(0, 12))) return { text: "= bez zmian etag=" + etag, data: { unchanged: true, etag } };
  const full = { ...data, etag };
  if (wantsJson(input)) return { text: JSON.stringify(pickFields(full, listOf(input, "fields"))), data: full };
  const shown = expected !== undefined || input["verbosity"] === "verbose";
  return { text: shown ? "@ etag=" + etag + "\n" + text : text, data: full };
}

/** Rozdziela wiersze na stronę i informację o dalszym ciągu (offset kolejnej strony albo `null`). */
function pageOf<T>(items: readonly T[], offset: number, limit: number): { page: T[]; next: number | null } {
  const end = limit <= 0 ? items.length : Math.min(items.length, offset + limit);
  return { page: items.slice(offset, end), next: end < items.length ? end : null };
}

/** Offset strony: `cursor` ma pierwszeństwo przed `offset`. */
function pageOffset(input: Input): number {
  const cursor = textOf(input, "cursor");
  return cursor !== undefined ? Number.parseInt(cursor, 10) : Math.max(0, integerOf(input, "offset", 0));
}

/**
 * Dobiera polską formę liczebnika do liczby elementów zgodnie z regułami odmiany.
 *
 * @param count Liczba elementów.
 * @param one Forma dla liczby jeden.
 * @param few Forma dla liczebników kończących się cyframi od dwóch do czterech poza zakresem nastek.
 * @param many Forma dla pozostałych liczebników.
 * @returns Napis złożony z liczby i dobranej formy liczebnika.
 */
function plural(count: number, one: string, few: string, many: string): string {
  const last = count % 10;
  const teens = count % 100;
  if (count === 1) return "1 " + one;
  return String(count) + " " + (last >= 2 && last <= 4 && (teens < 12 || teens > 14) ? few : many);
}

/**
 * Rozstrzyga, czy narzędzie pracuje na celu zdalnym: transport sesji nie jest hostem lokalnym.
 *
 * @param context Kontekst wywołania narzędzia.
 * @returns Wartość prawdziwą, gdy operacje plikowe i procesy kierują się na cel zdalny.
 */
function isRemote(context: ToolContext): boolean {
  return context.transport.kind !== "local";
}

export { SHARED_PROPERTIES, CURSOR_PROPERTY, isRemote, invalid, charLimit, integerOf, flagOf, textOf, listOf, commonDirectory, formatSize, formatTime, parseTimeSpec, etagOf, pickFields, wantsJson, finishResult, pageOf, pageOffset, plural };
export type { Input };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
