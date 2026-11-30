// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: schema (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł sprawdza poprawność definicji schematu wyniku ograniczonego do
//   obsługiwanych słów kluczowych i głębokości zagnieżdżenia, kontroluje zgodność wartości ze
//   schematem oraz odczytuje wartości pól wskazane ścieżką.
// Zależności: funkcje walidacji i typ schematu rdzenia narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { issuesText, validateInput } from "../../core/index.ts";
import type { JsonSchemaObject } from "../../core/index.ts";

const TYPES: readonly string[] = ["string", "number", "integer", "boolean", "array", "object", "null"];
const KEYWORDS: readonly string[] = [
  "type", "description", "enum", "default", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems",
  "pattern", "items", "properties", "required", "additionalProperties", "examples", "title",
];
const DEPTH_MAX = 12;

/**
 * Ocenia, czy wartość jest obiektem niebędącym tablicą.
 *
 * @param value Badana wartość.
 * @returns Wartość prawda, gdy wartość jest obiektem pól; w przeciwnym razie wartość fałsz.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeProblems(node: Record<string, unknown>, path: string): string[] {
  const declared = node["type"];
  if (declared === undefined) return [];
  const list = Array.isArray(declared) ? declared : [declared];
  return list.filter((item) => typeof item !== "string" || !TYPES.includes(item)).map((item) => path + "type: nieznany typ " + String(item));
}

function patternProblems(node: Record<string, unknown>, path: string): string[] {
  const pattern = node["pattern"];
  if (pattern === undefined) return [];
  if (typeof pattern !== "string") return [path + "pattern: oczekiwano napisu"];
  try {
    new RegExp(pattern);
    return [];
  } catch {
    return [path + "pattern: niepoprawne wyrażenie regularne"];
  }
}

function requiredProblems(node: Record<string, unknown>, path: string): string[] {
  const required = node["required"];
  if (required === undefined) return [];
  if (!Array.isArray(required) || required.some((name) => typeof name !== "string")) return [path + "required: oczekiwano tablicy nazw"];
  const properties = isRecord(node["properties"]) ? node["properties"] : {};
  return (required as string[]).filter((name) => !(name in properties)).map((name) => path + "required: pole " + name + " nie ma definicji w properties");
}

function nodeProblems(node: unknown, path: string, depth: number): string[] {
  if (!isRecord(node)) return [path + "definicja musi być obiektem"];
  if (depth > DEPTH_MAX) return [path + "zagnieżdżenie głębsze niż " + String(DEPTH_MAX)];
  const problems = Object.keys(node).filter((key) => !KEYWORDS.includes(key)).map((key) => path + key + ": słowo nieobsługiwane");
  problems.push(...typeProblems(node, path), ...patternProblems(node, path), ...requiredProblems(node, path));
  if (node["enum"] !== undefined && !Array.isArray(node["enum"])) problems.push(path + "enum: oczekiwano tablicy");
  if (node["items"] !== undefined) problems.push(...nodeProblems(node["items"], path + "items.", depth + 1));
  const properties = node["properties"];
  if (properties !== undefined && !isRecord(properties)) problems.push(path + "properties: oczekiwano obiektu");
  if (isRecord(properties)) for (const [name, child] of Object.entries(properties)) problems.push(...nodeProblems(child, path + name + ".", depth + 1));
  return problems;
}

/**
 * Wyznacza listę naruszeń definicji schematu wyniku; pusta lista oznacza schemat przyjmowany
 * w całości przez walidator rdzenia.
 *
 * @param schema Badana definicja schematu wyniku.
 * @returns Lista opisów naruszeń; lista pusta, gdy definicja jest poprawna.
 */
function schemaProblems(schema: unknown): string[] {
  if (!isRecord(schema)) return ["schemat musi być obiektem"];
  if (schema["type"] !== "object") return ["type: schemat wyniku musi mieć typ object"];
  if (!isRecord(schema["properties"])) return ["properties: wymagany wykaz pól wyniku"];
  return nodeProblems(schema, "", 0);
}

/**
 * Opisuje jednym wierszem naruszenia schematu przez podaną wartość.
 *
 * @param schema Schemat, względem którego sprawdzana jest wartość.
 * @param value Badana wartość.
 * @returns Jednowierszowy opis naruszeń; pusty napis oznacza zgodność.
 */
function resultProblems(schema: JsonSchemaObject, value: unknown): string {
  return issuesText(validateInput(schema, value));
}

/**
 * Odczytuje wartość pola wskazanego ścieżką w postaci `a.b[0].c`.
 *
 * @param value Wartość źródłowa, po której następuje nawigacja.
 * @param path Ścieżka pola złożona z nazw pól i indeksów tablic.
 * @returns Wartość wskazanego pola albo `undefined`, gdy pole nie istnieje.
 */
function fieldAt(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.match(/[^.[\]]+/g) ?? []) {
    if (Array.isArray(current)) current = current[Number(part)];
    else if (isRecord(current)) current = current[part];
    else return undefined;
  }
  return current;
}

export { isRecord, schemaProblems, resultProblems, fieldAt };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
