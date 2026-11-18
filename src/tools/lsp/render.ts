// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł prezentacji wyników podsystemu lsp. Odpowiada za ścieżki względne wobec korzenia, skrót
// trafień, tekst zapasowy wiersz po wierszu oraz węzły widoku (tabela, panel, ostrzeżenie).

import * as path from "node:path";
import { markdown, panel, table } from "../../view/index.ts";
import type { TableCell, TableColumn, ViewNode } from "../../view/index.ts";

// --- Pozycje wyniku ---
/** Dowolna pozycja wyniku: lokalizacja, symbol albo diagnostyka; pola rozpoznawane po obecności. */
type Item = Record<string, unknown>;

/** Skrót trafień dla danych wyniku: liczba i pierwsze pozycje `plik:wiersz`. */
interface Hits {
  count: number;
  first: string[];
}

/** Ścieżka względna wobec `root`, gdy leży pod nim; inaczej bez zmian. */
function relative(filePath: string, root: string): string {
  const normalizedRoot = root.replace(/\/+$/, "") || "/";
  if (filePath === normalizedRoot || filePath.startsWith(normalizedRoot + "/") || normalizedRoot === "/") return path.relative(root, filePath) || ".";
  return filePath;
}

/** Skrót trafień: liczba pozycji i pierwsze `previewFirst` jako `plik:wiersz`. */
function hits(items: readonly Item[], root: string, previewFirst: number): Hits {
  const first = items
    .slice(0, previewFirst)
    .filter((item) => typeof item["path"] === "string" && item["path"])
    .map((item) => relative(String(item["path"]), root) + ":" + String(item["line"] ?? 1));
  return { count: items.length, first };
}

/** Miejsce pozycji: `plik:wiersz` albo sam wiersz, gdy pozycja nie ma pliku. */
function place(item: Item, root: string): string {
  return typeof item["path"] === "string" && item["path"] ? relative(String(item["path"]), root) + ":" + String(item["line"] ?? 1) : String(item["line"] ?? 1);
}

/** Jeden wiersz tekstu dla pozycji: symbol, diagnostyka albo lokalizacja. */
function renderItem(item: Item, root: string): string {
  if ("name" in item) {
    const container = item["container"] ? " (" + String(item["container"]) + ")" : "";
    return place(item, root) + " " + String(item["kind"]) + " " + String(item["name"]) + container;
  }
  if ("severity" in item) {
    const code = item["code"] ? " [" + String(item["code"]) + "]" : "";
    return String(item["line"]) + ":" + String(item["column"]) + " " + String(item["severity"]) + " " + String(item["message"]) + code;
  }
  return (place(item, root) + ":" + String(item["column"] ?? 1) + " " + String(item["text"] ?? "")).trimEnd();
}

/** Tekst zapasowy: jedna pozycja na wiersz. */
function renderItems(items: readonly Item[], root: string): string {
  return items.map((item) => renderItem(item, root)).join("\n");
}

// --- Widok ---
/** Kolumny tabeli zależne od rodzaju pozycji. */
function columnsFor(items: readonly Item[]): TableColumn[] {
  const first = items[0] ?? {};
  if ("name" in first) return [{ key: "path", label: "File" }, { key: "line", label: "Line", align: "right" }, { key: "kind", label: "Kind" }, { key: "name", label: "Name" }, { key: "container", label: "Container" }];
  if ("severity" in first) return [{ key: "line", label: "Line", align: "right" }, { key: "column", label: "Column", align: "right" }, { key: "severity", label: "Severity" }, { key: "message", label: "Message" }, { key: "code", label: "Code" }];
  return [{ key: "path", label: "File" }, { key: "line", label: "Line", align: "right" }, { key: "column", label: "Column", align: "right" }, { key: "text", label: "Text" }];
}

/** Komórka tabeli z pola pozycji; ścieżki są skracane wobec korzenia. */
function cell(item: Item, key: string, root: string): TableCell {
  const value = item[key];
  if (key === "path") return relative(String(value ?? ""), root);
  if (key === "severity") return { text: String(value ?? ""), severity: value === "error" ? "error" : value === "warning" ? "warning" : "info" };
  if (typeof value === "number") return value;
  return String(value ?? "");
}

/** Tabela pozycji wyniku. */
function itemsTable(items: readonly Item[], root: string): ViewNode {
  const columns = columnsFor(items);
  return table(columns, items.map((item) => columns.map((column) => cell(item, column.key, root))));
}

/** Panel wyniku z tabelą (albo panelem hover) i opcjonalnym ostrzeżeniem. */
function resultView(title: string, summary: string, body: ViewNode | null, warning: string): ViewNode {
  const children: ViewNode[] = body === null ? [] : [body];
  if (warning) children.push({ ...markdown("warning: " + warning), severity: "warning" });
  return { ...panel(title, summary), children };
}

export { relative, hits, renderItem, renderItems, itemsTable, resultView };
export type { Item, Hits };
