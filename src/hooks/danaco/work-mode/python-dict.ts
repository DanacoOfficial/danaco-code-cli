// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/python-dict.
//
// Odpowiedzialność: moduł realizuje aktualizację słownika zgodną z semantyką operacji `dict.update`
// środowiska wykonawczego Python, w tym scalanie słowników oraz przyjmowanie sekwencji par
// klucz–wartość, z komunikatami o błędach zgodnymi z tym środowiskiem.
//
// Zależności: moduł gate/python (nazwy typów), moduł guards/python-os (klasy wyjątków) oraz
// moduł work-mode/python-value (operacje na słowniku i typy wartości).
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { pyTypeName } from "../gate/python.ts";
import { PythonTypeError, PythonValueError } from "../guards/python-os.ts";
import { isPyDict, setKey } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/**
 * Wyznacza sekwencję elementów iterowalnych przekazanej wartości zgodnie z semantyką iteracji
 * środowiska wykonawczego Python.
 *
 * @param value Wartość poddawana iteracji: łańcuch znaków, tablica albo słownik.
 * @returns Tablica elementów — znaków łańcucha, elementów tablicy albo kluczy słownika — albo
 *   wartość null, gdy wartość nie jest iterowalna.
 */
function elementsOf(value: PyValue): PyValue[] | null {
  if (typeof value === "string") return Array.from(value);
  if (Array.isArray(value)) return value;
  if (isPyDict(value)) return Object.keys(value);
  return null;
}

/**
 * Aktualizuje słownik docelowy wartościami ze źródła zgodnie z semantyką operacji `dict.update`.
 * Gdy źródłem jest słownik, przenoszone są wszystkie jego pary; gdy źródłem jest sekwencja, każdy
 * jej element musi być parą klucz–wartość. Treść komunikatów o błędach odpowiada środowisku
 * wykonawczemu Python, ponieważ trafia do komunikatów o błędach konfiguracji.
 *
 * @param target Słownik modyfikowany w miejscu, do którego dopisywane są pary klucz–wartość.
 * @param source Słownik albo iterowalna sekwencja par klucz–wartość będąca źródłem danych.
 * @returns Brak wartości; aktualizacja następuje jako efekt uboczny na słowniku docelowym.
 * @throws PythonTypeError, gdy źródło lub element sekwencji nie jest iterowalny albo klucz nie jest
 *   łańcuchem znaków; PythonValueError, gdy element sekwencji nie ma dokładnie dwóch składników.
 */
function dictUpdate(target: PyDict, source: PyValue): void {
  if (isPyDict(source)) {
    for (const [key, value] of Object.entries(source)) setKey(target, key, value);
    return;
  }
  const items = elementsOf(source);
  if (items === null) throw new PythonTypeError(`'${pyTypeName(source)}' object is not iterable`);
  items.forEach((item, index) => {
    const pair = elementsOf(item);
    if (pair === null) throw new PythonTypeError(`object is not iterable`);
    if (pair.length !== 2) throw new PythonValueError(`dictionary update sequence element #${String(index)} has length ${String(pair.length)}; 2 is required`);
    if (typeof pair[0] !== "string") throw new PythonTypeError(`unhashable or unsupported key type '${pyTypeName(pair[0])}'`);
    setKey(target, pair[0], pair[1] as PyValue);
  });
}

export { elementsOf, dictUpdate };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
