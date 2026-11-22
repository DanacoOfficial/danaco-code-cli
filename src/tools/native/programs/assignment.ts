// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: assignment (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł wczytuje i stosuje przydział programów profilu, który określa, które
//   kategorie i programy katalogu są dostępne. Rozpoznaje także programy katalogu występujące
//   w poleceniu, które leżą poza przydziałem.
// Zależności: funkcja normalizacji tekstu oraz standardowy odczyt plików.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { fold } from "./text.ts";

const SEPARATORS = /[\s;&|()<>`'"$]+/;

/**
 * Przydział programów profilu. Pole `all` o wartości prawda oznacza dostęp do całego katalogu;
 * w przeciwnym razie dostęp obejmuje kategorie z pola `categories` oraz programy z pola
 * `programs`. Pole `error` niesie opis przyczyny, dla której przydział zamknięto, i jest puste,
 * gdy przydział odczytano poprawnie.
 */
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

/**
 * Wczytuje przydział programów profilu ze wskazanego pliku w formacie JSON. Brak ścieżki oznacza
 * dostęp do całego katalogu, natomiast plik nieczytelny albo o nieprawidłowej strukturze zamyka
 * dostęp i opatruje przydział opisem przyczyny.
 *
 * @param path Ścieżka pliku przydziału albo pusty napis oznaczający dostęp do całego katalogu.
 * @returns Przydział programów profilu; przy błędzie odczytu przydział zamknięty z opisem
 *   przyczyny w polu `error`.
 */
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

/**
 * Rozstrzyga, czy przydział obejmuje wskazany program. Dostęp przysługuje, gdy przydział obejmuje
 * cały katalog, gdy nazwa programu występuje w wykazie programów albo gdy kategoria programu
 * występuje w wykazie kategorii.
 *
 * @param assignment Przydział programów profilu.
 * @param name Nazwa programu katalogu.
 * @param category Kategoria, do której należy program.
 * @returns Wartość prawda, gdy program mieści się w przydziale, w przeciwnym razie fałsz.
 */
function allows(assignment: Assignment, name: string, category: string): boolean {
  return assignment.all || assignment.programs.has(name) || assignment.categories.has(fold(category));
}

/**
 * Wyznacza programy katalogu występujące w poleceniu, których przydział profilu nie obejmuje.
 * Nazwa wrappera jest rozwijana do pozycji głównej i podlega jej przydziałowi, a dostęp do całego
 * katalogu zwraca wykaz pusty.
 *
 * @param assignment Przydział programów profilu.
 * @param command Treść polecenia powłoki poddawana analizie.
 * @param catalog Odwzorowanie nazwy programu na jego kategorię.
 * @param aliases Odwzorowanie nazwy wrappera na pozycję główną.
 * @returns Posortowany wykaz nazw programów leżących poza przydziałem.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
