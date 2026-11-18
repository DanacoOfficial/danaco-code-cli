// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rejestru zmiennych. Odpowiada za odczyt, walidację i inspekcję zmiennych z wykazu
// serwera: skąd pochodzi wartość, czy mieści się w zakresie i co zmienia jej ustawienie.

import { REGISTRY_ENTRIES } from "./registry-data.ts";
import type { EnvSource } from "./env.ts";

// --- Opis wpisu rejestru ---
/** Rodzaj wartości zmiennej: tekst, liczba, przełącznik albo lista rozdzielona przecinkami. */
type RegistryKind = "string" | "number" | "boolean" | "list";

/**
 * Wartość zmiennej po odczycie; lista ma pozycje tekstowe albo liczbowe, a `null` oznacza brak
 * wartości domyślnej.
 */
type RegistryValue = string | number | boolean | readonly (string | number)[] | null;

/**
 * Wpis rejestru: nazwa zmiennej, rodzaj, wartość domyślna, zakładka interfejsu, program, który
 * ją czyta, opis, skutek zmiany, czynność wykonywana po zmianie oraz ograniczenia wartości.
 * `sensitive` oznacza zmienną, której wartości domyślnej nie przechowuje się w repozytorium.
 */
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
}

// --- Wynik odczytu zmiennej ---
/** Pochodzenie wartości: ze środowiska sesji albo z wartości domyślnej rejestru. */
type Provenance = "environment" | "default";

/**
 * Odczytana zmienna: wpis, wartość, pochodzenie i wynik walidacji. Przy wartości błędnej
 * `value` jest wartością domyślną, a `problem` opisuje przyczynę odrzucenia.
 */
interface ResolvedVariable {
  entry: RegistryEntry;
  value: RegistryValue;
  provenance: Provenance;
  valid: boolean;
  problem?: string;
}

/** Wynik zamiany tekstu ze środowiska na wartość: wartość albo opis błędu. */
type Parsed = { ok: true; value: RegistryValue } | { ok: false; problem: string };

// --- Wyszukiwanie wpisów ---
/** Indeks wpisów po nazwie, budowany przy pierwszym użyciu. */
let index: Map<string, RegistryEntry> | undefined;

/** Zwraca wpis o podanej nazwie albo `undefined`, gdy rejestr jej nie zna. */
function findEntry(name: string): RegistryEntry | undefined {
  index ??= new Map(REGISTRY_ENTRIES.map((entry) => [entry.name, entry]));
  return index.get(name);
}

/** Zwraca nazwy wszystkich zmiennych rejestru w kolejności alfabetycznej. */
function registryNames(): string[] {
  return REGISTRY_ENTRIES.map((entry) => entry.name);
}

/** Grupuje wpisy według zakładki interfejsu; wpisy bez zakładki trafiają pod pusty klucz. */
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

// --- Zamiana tekstu na wartość i walidacja ograniczeń ---
/** Słowa uznawane za włączony przełącznik. */
const TRUE_WORDS: readonly string[] = ["1", "true", "yes", "on"];

/** Słowa uznawane za wyłączony przełącznik. */
const FALSE_WORDS: readonly string[] = ["0", "false", "no", "off"];

/** Zamienia tekst na liczbę i sprawdza, czy mieści się w zakresie wpisu. */
function parseNumber(entry: RegistryEntry, raw: string): Parsed {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value)) return { ok: false, problem: "The value is not a number." };
  const [min, max] = entry.range ?? [];
  if (min !== undefined && value < min) return { ok: false, problem: `The value is below the minimum of ${min}.` };
  if (max !== undefined && value > max) return { ok: false, problem: `The value is above the maximum of ${max}.` };
  return { ok: true, value };
}

/** Zamienia tekst na przełącznik; nieznane słowo jest błędem. */
function parseBoolean(raw: string): Parsed {
  const word = raw.toLowerCase().trim();
  if (TRUE_WORDS.includes(word)) return { ok: true, value: true };
  if (FALSE_WORDS.includes(word)) return { ok: true, value: false };
  return { ok: false, problem: "The value is not a recognised switch word." };
}

/** Sprawdza tekst względem listy wartości dozwolonych, jeśli wpis ją podaje. */
function parseString(entry: RegistryEntry, raw: string): Parsed {
  if (entry.allowed && !entry.allowed.includes(raw))
    return { ok: false, problem: `The value is not one of: ${entry.allowed.join(", ")}.` };
  return { ok: true, value: raw };
}

/** Sprawdza, czy wartość domyślna wpisu jest niepustą listą liczb. */
function isNumericList(entry: RegistryEntry): boolean {
  const fallback = entry.fallback;
  return Array.isArray(fallback) && fallback.length > 0 && fallback.every((item) => typeof item === "number");
}

/**
 * Dzieli tekst na pozycje listy; odstępy są usuwane, a puste pozycje pomijane. Gdy wartość
 * domyślna wpisu jest listą liczb, każda pozycja musi być liczbą.
 */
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

/** Zamienia tekst ze środowiska na wartość zgodną z rodzajem wpisu. */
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

// --- Odczyt i inspekcja ---
/**
 * Odczytuje jedną zmienną z podanego środowiska. Brak zmiennej albo pusta wartość daje wartość
 * domyślną; wartość błędna również daje domyślną, ale z opisem problemu.
 */
function resolveEntry(entry: RegistryEntry, env: EnvSource): ResolvedVariable {
  const raw = env[entry.name];
  if (raw === undefined || raw === "") return { entry, value: entry.fallback, provenance: "default", valid: true };
  const parsed = parseValue(entry, raw);
  if (parsed.ok) return { entry, value: parsed.value, provenance: "environment", valid: true };
  return { entry, value: entry.fallback, provenance: "default", valid: false, problem: parsed.problem };
}

/** Odczytuje zmienną po nazwie; nieznana nazwa daje `undefined`. */
function resolveVariable(name: string, env: EnvSource): ResolvedVariable | undefined {
  const entry = findEntry(name);
  return entry ? resolveEntry(entry, env) : undefined;
}

/** Odczytuje wszystkie zmienne rejestru; podstawa inspektora konfiguracji dla operatora. */
function inspectRegistry(env: EnvSource): ResolvedVariable[] {
  return REGISTRY_ENTRIES.map((entry) => resolveEntry(entry, env));
}

/** Zwraca nazwy zmiennych środowiska z przedrostkiem `DANACO_`, których rejestr nie zna. */
function unknownVariables(env: EnvSource, known: readonly string[] = []): string[] {
  return Object.keys(env)
    .filter((name) => name.startsWith("DANACO_") && !findEntry(name) && !known.includes(name))
    .sort();
}

export { entriesByTab, findEntry, inspectRegistry, registryNames, resolveEntry, resolveVariable, unknownVariables };
export type { Provenance, RegistryEntry, RegistryKind, RegistryValue, ResolvedVariable };
