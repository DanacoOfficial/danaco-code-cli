// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { CardMarks } from "./cards.ts";
import type { Catalog, Entry, Hit, Subcategory } from "./catalog.ts";
import { clip, firstSentence, fold } from "./text.ts";

const CARD_FLAG = "[karta]";

interface ListingOptions {
  catalog: Catalog;
  marks: CardMarks;
  lineChars: number;
}

/** Znacznik `[karta]`: program wymaga odczytu karty, a w tej sesji jeszcze jej nie odczytano. */
function cardFlag(options: ListingOptions, name: string): string {
  const entry = options.catalog.entries.get(name);
  return entry !== undefined && !entry.optional && options.marks[name] === undefined ? CARD_FLAG : "";
}

function hitLine(options: ListingOptions, hit: Hit): string {
  const tag = hit.kind === "skill" ? "[skill]" : "[" + hit.category + "]" + cardFlag(options, hit.name);
  const instead = hit.instead === "" ? "" : " (nie do tego; zamiast: " + hit.instead + ")";
  return hit.name + " " + tag + " — " + clip(hit.description, options.lineChars) + instead;
}

function programLine(options: ListingOptions, entry: Entry): string {
  const flag = cardFlag(options, entry.name);
  return entry.name + (flag === "" ? "" : " " + flag) + " — " + clip(entry.short, options.lineChars);
}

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

function categoriesList(options: ListingOptions): string {
  const categories = [...options.catalog.categories.entries()].sort((left, right) => right[1].count - left[1].count || (left[0] < right[0] ? -1 : 1));
  return categories.map(([name, info]) => (name + " (" + String(info.count) + ") — " + clip(firstSentence(info.description), options.lineChars)).replace(/ — $/, "")).join("\n");
}

/** Wykaz kategorii: podkategorie z licznikami, programy podkategorii albo wszystkie programy kategorii bez podziału. */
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
