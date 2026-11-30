// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: listing (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł składa tekstowe wykazy katalogu programów: wiersze pojedynczych
//   programów i trafień wyszukiwania, wykaz kategorii oraz wykaz podkategorii i programów
//   wybranej kategorii. Oznacza programy wymagające odczytu karty i zgłasza odwołania do
//   nieznanych kategorii.
// Zależności: typy indeksu katalogu, stan odczytu kart, funkcje przetwarzania tekstu oraz typ
//   błędu narzędzia z sektora współdzielonego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { CardMarks } from "./cards.ts";
import type { Catalog, Entry, Hit, Subcategory } from "./catalog.ts";
import { clip, firstSentence, fold } from "./text.ts";

const CARD_FLAG = "[karta]";

/**
 * Parametry składania wykazów katalogu. Pole `catalog` niesie indeks katalogu, pole `marks` stan
 * odczytu kart w sesji, a pole `lineChars` najwyższą długość wiersza opisu w znakach.
 */
interface ListingOptions {
  catalog: Catalog;
  marks: CardMarks;
  lineChars: number;
}

/**
 * Zwraca znacznik karty dla programu, który wymaga odczytu karty przed użyciem i którego karty
 * nie odczytano jeszcze w bieżącej sesji. Dla programów z kartą opcjonalną oraz programów już
 * odczytanych znacznik jest pusty.
 *
 * @param options Parametry składania wykazu, w tym indeks katalogu i stan odczytu kart.
 * @param name Nazwa programu katalogu.
 * @returns Znacznik karty albo pusty napis, gdy karta nie jest wymagana lub została odczytana.
 */
function cardFlag(options: ListingOptions, name: string): string {
  const entry = options.catalog.entries.get(name);
  return entry !== undefined && !entry.optional && options.marks[name] === undefined ? CARD_FLAG : "";
}

/**
 * Składa wiersz wyniku dla pojedynczego trafienia wyszukiwania. Wiersz zawiera nazwę, znacznik
 * rodzaju (skill albo kategoria wraz z ewentualnym znacznikiem karty), skrócony opis oraz
 * ewentualną wskazówkę zamiennika, gdy program nie służy do opisanego zadania.
 *
 * @param options Parametry składania wykazu.
 * @param hit Trafienie wyszukiwania opisujące program albo skill.
 * @returns Wiersz tekstowy opisujący trafienie.
 */
function hitLine(options: ListingOptions, hit: Hit): string {
  const tag = hit.kind === "skill" ? "[skill]" : "[" + hit.category + "]" + cardFlag(options, hit.name);
  const instead = hit.instead === "" ? "" : " (nie do tego; zamiast: " + hit.instead + ")";
  return hit.name + " " + tag + " — " + clip(hit.description, options.lineChars) + instead;
}

/**
 * Składa wiersz wykazu dla pojedynczego programu katalogu, złożony z nazwy, ewentualnego znacznika
 * karty oraz skróconego opisu.
 *
 * @param options Parametry składania wykazu.
 * @param entry Wpis katalogu opisujący program.
 * @returns Wiersz tekstowy opisujący program.
 */
function programLine(options: ListingOptions, entry: Entry): string {
  const flag = cardFlag(options, entry.name);
  return entry.name + (flag === "" ? "" : " " + flag) + " — " + clip(entry.short, options.lineChars);
}

/**
 * Tworzy błąd narzędzia zgłaszający odwołanie do nieznanej kategorii i wymieniający kategorie
 * dostępne w porządku alfabetycznym.
 *
 * @param catalog Indeks katalogu, z którego pochodzi wykaz kategorii.
 * @param requested Nazwa kategorii wskazana przez wywołującego.
 * @returns Błąd narzędzia o kodzie oznaczającym brak zasobu wraz z listą kategorii dostępnych.
 */
function unknownCategory(catalog: Catalog, requested: string): ToolError {
  return new ToolError("not_found", "Kategoria „" + requested + "” nie istnieje.", "Dostępne: " + [...catalog.categories.keys()].sort().join(", ") + ".");
}

function visibleSubcategories(catalog: Catalog, category: string, entries: readonly Entry[]): Subcategory[] {
  const present = new Set(entries.map((entry) => entry.name));
  return (catalog.subcategories.get(fold(category)) ?? []).filter((item) => item.programs.some((name) => present.has(name)));
}

/** Podkategoria wskazana kluczem, nazwą narzędzia MCP albo tą nazwą bez przedrostka. */
function findSubcategory(items: readonly Subcategory[], wanted: string): Subcategory | null {
  const key = fold(wanted);
  return items.find((item) => fold(item.key) === key || fold(item.tool) === key || fold(item.tool.replace(/^Danaco/, "")) === key) ?? null;
}

/**
 * Składa wykaz kategorii katalogu uporządkowany malejąco według liczby programów, a przy równej
 * liczbie alfabetycznie. Każdy wiersz zawiera nazwę kategorii, liczbę programów oraz skrócony
 * opis.
 *
 * @param options Parametry składania wykazu.
 * @returns Wielowierszowy wykaz kategorii.
 */
function categoriesList(options: ListingOptions): string {
  const categories = [...options.catalog.categories.entries()].sort((left, right) => right[1].count - left[1].count || (left[0] < right[0] ? -1 : 1));
  return categories.map(([name, info]) => (name + " (" + String(info.count) + ") — " + clip(firstSentence(info.description), options.lineChars)).replace(/ — $/, "")).join("\n");
}

/**
 * Składa wykaz programów wybranej kategorii. Bez wskazania podkategorii zwraca podkategorie
 * z licznikami i programy nienależące do żadnej podkategorii, albo wszystkie programy, gdy
 * kategoria nie ma podziału; wskazanie podkategorii zwraca jej programy.
 *
 * @param options Parametry składania wykazu.
 * @param requested Nazwa kategorii do rozwinięcia.
 * @param subcategory Klucz podkategorii albo pusty napis, gdy wykaz obejmuje całą kategorię.
 * @returns Wielowierszowy wykaz programów kategorii.
 * @throws Błąd narzędzia, gdy kategoria nie istnieje albo wskazana podkategoria nie należy do
 *   kategorii.
 */
function categoryList(options: ListingOptions, requested: string, subcategory: string): string {
  const entries = options.catalog.inCategory(requested);
  if (entries.length === 0) throw unknownCategory(options.catalog, requested);
  const subcategories = visibleSubcategories(options.catalog, requested, entries);
  if (subcategory !== "") {
    const item = findSubcategory(subcategories, subcategory);
    if (item === null) throw new ToolError("not_found", "Podkategoria „" + subcategory + "” nie istnieje w kategorii " + requested + ".", subcategories.length === 0 ? "Kategoria " + requested + " nie ma podkategorii; wywołaj bez pola subcategory." : "Dostępne: " + subcategories.map((sub) => sub.key).join(", ") + ".");
    const names = new Set(item.programs);
    return entries.filter((entry) => names.has(entry.name)).map((entry) => programLine(options, entry)).join("\n");
  }
  if (subcategories.length === 0) return entries.map((entry) => programLine(options, entry)).join("\n");
  const present = new Set(entries.map((entry) => entry.name));
  const covered = new Set(subcategories.flatMap((item) => item.programs));
  const lines = subcategories.map((item) => item.key + " (" + String(item.programs.filter((name) => present.has(name)).length) + ") — " + clip(item.description, options.lineChars));
  const rest = entries.filter((entry) => !covered.has(entry.name));
  if (rest.length > 0) lines.push("poza podkategoriami (" + String(rest.length) + "):", ...rest.map((entry) => programLine(options, entry)));
  return lines.join("\n");
}

export { cardFlag, hitLine, programLine, unknownCategory, categoriesList, categoryList };
export type { ListingOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
