// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/python-json.ts
// Responsibility:   Moduł python-json.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/python-json — serializacja wartości do postaci JSON zgodnej z funkcją `json.dumps`
 * języka Python.
 *
 * Odpowiedzialność: udostępnia zapis wartości do napisu JSON o postaci identycznej z wynikiem
 * funkcji `json.dumps`, co zapewnia zgodność bajtową plików stanu oraz odcisków wywołań niezależnie
 * od środowiska uruchomienia. Stosowane są separatory `, ` oraz `: `, znaki spoza zakresu ASCII
 * pozostają bez sekwencji ucieczki, a sortowanie kluczy jest opcjonalne. Liczba całkowita zapisana
 * w postaci ułamkowej 1.0 jest serializowana jako całkowita, ponieważ po ponownym odczycie JSON obie
 * postaci są nieodróżnialne.
 *
 * Zależności: brak zależności zewnętrznych; moduł korzysta wyłącznie z typów wbudowanych.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Porównuje dwa napisy w kolejności punktów kodowych, zgodnie z regułą sortowania kluczy
 * stosowaną w języku Python.
 *
 * @param left Pierwszy porównywany napis.
 * @param right Drugi porównywany napis.
 * @returns Liczba ujemna, gdy `left` poprzedza `right`; zero przy równości; liczba dodatnia,
 *   gdy `left` następuje po `right`.
 */
function compareCodePoints(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index++) {
    const difference = (a[index]?.codePointAt(0) ?? 0) - (b[index]?.codePointAt(0) ?? 0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

function pythonNumber(value: number): string {
  if (Number.isNaN(value)) return "NaN";
  if (value === Number.POSITIVE_INFINITY) return "Infinity";
  if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
  if (Number.isSafeInteger(value)) return String(value);
  if (Number.isInteger(value)) return BigInt(value).toString();
  if (Math.abs(value) >= 1e-4) return String(value);
  const [mantissa = "0", exponent = "0"] = value.toExponential().split("e");
  const power = Number(exponent);
  return mantissa + "e" + (power < 0 ? "-" : "+") + String(Math.abs(power)).padStart(2, "0");
}

function pythonString(text: string, ensureAscii: boolean): string {
  const quoted = JSON.stringify(text);
  if (!ensureAscii) return quoted;
  return quoted.replace(/[\u0080-\uffff]/g, (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));
}

/**
 * Serializuje wartość do napisu JSON w postaci zgodnej z funkcją `json.dumps`.
 *
 * Wartość, której nie da się odwzorować w standardowych typach JSON, jest zapisywana jako jej
 * tekstowa reprezentacja.
 *
 * @param value Wartość przeznaczona do serializacji.
 * @param sortKeys Wartość prawda włącza sortowanie kluczy obiektów według punktów kodowych.
 * @param ensureAscii Wartość prawda włącza sekwencje ucieczki dla znaków spoza zakresu ASCII.
 * @returns Napis JSON reprezentujący przekazaną wartość.
 */
function pythonJson(value: unknown, sortKeys = false, ensureAscii = false): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return pythonNumber(value);
  if (typeof value === "string") return pythonString(value, ensureAscii);
  if (Array.isArray(value)) return "[" + value.map((item) => pythonJson(item, sortKeys, ensureAscii)).join(", ") + "]";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (sortKeys) entries.sort(([left], [right]) => compareCodePoints(left, right));
    const members = entries.map(([key, item]) => pythonString(key, ensureAscii) + ": " + pythonJson(item, sortKeys, ensureAscii));
    return "{" + members.join(", ") + "}";
  }
  return pythonString(String(value), ensureAscii);
}

/**
 * Serializuje wartość do napisu JSON z wcięciem: każdy element znajduje się w osobnym wierszu,
 * separatorem jest znak `,` bez spacji, a puste kolekcje zapisywane są jako `[]` oraz `{}`.
 *
 * @param value Wartość przeznaczona do serializacji.
 * @param indent Liczba znaków spacji przypadająca na jeden poziom wcięcia.
 * @param ensureAscii Wartość prawda włącza sekwencje ucieczki dla znaków spoza zakresu ASCII.
 * @param level Bieżący poziom zagłębienia, używany przy wywołaniach rekurencyjnych.
 * @returns Napis JSON z wcięciem reprezentujący przekazaną wartość.
 */
function pythonJsonPretty(value: unknown, indent = 1, ensureAscii = false, level = 0): string {
  const inner = "\n" + " ".repeat(indent * (level + 1));
  const outer = "\n" + " ".repeat(indent * level);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return "[" + inner + value.map((item) => pythonJsonPretty(item, indent, ensureAscii, level + 1)).join("," + inner) + outer + "]";
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    const members = entries.map(([key, item]) => pythonJson(key, false, ensureAscii) + ": " + pythonJsonPretty(item, indent, ensureAscii, level + 1));
    return "{" + inner + members.join("," + inner) + outer + "}";
  }
  return pythonJson(value, false, ensureAscii);
}

export { compareCodePoints, pythonJson, pythonJsonPretty };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Oprogramowanie własnościowe; użycie, zwielokrotnianie i rozpowszechnianie wyłącznie na
 * warunkach umowy licencyjnej zawartej z Danaco.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
