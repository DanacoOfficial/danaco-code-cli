// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: funkcje wspólne programu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi narzędzia pomocnicze współdzielone przez narzędzia
//   Status oraz Report: wspólne pola schematu wyniku, obliczanie skrótu stanu, odczyt plików
//   wierszy JSON, rozbiór granicy czasu, formatowanie czasu, liczb i ścieżek oraz składanie
//   wyniku narzędzia w postaci tekstowej albo obiektu danych. Operacje na plikach ograniczają
//   się do odczytu metadanych i treści; moduł nie modyfikuje stanu systemu.
// Zależności: moduły standardowe node:crypto oraz node:fs, a także typy JsonSchemaProperty,
//   ToolResult i klasa ToolError z rdzenia sektora narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { ToolError } from "../core/index.ts";
import type { JsonSchemaProperty, ToolResult } from "../core/index.ts";

/** Dopuszczalne poziomy szczegółowości wyniku narzędzi programu sesji. */
const VERBOSITIES = ["quiet", "normal", "verbose"] as const;
/** Pojedynczy poziom szczegółowości wyniku z listy VERBOSITIES. */
type Verbosity = (typeof VERBOSITIES)[number];

/** Parametry wspólne obu narzędzi programu: postać i szczegółowość wyniku oraz wybór pól danych. */
const OUTPUT_PROPERTIES: Record<string, JsonSchemaProperty> = {
  verbosity: { type: "string", enum: VERBOSITIES, description: "Szczegółowość wyniku: quiet (jeden wiersz), normal albo verbose (wykazy pozycji). Domyślnie normal." },
  format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text (zwięzły tekst) albo json (obiekt danych). Domyślnie text." },
  fields: {
    type: "array",
    items: { type: "string", minLength: 1, maxLength: 80 },
    maxItems: 20,
    description: "Pola obiektu danych zwracane przy format=json, także ścieżki z kropką (np. work.running). Domyślnie wszystkie.",
  },
};

/** Skrót stanu o długości ustawionej przez Operatora; zgodny skrót oznacza brak zmian. */
function etagOf(parts: readonly string[], length: number): string {
  return createHash("sha256").update(parts.join("\n"), "utf8").digest("hex").slice(0, Math.max(6, length));
}

/** Odcisk pliku z rozmiaru i czasu zmiany, bez czytania treści. */
function fileStamp(path: string): string {
  try {
    const stat = statSync(path);
    return stat.size + ":" + Math.round(stat.mtimeMs);
  } catch {
    return "-";
  }
}

/** Czyta plik wierszy JSON; wiersze nieczytelne i plik nieobecny są pomijane, a wiersz wskazany przez `skip` nie jest rozbierany. */
function readJsonLines(path: string, skip?: (line: string) => boolean): Record<string, unknown>[] {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const rows: Record<string, unknown>[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "" || skip?.(line) === true) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) rows.push(parsed as Record<string, unknown>);
    } catch {
      continue;
    }
  }
  return rows;
}

/** Zamienia granicę czasu `RRRR-MM-DD` albo `RRRR-MM-DDTGG:MM[:SS]Z` na milisekundy UTC. */
function parseSince(value: string): number {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(:\d{2})?Z)?$/.exec(value.trim());
  const parsed = match === null ? Number.NaN : Date.parse(match[1] + "T" + (match[2] ?? "00:00") + (match[3] ?? ":00") + "Z");
  if (Number.isNaN(parsed)) throw new ToolError("invalid_argument", "Pole since musi mieć postać RRRR-MM-DD albo RRRR-MM-DDTGG:MM:SSZ.", 'Przykład: since="2026-11-19".');
  return parsed;
}

/** Skraca tekst do jednego wiersza o podanej długości. */
function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : flat.slice(0, Math.max(1, limit - 1)) + "…";
}

/** Godzina `GG:MM:SS` ze znacznika ISO 8601. */
function clockTime(stamp: string): string {
  return stamp.length >= 19 ? stamp.slice(11, 19) : stamp;
}

/** Zwięzły zapis czasu trwania bez spacji. */
function shortDuration(ms: number): string {
  if (ms < 1000) return Math.round(ms) + "ms";
  if (ms < 60_000) return (ms / 1000).toFixed(1) + "s";
  if (ms < 3_600_000) return Math.floor(ms / 60_000) + "m" + Math.round((ms % 60_000) / 1000) + "s";
  return Math.floor(ms / 3_600_000) + "h" + Math.round((ms % 3_600_000) / 60_000) + "m";
}

/** Liczba w zapisie zwięzłym: od 10 000 w tysiącach z jednym miejscem po przecinku. */
function compactCount(value: number): string {
  if (Math.abs(value) >= 1_000_000) return (value / 1_000_000).toFixed(1) + "M";
  return Math.abs(value) >= 10_000 ? (value / 1000).toFixed(1) + "k" : String(Math.round(value));
}

/** Nazwa zmiennej katalogu sesji w zwięzłym zapisie ścieżek wyniku. */
const SESSION_VARIABLE = "$DANACO_SESSION";

/** Ścieżka pliku sesji w zapisie zwięzłym: katalog sesji zastępuje nazwa zmiennej; ścieżka spoza sesji bez zmiany. */
function sessionRef(sessionDir: string, path: string): string {
  const root = sessionDir.replace(/\/+$/, "");
  return root !== "" && (path === root || path.startsWith(root + "/")) ? SESSION_VARIABLE + path.slice(root.length) : path;
}

/** Pary `nazwa wartość` z pominięciem zer, połączone przecinkami. */
function counterText(counters: Record<string, number>, keepZero: readonly string[] = []): string {
  const shown = Object.entries(counters).filter(([name, value]) => value !== 0 || keepZero.includes(name));
  return shown.map(([name, value]) => name + " " + value).join(", ");
}

function pickPath(source: unknown, segments: readonly string[]): unknown {
  let current = source;
  for (const segment of segments) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function placePath(target: Record<string, unknown>, segments: readonly string[], value: unknown): void {
  let current = target;
  for (const segment of segments.slice(0, -1)) {
    const next = current[segment];
    if (typeof next !== "object" || next === null) current[segment] = {};
    current = current[segment] as Record<string, unknown>;
  }
  const last = segments.at(-1);
  if (last !== undefined) current[last] = value;
}

/** Wybiera z obiektu pola wskazane nazwą albo ścieżką z kropką; pola nieobecne są pomijane. */
function selectFields(source: Record<string, unknown>, fields: readonly string[] | undefined): Record<string, unknown> {
  if (fields === undefined || fields.length === 0) return source;
  const picked: Record<string, unknown> = {};
  for (const field of fields) {
    const segments = field.split(".").filter((segment) => segment !== "");
    const value = pickPath(source, segments);
    if (value !== undefined) placePath(picked, segments, value);
  }
  return picked;
}

/** Wspólne pola wejściowe sterujące postacią i szczegółowością wyniku narzędzia. */
interface OutputInput {
  verbosity?: unknown;
  format?: unknown;
  fields?: unknown;
}

/**
 * Ustala poziom szczegółowości wyniku na podstawie pola wejściowego.
 *
 * @param input Obiekt wejściowy narzędzia, z którego odczytywane jest pole verbosity.
 * @returns Wartość quiet albo verbose, gdy pole ma taką wartość; w pozostałych przypadkach normal.
 */
function verbosityOf(input: OutputInput): Verbosity {
  return input.verbosity === "quiet" || input.verbosity === "verbose" ? input.verbosity : "normal";
}

/** Składa wynik narzędzia: tekst zwięzły albo obiekt JSON z wybranymi polami; dane strukturalne zawsze w `data`. */
function shapeOutput(input: OutputInput, text: string, data: Record<string, unknown>): ToolResult {
  const fields = Array.isArray(input.fields) ? input.fields.map(String) : undefined;
  if (input.format === "json") return { text: JSON.stringify(selectFields(data, fields)), data };
  const lines = text.split("\n");
  return { text: verbosityOf(input) === "quiet" ? (lines[0] ?? "") : text, data };
}

export { VERBOSITIES, OUTPUT_PROPERTIES, etagOf, fileStamp, readJsonLines, parseSince, clip, clockTime, shortDuration, compactCount, sessionRef, counterText, selectFields, verbosityOf, shapeOutput };
export type { Verbosity, OutputInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
