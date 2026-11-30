// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: tool-paths (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł buduje odwzorowanie narzędzi na pola wejścia zawierające ścieżki oraz
//   rodzaj dostępu na podstawie wpisów konfiguracji, a dla żądania wyznacza ścieżki kanoniczne albo
//   oznacza je jako nieustalone.
// Zależności: moduł korzysta z typów dostępu, żądania, rozwiązywania ścieżek oraz faktów ścieżek
//   narzędzia modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { PathAccess, PathResolver, PermissionRequest, SubjectPath, ToolPathFacts, ToolPathResolver } from "./types.ts";

/** Pola wpisu są zamiennymi nazwami tej samej ścieżki; `optional` znosi wymóg ścieżki zapisu. */
interface FieldGroup {
  access: PathAccess;
  fields: readonly string[];
  optional: boolean;
}

/** `broken` oznacza błędny wpis narzędzia. */
interface ToolLayout {
  groups: FieldGroup[];
  broken: boolean;
}

interface ParsedEntry {
  tool?: string;
  group?: FieldGroup;
}

interface FieldValues {
  values: string[];
  malformed: boolean;
}

/**
 * Wynik budowy funkcji rozwiązywania ścieżek narzędzi. Pole `resolver` zawiera funkcję wyznaczającą
 * fakty ścieżek dla żądania, a pole `invalid` listę wpisów konfiguracji uznanych za niepoprawne.
 */
interface ToolPathMap {
  resolver: ToolPathResolver;
  invalid: readonly string[];
}

const TOOL_SEPARATOR = "=";
const ACCESS_SEPARATOR = ":";
const FIELD_SEPARATOR = "|";
const OPTIONAL_MARK = "?";
const ACCESS_KINDS: readonly PathAccess[] = ["read", "write"];

/** Wpis Narzędzie=dostęp:pole|pole (dostęp ze znakiem zapytania jest opcjonalny); błędna reszta zwraca samą nazwę. */
function parseEntry(entry: string): ParsedEntry {
  const cut = entry.indexOf(TOOL_SEPARATOR);
  const tool = cut < 0 ? "" : entry.slice(0, cut).trim();
  if (tool.length === 0) return {};
  const body = entry.slice(cut + 1);
  const colon = body.indexOf(ACCESS_SEPARATOR);
  if (colon < 0) return { tool };
  const declared = body.slice(0, colon).trim();
  const optional = declared.endsWith(OPTIONAL_MARK);
  const named = optional ? declared.slice(0, -OPTIONAL_MARK.length) : declared;
  const access = ACCESS_KINDS.find((kind) => kind === named);
  const fields = body
    .slice(colon + 1)
    .split(FIELD_SEPARATOR)
    .map((field) => field.trim());
  if (access === undefined || fields.some((field) => field.length === 0)) return { tool };
  return { tool, group: { access, fields, optional } };
}

/** Brak wejścia to rekord pusty; wejście inne niż obiekt nie daje rekordu. */
function inputRecord(input: unknown): Record<string, unknown> | undefined {
  if (input === undefined || input === null) return {};
  return typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : undefined;
}

/** Wartości przycinane jak w narzędziach plikowych; pusta to brak, inna niż napis jest błędna. */
function fieldValues(record: Record<string, unknown>, fields: readonly string[]): FieldValues {
  const values: string[] = [];
  let malformed = false;
  for (const field of fields) {
    const raw = Object.hasOwn(record, field) ? record[field] : undefined;
    if (raw === undefined || raw === null) continue;
    const items: readonly unknown[] = Array.isArray(raw) ? raw : [raw];
    for (const item of items) {
      if (typeof item !== "string") {
        malformed = true;
        continue;
      }
      const text = item.trim();
      if (text.length > 0 && !values.includes(text)) values.push(text);
    }
  }
  return { values, malformed };
}

/** Ścieżka z błędem kanonizacji zostaje w zapisie żądania, aby kontrola zakresu powtórzyła błąd. */
function resolveFacts(request: PermissionRequest, layout: ToolLayout, resolver: PathResolver): ToolPathFacts {
  const record = inputRecord(request.input);
  const paths: SubjectPath[] = [];
  let unresolved = layout.broken || record === undefined;
  for (const group of layout.groups) {
    const found = fieldValues(record ?? {}, group.fields);
    const missing = group.access === "write" && !group.optional && found.values.length === 0;
    if (found.malformed || missing) unresolved = true;
    for (const value of found.values) {
      const canonical = resolver.canonicalize(value);
      if (!canonical.ok) unresolved = true;
      paths.push({ path: canonical.ok ? canonical.value : value, access: group.access });
    }
  }
  return { paths, unresolved };
}

/**
 * Buduje funkcję rozwiązywania ścieżek narzędzi na podstawie wpisów konfiguracji. Wpisy tego samego
 * narzędzia są łączone, a wpis niepoprawny czyni ścieżki danego narzędzia nieustalonymi.
 *
 * @param entries Lista wpisów konfiguracji odwzorowujących narzędzia na pola ścieżek i rodzaj dostępu.
 * @param resolver Funkcja kanonizacji ścieżek wykorzystywana przy wyznaczaniu faktów.
 * @returns Struktura z funkcją rozwiązywania ścieżek oraz listą niepoprawnych wpisów.
 */
function createToolPathResolver(entries: readonly string[], resolver: PathResolver): ToolPathMap {
  const layouts = new Map<string, ToolLayout>();
  const invalid: string[] = [];
  for (const entry of entries) {
    const parsed = parseEntry(entry);
    if (parsed.group === undefined) invalid.push(entry);
    if (parsed.tool === undefined) continue;
    const layout = layouts.get(parsed.tool) ?? { groups: [], broken: false };
    if (parsed.group === undefined) layout.broken = true;
    else layout.groups.push(parsed.group);
    layouts.set(parsed.tool, layout);
  }
  const resolve = (request: PermissionRequest): ToolPathFacts | undefined => {
    const layout = layouts.get(request.tool);
    return layout === undefined ? undefined : resolveFacts(request, layout, resolver);
  };
  return { resolver: { resolve }, invalid };
}

export { createToolPathResolver };
export type { ToolPathMap };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
