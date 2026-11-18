// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wspólny narzędzi podsystemu files. Odpowiada za kontekst wywołania (ustawienia, rejestr
// odczytów, pamięć kursorów), pomocniki argumentów o semantyce pierwowzoru, kontrolę istnienia
// ścieżek, składanie wyniku z etagiem i liniami sterującymi oraz typowe węzły widoku.

import { existsSync, lstatSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { keyValue, log, panel, table, viewModel, withActions } from "../../view/index.ts";
import type { KeyValueEntry, TableCell, ViewAction, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { EnvSource } from "../../config/index.ts";
import type { ToolContext, ToolResult } from "../tool.ts";
import { checkPath, isProtected } from "./guard.ts";
import { SnapshotStore, etag, isUnchanged } from "./paging.ts";
import { readFilesSettings } from "./settings.ts";
import type { FilesSettings } from "./settings.ts";
import { ReadRegistry } from "./state.ts";

// --- Kontekst wywołania ---
/** Wspólna pamięć kursorów procesu; limity są odświeżane przy każdym wywołaniu. */
const SNAPSHOTS = new SnapshotStore(300, 32);

/**
 * Stan jednego wywołania narzędzia plikowego: przekazane środowisko, ustawienia, rejestr
 * odczytów, sesja i zegar.
 */
interface FilesRun {
  ctx: ToolContext;
  env: EnvSource;
  settings: FilesSettings;
  registry: ReadRegistry;
  snapshots: SnapshotStore;
  session: string;
  cwd: string;
}

/** Przygotowuje kontekst wywołania z kontekstu narzędzia i jego przekazanego środowiska. */
function prepare(ctx: ToolContext): FilesRun {
  const env = ctx.env;
  const settings = readFilesSettings(env);
  SNAPSHOTS.configure(settings.CURSOR_TTL_S, settings.CURSOR_MAX);
  return { ctx, env, settings, registry: new ReadRegistry(settings, ctx.session.id, () => ctx.clock.now(), env), snapshots: SNAPSHOTS, session: ctx.session.id, cwd: ctx.cwd };
}

/** Kontrola polityki ścieżki w kontekście wywołania; zwraca ścieżkę rozwiązaną. */
function guarded(run: FilesRun, path: unknown): string {
  return checkPath(path, run.settings, run.cwd, run.env);
}

/** Czy ścieżka jest chroniona w kontekście wywołania. */
function protectedIn(run: FilesRun, path: string): boolean {
  return isProtected(path, run.settings, run.cwd, run.env);
}

/**
 * Wymaga istnienia ścieżki (`not_found`) i opcjonalnie tego, by była katalogiem
 * (`invalid_argument`).
 */
function requireExists(real: string, original: string, directory = false): void {
  let exists = false;
  try {
    lstatSync(real);
    exists = true;
  } catch {
    exists = existsSync(real);
  }
  if (!exists) {
    const parent = dirname(real) || "/";
    throw new ToolError("not_found", "path " + original + " does not exist.", 'Check the name: SearchFile pattern="*" path="' + parent + '".');
  }
  if (directory) {
    let isDir = false;
    try {
      isDir = statSync(real).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) throw new ToolError("invalid_argument", "path " + original + " is not a directory.", "Point the path field at a directory.");
  }
}

// --- Pomocniki argumentów o semantyce pierwowzoru ---
/** Błąd argumentu: kod `invalid_argument` z pełnym zdaniem. */
function argumentError(message: string, hint = ""): ToolError {
  return new ToolError("invalid_argument", message, hint);
}

/** Napis przycięty; pusty albo brak daje `""` (albo błąd, gdy wymagany); długość w granicach. */
function textArgument(arg: Record<string, unknown>, name: string, required = false, low = 1, high = 100000): string {
  const value = arg[name];
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "" && !required)) {
    if (required) throw argumentError("field " + name + " is required.");
    return "";
  }
  if (typeof value !== "string") throw argumentError("field " + name + " must be a string.");
  const trimmed = value.trim();
  if (trimmed.length < low || trimmed.length > high) throw argumentError("field " + name + " must have between " + low + " and " + high + " characters; " + trimmed.length + " given.");
  return trimmed;
}

/** Liczba całkowita (napis z cyframi akceptowany) w zakresie; brak daje wartość domyślną. */
function integerArgument(arg: Record<string, unknown>, name: string, fallback: number, low: number, high: number): number {
  let value = arg[name] ?? fallback;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
  if (typeof value !== "number" || !Number.isInteger(value)) throw argumentError("field " + name + " must be an integer from " + low + " to " + high + ".");
  if (value < low || value > high) throw argumentError("field " + name + " must be within the range " + low + " to " + high + "; " + value + " given.");
  return value;
}

/** Liczba całkowita albo `undefined`, gdy pole pominięte. */
function optionalInteger(arg: Record<string, unknown>, name: string, low: number, high: number): number | undefined {
  return arg[name] === undefined || arg[name] === null ? undefined : integerArgument(arg, name, 0, low, high);
}

/** Wartość logiczna (także napisy `true`/`false`); brak daje wartość domyślną. */
function booleanArgument(arg: Record<string, unknown>, name: string, fallback: boolean): boolean {
  const value = arg[name] ?? fallback;
  if (typeof value === "string" && ["true", "false"].includes(value.trim().toLowerCase())) return value.trim().toLowerCase() === "true";
  if (typeof value !== "boolean") throw argumentError("field " + name + " must be true or false.");
  return value;
}

/** Wartość logiczna albo `undefined`, gdy pole pominięte. */
function optionalBoolean(arg: Record<string, unknown>, name: string): boolean | undefined {
  return arg[name] === undefined || arg[name] === null ? undefined : booleanArgument(arg, name, false);
}

/** Wartość z listy; brak i pusty napis dają wartość domyślną. */
function choiceArgument(arg: Record<string, unknown>, name: string, allowed: readonly string[], fallback = ""): string {
  const value = arg[name];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value)) throw argumentError("field " + name + " accepts only the values: " + allowed.join(", ") + "; " + JSON.stringify(value) + " given.");
  return value;
}

/** Lista niepustych napisów o ograniczonej długości; brak daje pustą listę. */
function stringList(value: unknown, name: string, maximum: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim() !== "")) throw argumentError("field " + name + " must be a list of non-empty strings.");
  if (value.length > maximum) throw argumentError("field " + name + " accepts at most " + maximum + " elements; " + value.length + " given.");
  return (value as string[]).map((item) => item.trim());
}

/** Obiekt {ścieżka: początek sha256}; inny kształt to błąd argumentu. */
function hashMap(value: unknown, name: string): Record<string, string> {
  const record = value ?? {};
  if (typeof record !== "object" || record === null || Array.isArray(record) || !Object.entries(record).every(([k, v]) => typeof k === "string" && typeof v === "string"))
    throw argumentError("field " + name + " must be an object {path: sha256 prefix}.");
  return record as Record<string, string>;
}

/** Przycina tekst do `limit` znaków ze znakiem wielokropka. */
function clip(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, Math.max(0, limit - 1)) + "…";
}

// --- Składanie wyniku ---
/** Odnośnik do pliku wyniku: ścieżka i opis; w widoku staje się akcją węzła. */
interface ResultLink {
  path: string;
  description: string;
}

/** Części wyniku narzędzia przed złożeniem. */
interface ResultParts {
  text: string;
  control?: string[];
  data: Record<string, unknown>;
  view: ViewNode;
  etagLine?: boolean;
  etagSource?: string;
  isError?: boolean;
  links?: ResultLink[];
  unchangedSince?: unknown;
  blocks?: ViewNode[];
}

/** Zamienia odnośniki na akcje węzła widoku. */
function linkActions(links: ResultLink[]): ViewAction[] {
  return links.map((link, index) => ({ id: "link-" + index, label: link.description !== "" ? link.description : link.path, intent: "neutral", args: { path: link.path } }));
}

/**
 * Składa wynik: etag z treści (albo źródła etagu), odpowiedź `= <etag>` dla `unchanged_since`,
 * pierwszy wiersz `@ etag=…` (gdy żądany), linie sterujące po treści, odnośniki jako akcje węzła.
 */
function buildResult(run: FilesRun, parts: ResultParts): ToolResult {
  const tag = etag(parts.etagSource ?? parts.text, run.settings.ETAG_LEN);
  const data: Record<string, unknown> = { ...parts.data, etag: tag };
  if (parts.unchangedSince !== undefined && isUnchanged(parts.unchangedSince, tag)) {
    const text = "= " + tag;
    return { view: viewModel(panel("unchanged", text)), data: { ...data, unchanged: true }, text };
  }
  const lines = [...(parts.etagLine === true ? ["@ etag=" + tag] : []), ...(parts.text !== "" ? [parts.text] : []), ...(parts.control ?? [])];
  const root = parts.links !== undefined && parts.links.length > 0 ? withActions(parts.view, linkActions(parts.links)) : parts.view;
  if (parts.blocks !== undefined && parts.blocks.length > 0) root.children = [...(root.children ?? []), ...parts.blocks];
  if (parts.links !== undefined && parts.links.length > 0) data["links"] = parts.links;
  if (parts.control !== undefined && parts.control.length > 0) data["control"] = parts.control;
  const result: ToolResult = { view: viewModel(root), data, text: lines.join("\n") };
  if (parts.isError === true) result.isError = true;
  return result;
}

// --- Typowe węzły widoku ---
/** Panel z logiem wierszy i opcjonalnymi metadanymi klucz–wartość. */
function linesView(title: string, lines: string[], meta: KeyValueEntry[] = []): ViewNode {
  const node = panel(title);
  node.children = meta.length > 0 ? [log(lines), keyValue(meta)] : [log(lines)];
  return node;
}

/** Tabela z wierszami rozdzielonymi tabulatorem; pierwsza kolumna to ścieżka. */
function tabRowsTable(title: string, columns: string[], rows: string[]): ViewNode {
  const cells: TableCell[][] = rows.map((row) => {
    const parts = row.split("\t");
    return columns.map((_, index) => parts[index] ?? "");
  });
  const node = table(columns.map((key) => ({ key, label: key })), cells);
  node.title = title;
  return node;
}

/** Pary klucz–wartość z rekordu danych (wartości skalarne, puste pomijane). */
function metaEntries(data: Record<string, unknown>, keys: string[]): KeyValueEntry[] {
  const entries: KeyValueEntry[] = [];
  for (const key of keys) {
    const value = data[key];
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    if (typeof value === "object") continue;
    entries.push({ key, value: String(value) });
  }
  return entries;
}

/** Wiersz `klucz=wartość` z pól skalarnych niepustych (wartość w cudzysłowie, gdy ma spację). */
function renderPairs(data: Record<string, unknown>, order: string[]): string {
  const value = (item: unknown): string => {
    if (typeof item === "boolean") return item ? "1" : "0";
    const text = String(item);
    return text === "" || /[\s="]/.test(text) ? '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"' : text;
  };
  return order.filter((key) => data[key] !== undefined && data[key] !== null && data[key] !== "" && ["string", "number", "boolean"].includes(typeof data[key])).map((key) => key + "=" + value(data[key])).join(" ");
}

export {
  SNAPSHOTS, argumentError, booleanArgument, buildResult, choiceArgument, clip, guarded, hashMap, integerArgument, linesView, metaEntries,
  optionalBoolean, optionalInteger, prepare, protectedIn, renderPairs, requireExists, stringList, tabRowsTable, textArgument,
};
export type { FilesRun, ResultLink, ResultParts };
