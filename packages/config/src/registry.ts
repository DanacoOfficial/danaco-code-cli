// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/src/registry.ts
// Responsibility:   Odczyt, walidacja i inspekcja zmiennych z wykazu serwera: pochodzenie wartości, zakres i skutek zmiany.
// Dependencies:     moduły registry-data, env.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { REGISTRY_ENTRIES } from "./registry-data.ts";
import type { EnvSource } from "./env.ts";

/** Rodzaj wartości zmiennej wykazu: tekst, liczba, wartość logiczna albo lista. */
type RegistryKind = "string" | "number" | "boolean" | "list";

/** Wartość `null` oznacza brak wartości domyślnej. */
type RegistryValue = string | number | boolean | readonly (string | number)[] | null;

/** Dla zmiennej oznaczonej `sensitive` wartość domyślna nie jest przechowywana w repozytorium. */
interface RegistryEntry {
  name: string;
  kind: RegistryKind;
  fallback: RegistryValue;
  tab: string | null;
  program: string;
  description: string;
  effect: string;
  execution: string;
  range?: readonly number[];
  allowed?: readonly string[];
  validation?: string;
  sensitive?: boolean;
  /** Zmienna wymagana: jej brak w środowisku jest błędem walidacji (`valid: false`), a nie podstawieniem wartości domyślnej. */
  required?: boolean;
}

/** Pochodzenie wartości zmiennej: ustawienie w środowisku albo wartość domyślna. */
type Provenance = "environment" | "default";

/** Przy wartości błędnej `value` jest domyślne, a `problem` opisuje przyczynę odrzucenia. */
interface ResolvedVariable {
  entry: RegistryEntry;
  value: RegistryValue;
  provenance: Provenance;
  valid: boolean;
  problem?: string;
}

type Parsed = { ok: true; value: RegistryValue } | { ok: false; problem: string };

let index: Map<string, RegistryEntry> | undefined;

/** Zwraca wpis wykazu o podanej nazwie zmiennej albo `undefined`, gdy wpisu nie ma. */
function findEntry(name: string): RegistryEntry | undefined {
  index ??= new Map(REGISTRY_ENTRIES.map((entry) => [entry.name, entry]));
  return index.get(name);
}

/** Zwraca nazwy wszystkich zmiennych ujętych w wykazie. */
function registryNames(): string[] {
  return REGISTRY_ENTRIES.map((entry) => entry.name);
}

/** Grupuje wpisy wykazu według zakładek; wpisy bez zakładki trafiają do grupy o pustej nazwie. */
function entriesByTab(): Map<string, RegistryEntry[]> {
  const tabs = new Map<string, RegistryEntry[]>();
  for (const entry of REGISTRY_ENTRIES) {
    const key = entry.tab ?? "";
    const list = tabs.get(key);
    if (list) list.push(entry);
    else tabs.set(key, [entry]);
  }
  return tabs;
}

const TRUE_WORDS: readonly string[] = ["1", "true", "yes", "on"];

const FALSE_WORDS: readonly string[] = ["0", "false", "no", "off"];

function parseNumber(entry: RegistryEntry, raw: string): Parsed {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value)) return { ok: false, problem: "The value is not a number." };
  const [min, max] = entry.range ?? [];
  if (min !== undefined && value < min) return { ok: false, problem: `The value is below the minimum of ${min}.` };
  if (max !== undefined && value > max) return { ok: false, problem: `The value is above the maximum of ${max}.` };
  return { ok: true, value };
}

function parseBoolean(raw: string): Parsed {
  const word = raw.toLowerCase().trim();
  if (TRUE_WORDS.includes(word)) return { ok: true, value: true };
  if (FALSE_WORDS.includes(word)) return { ok: true, value: false };
  return { ok: false, problem: "The value is not a recognised switch word." };
}

function parseString(entry: RegistryEntry, raw: string): Parsed {
  if (entry.allowed && !entry.allowed.includes(raw))
    return { ok: false, problem: `The value is not one of: ${entry.allowed.join(", ")}.` };
  return { ok: true, value: raw };
}

function isNumericList(entry: RegistryEntry): boolean {
  const fallback = entry.fallback;
  return Array.isArray(fallback) && fallback.length > 0 && fallback.every((item) => typeof item === "number");
}

/** Gdy wartość domyślna jest listą liczb, każda pozycja musi być liczbą. */
function parseList(entry: RegistryEntry, raw: string): Parsed {
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (!isNumericList(entry)) return { ok: true, value: parts };
  const numbers = parts.map(Number);
  if (numbers.some((item) => !Number.isFinite(item))) return { ok: false, problem: "A list item is not a number." };
  return { ok: true, value: numbers };
}

function parseValue(entry: RegistryEntry, raw: string): Parsed {
  switch (entry.kind) {
    case "number":
      return parseNumber(entry, raw);
    case "boolean":
      return parseBoolean(raw);
    case "string":
      return parseString(entry, raw);
    case "list":
      return parseList(entry, raw);
  }
}

/** Wartość błędna daje wartość domyślną z opisem problemu. */
function resolveEntry(entry: RegistryEntry, env: EnvSource): ResolvedVariable {
  const raw = env[entry.name];
  if (raw === undefined || raw === "") {
    if (entry.required === true) return { entry, value: entry.fallback, provenance: "default", valid: false, problem: "The variable is required and is not set." };
    return { entry, value: entry.fallback, provenance: "default", valid: true };
  }
  const parsed = parseValue(entry, raw);
  if (parsed.ok) return { entry, value: parsed.value, provenance: "environment", valid: true };
  return { entry, value: entry.fallback, provenance: "default", valid: false, problem: parsed.problem };
}

/**
 * Rozwiązuje wartość zmiennej o podanej nazwie wraz z pochodzeniem i wynikiem walidacji; zwraca
 * `undefined` dla nazwy spoza wykazu.
 */
function resolveVariable(name: string, env: EnvSource): ResolvedVariable | undefined {
  const entry = findEntry(name);
  return entry ? resolveEntry(entry, env) : undefined;
}

/** Rozwiązuje wartości wszystkich zmiennych wykazu na podstawie środowiska. */
function inspectRegistry(env: EnvSource): ResolvedVariable[] {
  return REGISTRY_ENTRIES.map((entry) => resolveEntry(entry, env));
}

/**
 * Zwraca nazwy zmiennych `DANACO_*` ustawionych w środowisku, których nie ma w wykazie ani na
 * liście wyjątków.
 */
function unknownVariables(env: EnvSource, known: readonly string[] = []): string[] {
  return Object.keys(env)
    .filter((name) => name.startsWith("DANACO_") && !findEntry(name) && !known.includes(name))
    .sort();
}

/**
 * Sprawdza całe środowisko względem wykazu: zwraca wpisy ze zmiennymi o błędnej wartości albo wymaganymi i nieustawionymi.
 *
 * @param env Źródło zmiennych środowiska.
 * @returns Rozwiązane zmienne z wynikiem `valid: false`; pusta lista oznacza poprawne środowisko.
 */
function validateEnvironment(env: EnvSource): ResolvedVariable[] {
  return inspectRegistry(env).filter((item) => !item.valid);
}

export { entriesByTab, findEntry, inspectRegistry, registryNames, resolveEntry, resolveVariable, unknownVariables, validateEnvironment };
export type { Provenance, RegistryEntry, RegistryKind, RegistryValue, ResolvedVariable };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
