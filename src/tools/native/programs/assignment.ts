// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readFileSync } from "node:fs";
import { fold } from "./text.ts";

const SEPARATORS = /[\s;&|()<>`'"$]+/;

/** Przydział programów profilu: cały katalog albo wskazane kategorie i programy. */
interface Assignment {
  all: boolean;
  categories: ReadonlySet<string>;
  programs: ReadonlySet<string>;
  error: string;
}

const EVERYTHING: Assignment = { all: true, categories: new Set(), programs: new Set(), error: "" };

function closed(error: string): Assignment {
  return { all: false, categories: new Set(), programs: new Set(), error };
}

function nameList(value: unknown): string[] | null {
  if (value === undefined) return [];
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : null;
}

/** Wczytuje przydział z pliku; brak ścieżki daje cały katalog, plik nieczytelny zamyka katalog. */
function loadAssignment(path: string): Assignment {
  if (path === "") return EVERYTHING;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return closed("nie da się odczytać pliku przydziału " + path + ": " + (error instanceof Error ? error.message : String(error)));
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return closed("plik przydziału " + path + " nie jest obiektem JSON");
  const record = data as Record<string, unknown>;
  const everything = record["all"] ?? false;
  if (typeof everything !== "boolean") return closed("plik przydziału " + path + ": pole `all` musi być prawdą albo fałszem");
  const categories = nameList(record["categories"]);
  const programs = nameList(record["programs"]);
  if (categories === null) return closed("plik przydziału " + path + ": pole `categories` musi być listą nazw");
  if (programs === null) return closed("plik przydziału " + path + ": pole `programs` musi być listą nazw");
  return { all: everything, categories: new Set(categories.map(fold)), programs: new Set(programs), error: "" };
}

function allows(assignment: Assignment, name: string, category: string): boolean {
  return assignment.all || assignment.programs.has(name) || assignment.categories.has(fold(category));
}

/** Programy katalogu użyte w poleceniu, których przydział nie obejmuje; wrapper podlega przydziałowi pozycji głównej. */
function outsideAssignment(assignment: Assignment, command: string, catalog: ReadonlyMap<string, string>, aliases: ReadonlyMap<string, string>): string[] {
  if (assignment.all) return [];
  const words = new Set(command.split(SEPARATORS).filter((word) => word !== "").map((word) => word.slice(word.lastIndexOf("/") + 1)));
  return [...words]
    .filter((word) => {
      const main = aliases.get(word) ?? word;
      const category = catalog.get(main);
      return category !== undefined && !allows(assignment, main, category);
    })
    .sort();
}

export { loadAssignment, allows, outsideAssignment };
export type { Assignment };
