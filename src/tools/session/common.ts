// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wspólnych elementów wyniku podsystemu session. Odpowiada za pola wspólne schematu
// (verbosity, format, unchanged_since), odpowiedź „bez zmian”, filtr `fields` i odnośniki
// do plików.

import { pathToFileURL } from "node:url";
import { keyValue, panel, viewModel } from "../../view/index.ts";
import type { ViewNode } from "../../view/index.ts";
import type { JsonSchemaProperty, ToolResult } from "../tool.ts";
import { argumentError } from "./arguments.ts";
import { isUnchanged } from "./guard.ts";
import { isFile } from "./summary.ts";

// --- Pola wspólne schematu ---
/** Poziomy szczegółowości wyniku. */
const VERBOSITIES = ["quiet", "normal", "verbose"] as const;
/** Formaty tekstu wyniku. */
const FORMATS = ["text", "json", "markdown", "compact"] as const;

/** Właściwości schematu wspólne dla narzędzi podsystemu: verbosity, format, unchanged_since. */
function commonProperties(): Record<string, JsonSchemaProperty> {
  return {
    verbosity: { type: "string", enum: VERBOSITIES, description: "Result verbosity: quiet, normal or verbose. Default normal." },
    format: { type: "string", enum: FORMATS, description: "Result text format: text, json, markdown or compact. Default text." },
    unchanged_since: { type: "string", description: "Etag of the previous result; a matching etag returns only a confirmation of no change. Default none." },
  };
}

// --- Odnośniki do plików ---
/** Odnośnik do pliku wyniku: adres `file://`, ścieżka, opis i typ MIME. */
interface FileLink {
  uri: string;
  path: string;
  description: string;
  mimeType: string;
}

/** Odnośnik do istniejącego pliku albo `undefined`, gdy pliku nie ma. */
function fileLink(path: string, description: string, mimeType: string): FileLink | undefined {
  return isFile(path) ? { uri: pathToFileURL(path).href, path, description, mimeType } : undefined;
}

// --- Odpowiedź „bez zmian” i filtr pól ---
/**
 * Wynik potwierdzający brak zmian, gdy `unchanged_since` zgadza się z etagiem; `undefined`, gdy
 * treść trzeba zwrócić w całości. Odpowiedź nie niesie odnośników ani danych poza etagiem.
 */
function unchangedResult(unchangedSince: unknown, etagValue: string, title: string): ToolResult | undefined {
  if (!isUnchanged(unchangedSince, etagValue)) return undefined;
  return {
    view: viewModel(panel(title, "= " + etagValue)),
    data: { etag: etagValue, unchanged: true },
    text: "= " + etagValue,
  };
}

/**
 * Ogranicza dane do pól z listy (`pole` albo `pole.podpole`); nieznane pole najwyższego poziomu
 * to błąd `invalid_argument`. Pusta lista zwraca dane bez zmian.
 */
function selectFields(data: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  if (fields.length === 0) return data;
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const [head, ...rest] = field.split(".");
    if (head === undefined || !(head in data)) throw argumentError("Unknown field in fields: " + JSON.stringify(field) + ".", "Available fields: " + Object.keys(data).join(", ") + ".");
    let value: unknown = data[head];
    for (const part of rest) value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[part] : undefined;
    if (rest.length === 0) result[head] = value;
    else result[field] = value;
  }
  return result;
}

/** Tekst dla danych po filtrze `fields`: jeden wiersz `pole=<json>` na pole. */
function fieldsText(data: Record<string, unknown>): string {
  return Object.entries(data)
    .map(([key, value]) => key + "=" + JSON.stringify(value))
    .join("\n");
}

/** Węzeł listy par z odnośników (pusta lista daje `undefined`). */
function linksNode(links: FileLink[]): ViewNode | undefined {
  return links.length === 0 ? undefined : { ...keyValue(links.map((link) => ({ key: link.description, value: link.uri }))), title: "Links" };
}

export { VERBOSITIES, FORMATS, commonProperties, fileLink, unchangedResult, selectFields, fieldsText, linksNode };
export type { FileLink };
