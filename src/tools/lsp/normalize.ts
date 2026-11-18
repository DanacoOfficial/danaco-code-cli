// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł normalizacji odpowiedzi serwera języka. Odpowiada za przeliczanie kolumn między znakami
// i jednostkami UTF-16, lokalizacje, tekst hover, płaską listę symboli i diagnostykę w kształcie
// wyniku narzędzia, z odrzucaniem pozycji z plików chronionych.

import { isProtected } from "./guard.ts";
import { uriToPath } from "./protocol.ts";
import type { Message } from "./protocol.ts";
import { makeSymbol } from "./symbols-regex.ts";
import type { CodeSymbol } from "./symbols-regex.ts";
import { readText } from "./symbols-index.ts";
import type { LocalContext } from "./symbols-index.ts";

// --- Kształty wyniku ---
/** Pozycja w kodzie: plik, wiersz i kolumna od 1, koniec zakresu i przycięty tekst wiersza. */
interface Location {
  path: string;
  line: number;
  column: number;
  end_line: number;
  end_column: number;
  text: string;
}

/** Pozycja diagnostyki: wiersz, kolumna, waga, komunikat, źródło i kod. */
interface Diagnostic {
  line: number;
  column: number;
  severity: string;
  message: string;
  source: string;
  code: string;
}

/** Rodzaj symbolu LSP (liczba) → rodzaj z listy `KINDS`; nieznany daje `variable`. */
const SYMBOL_KINDS: Readonly<Record<number, string>> = {
  1: "file", 2: "module", 3: "module", 4: "module", 5: "class", 6: "method", 7: "field", 8: "field", 9: "method", 10: "enum",
  11: "interface", 12: "function", 13: "variable", 14: "constant", 15: "variable", 16: "variable", 17: "variable", 18: "variable",
  19: "module", 20: "field", 21: "constant", 22: "field", 23: "struct", 24: "function", 25: "function", 26: "type",
};

/** Waga diagnostyki LSP → nazwa; brak albo nieznana daje `error`. */
const SEVERITIES: Readonly<Record<number, string>> = { 1: "error", 2: "warning", 3: "information", 4: "hint" };

// --- Kolumny ---
/** Kolumna od 1 (znaki) → przesunięcie LSP od 0 w jednostkach UTF-16. */
function toLspColumn(text: string, column: number): number {
  return Array.from(text).slice(0, Math.max(column - 1, 0)).join("").length;
}

/** Przesunięcie LSP (UTF-16) od 0 → kolumna od 1 w znakach; poza wierszem daje długość + 1. */
function fromLspColumn(text: string, units: number): number {
  let count = 0;
  let index = 0;
  for (const char of text) {
    if (count >= units) return index + 1;
    count += char.length;
    index += 1;
  }
  return index + 1;
}

/** Wiersz pliku (od 1); plik chroniony, nieczytelny albo wiersz poza zakresem dają pusty napis. */
function lineOf(filePath: string, number: number, context: LocalContext): string {
  if (isProtected(filePath, context.cwd, context.env)) return "";
  const text = readText(filePath, context) ?? "";
  const lines = text.split(/\r\n|\r|\n/);
  return number >= 1 && number <= lines.length ? lines[number - 1]! : "";
}

/** Punkt zakresu (`start` albo `end`) jako wiersz i kolumna od 1. */
function position(range: Message, key: string, filePath: string, context: LocalContext): [number, number] {
  const point = (range[key] ?? {}) as Message;
  const number = Number(point["line"] ?? 0) + 1;
  return [number, fromLspColumn(lineOf(filePath, number, context), Number(point["character"] ?? 0))];
}

// --- Lokalizacje, hover, symbole, diagnostyka ---
/**
 * `Location`, `Location[]` i `LocationLink[]` → lista pozycji; wpisy niebędące obiektami i pliki
 * chronione są pomijane; `null` daje pustą listę.
 */
function normalizeLocations(result: unknown, context: LocalContext): Location[] {
  if (!result) return [];
  const items = Array.isArray(result) ? result : [result];
  const found: Location[] = [];
  for (const item of items) {
    if (item === null || typeof item !== "object") continue;
    const record = item as Message;
    const uri = String(record["targetUri"] ?? record["uri"] ?? "");
    const range = (record["targetSelectionRange"] ?? record["range"] ?? {}) as Message;
    const filePath = uriToPath(uri);
    if (isProtected(filePath, context.cwd, context.env)) continue;
    const [line, column] = position(range, "start", filePath, context);
    const [endLine, endColumn] = position(range, "end", filePath, context);
    found.push({ path: filePath, line, column, end_line: endLine, end_column: endColumn, text: lineOf(filePath, line, context).trim().slice(0, context.settings.TEXT_PREVIEW_CHARS) });
  }
  return found;
}

/** Hover (`MarkupContent`, `MarkedString` albo lista) → zwykły tekst; puste fragmenty pomijane. */
function hoverText(result: unknown): string {
  const contents = result !== null && typeof result === "object" ? (result as Message)["contents"] : null;
  const flatten = (value: unknown): string[] => {
    if (typeof value === "string") return [value];
    if (Array.isArray(value)) return value.flatMap(flatten);
    if (value !== null && typeof value === "object") return [String((value as Message)["value"] ?? "")];
    return [];
  };
  return flatten(contents)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join("\n\n");
}

/**
 * `DocumentSymbol[]` (hierarchia) albo `SymbolInformation[]`/`WorkspaceSymbol[]` → płaska lista
 * symboli z kontenerem `A.B`; symbole z plików chronionych są pomijane.
 */
function normalizeSymbols(result: unknown, filePath: string, context: LocalContext): CodeSymbol[] {
  const found: CodeSymbol[] = [];
  const walk = (items: unknown[], container: string): void => {
    for (const item of items) {
      if (item === null || typeof item !== "object") continue;
      const record = item as Message;
      const kind = SYMBOL_KINDS[Number(record["kind"] ?? 0)] ?? "variable";
      const name = String(record["name"] ?? "");
      if ("location" in record || (!("selectionRange" in record) && !("range" in record))) {
        const location = (record["location"] ?? {}) as Message;
        const itemPath = uriToPath(String(location["uri"] ?? "")) || filePath;
        if (isProtected(itemPath, context.cwd, context.env)) continue;
        const range = (location["range"] ?? {}) as Message;
        const [line] = position(range, "start", itemPath, context);
        const [endLine] = position(range, "end", itemPath, context);
        found.push(makeSymbol(name, kind, itemPath, line, endLine, String(record["containerName"] ?? "")));
        continue;
      }
      const range = (record["selectionRange"] ?? record["range"] ?? {}) as Message;
      const [line] = position(range, "start", filePath, context);
      const [endLine] = position((record["range"] ?? range) as Message, "end", filePath, context);
      found.push(makeSymbol(name, kind, filePath, line, endLine, container, String(record["detail"] ?? "")));
      const children = Array.isArray(record["children"]) ? (record["children"] as unknown[]) : [];
      walk(children, container ? container + "." + name : name);
    }
  };
  walk(Array.isArray(result) ? result : [], "");
  return found;
}

/** Diagnostyka protokołu → pozycje z wagą nazwaną, komunikatem przyciętym i kodem jako napisem. */
function normalizeDiagnostics(items: readonly Message[], filePath: string, context: LocalContext): Diagnostic[] {
  return items.map((item) => {
    const [line, column] = position((item["range"] ?? {}) as Message, "start", filePath, context);
    const code = item["code"];
    const severity = Number(item["severity"] ?? 1) || 1;
    return {
      line,
      column,
      severity: SEVERITIES[severity] ?? "error",
      message: String(item["message"] ?? "").trim().slice(0, context.settings.MESSAGE_MAX_CHARS),
      source: String(item["source"] ?? ""),
      code: code === undefined || code === null || code === "" ? "" : String(code),
    };
  });
}

export { SYMBOL_KINDS, SEVERITIES, toLspColumn, fromLspColumn, lineOf, normalizeLocations, hoverText, normalizeSymbols, normalizeDiagnostics };
export type { Location, Diagnostic };
