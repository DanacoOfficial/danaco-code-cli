// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/files/write/notebook-model.ts
// Responsibility:   moduł dostarcza model notebooka oraz operacje na jego komórkach dla narzędzia edycji notebooka. Rozbiera plik z zachowaniem dosłownego zapisu komórek i stylu pliku, wykonuje operacje zamiany, wstawiania, usuwania, przenoszenia, kopiowania, czyszczenia wyjść, zamiany w źródłach i porządkowania, zapisuje model z powrotem do pliku oraz udostępnia eksport do skryptu albo dokumentu i kontrolę spójności identyfikatorów i nazw.
// Dependencies:     moduł `node:crypto`, klasa błędu z sektora rdzenia narzędzi oraz funkcje analizy i zmiany tekstu z programu bezpieczeństwa.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomBytes } from "node:crypto";
import { ToolError } from "../../core/index.ts";
import { detectEol, findOccurrences, outline, replaceAware, splitLines, toEol } from "../../safety/index.ts";
import type { Eol } from "../../safety/index.ts";

/** To komórka notebooka w formacie nbformat 4: rodzaj, treść źródłowa, metadane, identyfikator oraz wyniki wykonania. */
interface Cell {
  cell_type: string;
  source: string | string[];
  metadata?: Record<string, unknown>;
  id?: string;
  outputs?: Record<string, unknown>[];
  execution_count?: number | null;
  [key: string]: unknown;
}

/** To dane notebooka w formacie nbformat 4: wykaz komórek oraz numery wersji formatu. */
interface NotebookData {
  cells: Cell[];
  nbformat: number;
  nbformat_minor: number;
  [key: string]: unknown;
}

/** Notebook z zapamiętanym tekstem źródłowym komórek: komórka nietknięta wraca do pliku znak w znak. */
interface Notebook {
  data: NotebookData;
  text: string;
  eol: Eol;
  unit: string;
  cellIndent: string;
  /** Zakres znaków wykazu komórek w tekście pliku: od pierwszej do końca ostatniej; `null`, gdy plik nie ma komórek. */
  span: [number, number] | null;
  raw: WeakMap<Cell, string>;
  /** Tekst komórki z pliku; pozostaje po zmianie komórki i wyznacza układ jej zapisu. */
  origin: WeakMap<Cell, string>;
  /** Wszystkie komórki pliku zapisane w jednym wierszu; nowa komórka przyjmuje ten układ. */
  compact: boolean;
  /** To separatory zapisu zwartego w pliku: między elementami i między kluczem a wartością. */
  separators: [string, string];
}

/** Operacja na komórkach; `substitute` zamienia tekst w źródłach wielu komórek. */
interface CellOp {
  action: "replace" | "insert" | "delete" | "move" | "copy" | "clear_outputs" | "substitute" | "normalize";
  cell_id?: string;
  index?: number;
  new_index?: number;
  cell_type?: string;
  source?: string;
  find?: string;
  reset_outputs?: boolean;
  whole_identifier?: boolean;
  /** Identyfikator nadany nowej komórce przy podglądzie; wykonanie planu używa tej samej wartości. */
  new_id?: string;
}

interface OpEffect {
  action: CellOp["action"];
  /** To opis komórek objętych operacją według stanu sprzed operacji. */
  cells: string[];
  /** To numery komórek objętych operacją w chwili jej wykonania. */
  positions: number[];
  sourceLines: number;
  /** To nazwy zdefiniowane w usuniętych komórkach kodu. */
  removedNames: string[];
  changed: number;
}

/** To dozwolone rodzaje komórek notebooka: kod, Markdown oraz treść surowa. */
const CELL_TYPES: readonly string[] = ["code", "markdown", "raw"];
const CELL_ID = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_HEAD = /^"(?:[^"\\]|\\.)*"\s*:\s*/;
const DEFINITION = /^(?:async\s+def|def|class)\s+([A-Za-z_]\w*)|^([A-Za-z_]\w*)\s*(?::[^=\n]+)?=(?!=)/gm;

function fail(message: string, hint = ""): ToolError {
  return new ToolError("invalid_notebook", message, hint);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkShape(parsed: unknown): NotebookData {
  if (!isRecord(parsed) || !Array.isArray(parsed["cells"])) throw fail("Plik nie jest notebookiem: brak listy cells.");
  if (parsed["nbformat"] !== 4) throw fail("Obsługiwany jest wyłącznie nbformat 4 (plik: " + String(parsed["nbformat"]) + ").");
  parsed["cells"].forEach((cell, index) => {
    if (!isRecord(cell) || typeof cell["cell_type"] !== "string" || !(typeof cell["source"] === "string" || Array.isArray(cell["source"]))) throw fail("Komórka " + String(index) + " nie ma pól cell_type i source.");
  });
  return parsed as NotebookData;
}

/** Rozbiera tekst notebooka i zapamiętuje dosłowny tekst każdej komórki oraz styl zapisu pliku. */
function parseNotebook(path: string, text: string): Notebook {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (failure) {
    throw fail("Plik nie jest poprawnym JSON: " + (failure as Error).message + ".");
  }
  const data = checkShape(parsed);
  const items = outline(path.endsWith(".ipynb") ? path : path + ".ipynb", text).filter((element) => /^cells\[\d+\]$/.test(element.path));
  const raw = new WeakMap<Cell, string>();
  const origin = new WeakMap<Cell, string>();
  const complete = items.length === data.cells.length;
  if (complete) {
    data.cells.forEach((cell, index) => {
      const source = text.slice(items[index]?.start, items[index]?.end);
      raw.set(cell, source);
      origin.set(cell, source);
    });
  }
  const first = items[0];
  const last = items[items.length - 1];
  const unit = /^\{\r?\n([ \t]+)"/.exec(text)?.[1] ?? (text.includes("\n") ? " " : "");
  const cellIndent = first === undefined ? unit + unit : text.slice(text.lastIndexOf("\n", first.start - 1) + 1, first.start);
  const span: [number, number] | null = complete && first !== undefined && last !== undefined ? [first.start, last.end] : null;
  const compact = complete && items.length > 0 && items.every((item) => !text.slice(item.start, item.end).includes("\n"));
  return { data, text, eol: detectEol(text), unit, cellIndent: cellIndent.trim() === "" ? cellIndent : unit + unit, span, raw, origin, compact, separators: separatorsOf(text) };
}

/** Separatory zapisu zwartego wykryte w tekście pliku; brak wzoru daje separatory bez spacji. */
function separatorsOf(text: string): [string, string] {
  const comma = /,( *)"/.exec(text)?.[1] ?? "";
  const colon = /"( *):( *)/.exec(text);
  return ["," + comma, (colon?.[1] ?? "") + ":" + (colon?.[2] ?? "")];
}

/** To zapis zwarty w jednym wierszu z separatorami pliku (na przykład `", "` i `": "` modułu json Pythona). */
function compactJson(value: unknown, separators: readonly [string, string]): string {
  if (Array.isArray(value)) return "[" + value.map((item) => compactJson(item, separators)).join(separators[0]) + "]";
  if (!isRecord(value)) return JSON.stringify(value) ?? "null";
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  return "{" + entries.map(([key, item]) => JSON.stringify(key) + separators[1] + compactJson(item, separators)).join(separators[0]) + "}";
}

/** Zapis wartości pola w układzie komórki: wielowierszowy, gdy pole zaczyna własny wiersz, w pozostałych przypadkach zwarty. */
function valueText(notebook: Notebook, origin: string, keyStart: number, value: unknown): string {
  const lineStart = origin.lastIndexOf("\n", keyStart - 1) + 1;
  const lead = origin.slice(lineStart, keyStart);
  if (lineStart === 0 || lead.trim() !== "" || notebook.unit === "") return compactJson(value, notebook.separators);
  return toEol(JSON.stringify(value, null, notebook.unit).split("\n").join("\n" + lead), notebook.eol);
}

/**
 * Tekst zmienionej komórki na podstawie tekstu z pliku: pola bez zmiany wartości wracają znak w znak, pola zmienione
 * dostają nową wartość w zastanym układzie. Zmiana zestawu pól zwraca `null`.
 */
function patchedText(notebook: Notebook, origin: string, cell: Cell): string | null {
  const before = JSON.parse(origin) as Record<string, unknown>;
  const names = Object.keys(cell);
  const keys = outline("cell.json", origin).filter((element) => element.kind === "key" && element.depth === 0);
  if (names.length !== Object.keys(before).length || keys.length !== names.length || keys.some((key) => !names.includes(key.name))) return null;
  let text = origin;
  for (const key of [...keys].sort((a, b) => b.start - a.start)) {
    if (JSON.stringify(cell[key.name]) === JSON.stringify(before[key.name])) continue;
    const head = KEY_HEAD.exec(origin.slice(key.start, key.end));
    if (head === null) return null;
    text = text.slice(0, key.start + head[0].length) + valueText(notebook, origin, key.start, cell[key.name]) + text.slice(key.end);
  }
  return text;
}

function cellText(notebook: Notebook, cell: Cell): string {
  const known = notebook.raw.get(cell);
  if (known !== undefined) return known;
  const origin = notebook.origin.get(cell);
  const patched = origin === undefined ? null : patchedText(notebook, origin, cell);
  if (patched !== null) return patched;
  const compact = notebook.unit === "" || (origin === undefined ? notebook.compact : !origin.includes("\n"));
  const dumped = compact ? compactJson(cell, notebook.separators) : JSON.stringify(cell, null, notebook.unit);
  return toEol(dumped.split("\n").join("\n" + notebook.cellIndent), notebook.eol);
}

/** Zapisuje notebook: komórki nietknięte dosłownie, zmienione w stylu pliku; treść poza wykazem komórek bez zmian. */
function dumpNotebook(notebook: Notebook): string {
  if (notebook.span === null) {
    const whole = JSON.stringify(notebook.data, null, notebook.unit === "" ? 1 : notebook.unit) + (notebook.text.endsWith("\n") || notebook.text === "" ? "\n" : "");
    return toEol(whole, notebook.eol);
  }
  const head = notebook.text.slice(0, notebook.span[0]);
  const tail = notebook.text.slice(notebook.span[1]);
  if (notebook.data.cells.length === 0) return head.trimEnd() + tail.trimStart();
  const joiner = notebook.unit === "" ? "," : "," + notebook.eol + notebook.cellIndent;
  return head + notebook.data.cells.map((cell) => cellText(notebook, cell)).join(joiner) + tail;
}

/**
 * Zwraca treść źródłową komórki jako pojedynczy napis, łącząc wiersze zapisane jako lista.
 *
 * @param cell Komórka notebooka.
 * @returns Treść źródłowa komórki.
 */
function sourceText(cell: Cell): string {
  return Array.isArray(cell.source) ? cell.source.join("") : cell.source;
}

/** Ustawia źródło komórki w zapisie zastanym w pliku (lista wierszy albo napis) i oznacza komórkę jako zmienioną. */
function setSource(notebook: Notebook, cell: Cell, text: string): void {
  cell.source = Array.isArray(cell.source) ? (text.match(/[^\n]*\n|[^\n]+$/g) ?? []) : text;
  notebook.raw.delete(cell);
}

function usesIds(notebook: Notebook): boolean {
  return notebook.data.nbformat_minor >= 5;
}

function freshId(notebook: Notebook): string {
  const taken = new Set(notebook.data.cells.map((cell) => cell.id));
  for (;;) {
    const candidate = randomBytes(4).toString("hex");
    if (!taken.has(candidate)) return candidate;
  }
}

/** To numery komórek bez poprawnego identyfikatora albo z identyfikatorem powtórzonym (dla nbformat_minor od 5). */
function faultyIds(notebook: Notebook): number[] {
  if (!usesIds(notebook)) return [];
  const seen = new Set<string>();
  const faulty: number[] = [];
  notebook.data.cells.forEach((cell, index) => {
    if (typeof cell.id !== "string" || !CELL_ID.test(cell.id) || seen.has(cell.id)) faulty.push(index);
    else seen.add(cell.id);
  });
  return faulty;
}

/** Numer komórki wskazanej identyfikatorem albo numerem; rozbieżność obu wskazań zwraca oba numery. */
function locateCell(notebook: Notebook, op: Pick<CellOp, "cell_id" | "index">): { position: number; conflict: number | null } {
  const cells = notebook.data.cells;
  const byId = op.cell_id === undefined ? -1 : cells.findIndex((cell) => cell.id === op.cell_id);
  if (op.cell_id !== undefined && byId === -1) throw new ToolError("cell_not_found", "Brak komórki o identyfikatorze " + op.cell_id + ".", "Odczytaj notebook (action=read), aby poznać identyfikatory.");
  if (op.index !== undefined && (op.index < 0 || op.index >= cells.length)) throw new ToolError("cell_not_found", "Brak komórki numer " + String(op.index) + " (komórek: " + String(cells.length) + ").");
  if (byId === -1 && op.index === undefined) throw new ToolError("invalid_argument", "Wskaż komórkę przez cell_id albo index.");
  if (byId !== -1 && op.index !== undefined && op.index !== byId) return { position: byId, conflict: op.index };
  return { position: byId !== -1 ? byId : (op.index as number), conflict: null };
}

/**
 * Składa zwięzły opis komórki do wyniku: numer, rodzaj, identyfikator, liczbę wierszy, liczbę wyjść
 * oraz pierwszy niepusty wiersz treści.
 *
 * @param cell Komórka notebooka.
 * @param index Numer komórki w notebooku.
 * @returns Jednowierszowy opis komórki.
 */
function describeCell(cell: Cell, index: number): string {
  const lines = splitLines(sourceText(cell));
  const outputs = cell.outputs?.length ?? 0;
  const head = String(index) + " " + cell.cell_type + (typeof cell.id === "string" ? " id=" + cell.id : "") + " " + String(lines.length) + "L" + (outputs > 0 ? " out:" + String(outputs) : "");
  const first = (lines.find((line) => line.trim() !== "") ?? "").trim().slice(0, 70);
  return first === "" ? head : head + " | " + first;
}

function newCell(notebook: Notebook, type: string, source: string, op: CellOp): Cell {
  const lines = source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const cell: Cell = type === "code" ? { cell_type: type, execution_count: null, metadata: {}, outputs: [], source: lines } : { cell_type: type, metadata: {}, source: lines };
  if (!usesIds(notebook)) return cell;
  const { cell_type, ...rest } = cell;
  op.new_id = op.new_id ?? freshId(notebook);
  return { cell_type, id: op.new_id, ...rest } as Cell;
}

function resetOutputs(notebook: Notebook, cell: Cell): boolean {
  if (cell.cell_type !== "code" || ((cell.outputs?.length ?? 0) === 0 && (cell.execution_count ?? null) === null)) return false;
  cell.outputs = [];
  cell.execution_count = null;
  notebook.raw.delete(cell);
  return true;
}

function convertType(notebook: Notebook, cell: Cell, type: string): void {
  if (cell.cell_type === type) return;
  cell.cell_type = type;
  if (type === "code") {
    cell.outputs = [];
    cell.execution_count = null;
  } else {
    delete cell.outputs;
    delete cell.execution_count;
  }
  notebook.raw.delete(cell);
}

function effect(action: CellOp["action"], cells: string[], positions: number[], sourceLines = 0, changed = cells.length): OpEffect {
  return { action, cells, positions, sourceLines, removedNames: [], changed };
}

function definedNames(cell: Cell): string[] {
  if (cell.cell_type !== "code") return [];
  return [...sourceText(cell).matchAll(DEFINITION)].map((match) => match[1] ?? match[2] ?? "").filter((name) => name !== "");
}

function opReplace(notebook: Notebook, op: CellOp, position: number): OpEffect {
  if (op.source === undefined) throw new ToolError("invalid_argument", "Operacja replace wymaga pola source.");
  const cell = notebook.data.cells[position] as Cell;
  const before = describeCell(cell, position);
  const defined = definedNames(cell);
  setSource(notebook, cell, op.source);
  if (op.cell_type !== undefined) convertType(notebook, cell, op.cell_type);
  if (op.reset_outputs === true) resetOutputs(notebook, cell);
  const result = effect("replace", [before], [position]);
  result.removedNames = lostNames(defined, cell);
  return result;
}

/** Nazwy zdefiniowane w komórce przed zmianą, których po zmianie komórka już nie definiuje. */
function lostNames(defined: readonly string[], cell: Cell): string[] {
  const kept = new Set(definedNames(cell));
  return defined.filter((name) => !kept.has(name));
}

function opInsert(notebook: Notebook, op: CellOp): OpEffect {
  const cells = notebook.data.cells;
  const position = op.cell_id !== undefined ? locateCell(notebook, { cell_id: op.cell_id }).position + 1 : (op.index ?? cells.length);
  if (position < 0 || position > cells.length) throw new ToolError("cell_not_found", "Pozycja wstawienia " + String(position) + " poza zakresem 0–" + String(cells.length) + ".");
  const cell = newCell(notebook, op.cell_type ?? "code", op.source ?? "", op);
  cells.splice(position, 0, cell);
  return effect("insert", [describeCell(cell, position)], [position]);
}

function opDelete(notebook: Notebook, position: number): OpEffect {
  const cell = notebook.data.cells[position] as Cell;
  const result = effect("delete", [describeCell(cell, position)], [position], splitLines(sourceText(cell)).length);
  result.removedNames = definedNames(cell);
  notebook.data.cells.splice(position, 1);
  return result;
}

function opMove(notebook: Notebook, op: CellOp, position: number, copy: boolean): OpEffect {
  const cells = notebook.data.cells;
  const cell = cells[position] as Cell;
  const destination = op.new_index ?? (copy ? position + 1 : undefined);
  if (destination === undefined) throw new ToolError("invalid_argument", "Operacja move wymaga pola new_index.");
  if (destination < 0 || destination > cells.length - (copy ? 0 : 1)) throw new ToolError("cell_not_found", "Pozycja docelowa " + String(destination) + " poza zakresem.");
  if (!copy) {
    cells.splice(position, 1);
    cells.splice(destination, 0, cell);
    return effect("move", [describeCell(cell, position) + " → " + String(destination)], [position]);
  }
  const duplicate = JSON.parse(JSON.stringify(cell)) as Cell;
  const source = notebook.origin.get(cell);
  if (source !== undefined) notebook.origin.set(duplicate, source);
  if (usesIds(notebook)) {
    op.new_id = op.new_id ?? freshId(notebook);
    duplicate.id = op.new_id;
  }
  cells.splice(destination, 0, duplicate);
  return effect("copy", [describeCell(cell, position) + " → " + String(destination)], [position]);
}

function opClear(notebook: Notebook, op: CellOp): OpEffect {
  const cells = notebook.data.cells;
  const chosen = op.cell_id === undefined && op.index === undefined ? cells.map((_cell, index) => index) : [locateCell(notebook, op).position];
  const described: string[] = [];
  const positions: number[] = [];
  for (const index of chosen) {
    const cell = cells[index] as Cell;
    const label = describeCell(cell, index);
    if (!resetOutputs(notebook, cell)) continue;
    described.push(label);
    positions.push(index);
  }
  return effect("clear_outputs", described, positions);
}

/** To zamiana tekstu w źródłach komórek: w kodzie wyłącznie poza komentarzami i napisami, domyślnie cały identyfikator. */
function opSubstitute(notebook: Notebook, op: CellOp): OpEffect {
  if (op.find === undefined || op.find === "" || op.source === undefined) throw new ToolError("invalid_argument", "Zamiana w źródłach wymaga pól find i source.");
  const type = op.cell_type ?? "code";
  const single = op.cell_id === undefined && op.index === undefined ? null : locateCell(notebook, op).position;
  const described: string[] = [];
  const positions: number[] = [];
  const removed: string[] = [];
  let hits = 0;
  notebook.data.cells.forEach((cell, index) => {
    if (cell.cell_type !== type || (single !== null && single !== index)) return;
    const language = type === "code" ? "python" : "text";
    const result = replaceAware(sourceText(cell), { find: op.find as string, replace: op.source as string, language, regions: type === "code" ? ["code"] : ["code", "comment", "string"], wholeIdentifier: op.whole_identifier !== false });
    if (result.count === 0) return;
    described.push(describeCell(cell, index) + " ×" + String(result.count));
    positions.push(index);
    hits += result.count;
    const defined = definedNames(cell);
    setSource(notebook, cell, result.text);
    removed.push(...lostNames(defined, cell));
  });
  const result = effect("substitute", described, positions, 0, hits);
  result.removedNames = removed;
  return result;
}

/** Porządkuje notebook: nadaje brakujące i powtórzone identyfikatory oraz uzupełnia pola wymagane przez nbformat 4. */
function opNormalize(notebook: Notebook): OpEffect {
  const described: string[] = [];
  const positions: number[] = [];
  const faulty = new Set(faultyIds(notebook));
  notebook.data.cells.forEach((cell, index) => {
    const code = cell.cell_type === "code";
    const incomplete = !isRecord(cell.metadata) || (code && (!Array.isArray(cell.outputs) || !("execution_count" in cell))) || (!code && ("outputs" in cell || "execution_count" in cell));
    if (!faulty.has(index) && !incomplete) return;
    described.push(describeCell(cell, index));
    positions.push(index);
    if (faulty.has(index)) cell.id = freshId(notebook);
    if (!isRecord(cell.metadata)) cell.metadata = {};
    if (code) {
      cell.outputs = Array.isArray(cell.outputs) ? cell.outputs : [];
      cell.execution_count = cell.execution_count ?? null;
    } else {
      delete cell.outputs;
      delete cell.execution_count;
    }
    notebook.raw.delete(cell);
  });
  return effect("normalize", described, positions);
}

/** Wykonuje operację na modelu notebooka i zwraca opis skutku; komórki spoza operacji pozostają nietknięte. */
function applyOp(notebook: Notebook, op: CellOp): OpEffect {
  if (op.cell_type !== undefined && !CELL_TYPES.includes(op.cell_type)) throw new ToolError("invalid_argument", "cell_type musi być jednym z: code, markdown, raw.");
  if (op.action === "insert") return opInsert(notebook, op);
  if (op.action === "clear_outputs") return opClear(notebook, op);
  if (op.action === "substitute") return opSubstitute(notebook, op);
  if (op.action === "normalize") return opNormalize(notebook);
  const { position } = locateCell(notebook, op);
  if (op.action === "replace") return opReplace(notebook, op, position);
  if (op.action === "delete") return opDelete(notebook, position);
  return opMove(notebook, op, position, op.action === "copy");
}

/** Komórki kodu, w których pozostały użycia nazw zdefiniowanych w usuniętych komórkach. */
function danglingNames(notebook: Notebook, names: readonly string[]): string[] {
  const rows: string[] = [];
  for (const name of new Set(names)) {
    const users = notebook.data.cells.flatMap((cell, index) => (cell.cell_type === "code" && findOccurrences(sourceText(cell), name, "python").some((hit) => hit.region === "code") ? [index] : []));
    if (users.length > 0) rows.push(name + " — komórki " + users.join(", "));
  }
  return rows;
}

/**
 * Składa zwięzłe podsumowanie pojedynczego wyjścia komórki: rodzaj oraz najważniejsze cechy treści.
 *
 * @param output Pojedyncze wyjście komórki.
 * @returns Jednowierszowe podsumowanie wyjścia.
 */
function outputSummary(output: Record<string, unknown>): string {
  const type = String(output["output_type"]);
  if (type === "stream") return "stream " + String(output["name"]) + " " + String(splitLines(joined(output["text"])).length) + "L";
  if (type === "error") return "error " + String(output["ename"]) + ": " + String(output["evalue"]).slice(0, 80);
  const data = isRecord(output["data"]) ? output["data"] : {};
  const kinds = Object.entries(data).map(([mime, value]) => (mime.startsWith("image/") ? mime + "(" + String(Math.round((joined(value).length * 3) / 4096)) + " KB)" : mime));
  return type + " " + kinds.join(",");
}

function joined(value: unknown): string {
  return Array.isArray(value) ? value.join("") : typeof value === "string" ? value : JSON.stringify(value ?? "");
}

/**
 * Wydobywa tekstową treść pojedynczego wyjścia komórki: strumień, komunikat błędu albo wartość tekstową.
 *
 * @param output Pojedyncze wyjście komórki.
 * @returns Tekstowa treść wyjścia albo jego podsumowanie, gdy brak treści tekstowej.
 */
function outputText(output: Record<string, unknown>): string {
  if (output["output_type"] === "stream") return joined(output["text"]);
  if (output["output_type"] === "error") return String(output["ename"]) + ": " + String(output["evalue"]);
  const data = isRecord(output["data"]) ? output["data"] : {};
  return "text/plain" in data ? joined(data["text/plain"]) : outputSummary(output);
}

/** Wyjście bez danych obrazów: obraz zastępuje znacznik rozmiaru. */
function withoutImages(output: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(output["data"])) return output;
  const data = Object.fromEntries(Object.entries(output["data"]).map(([mime, value]) => [mime, mime.startsWith("image/") ? "[obraz " + String(joined(value).length) + " zn.]" : value]));
  return { ...output, data };
}

/** To eksport notebooka do skryptu Pythona (komórki z nagłówkiem `# %%`) albo do Markdown. */
function exportNotebook(notebook: Notebook, format: "py" | "md"): string {
  const parts = notebook.data.cells.map((cell) => {
    const source = sourceText(cell).replace(/\n+$/, "");
    if (format === "md") return cell.cell_type === "code" ? "```python\n" + source + "\n```" : source;
    if (cell.cell_type === "code") return "# %%\n" + source;
    return "# %% [" + cell.cell_type + "]\n" + source.split("\n").map((line) => ("# " + line).trimEnd()).join("\n");
  });
  return parts.join("\n\n") + "\n";
}

export { CELL_TYPES, applyOp, danglingNames, describeCell, dumpNotebook, exportNotebook, faultyIds, locateCell, outputSummary, outputText, parseNotebook, setSource, sourceText, withoutImages };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
export type { Cell, CellOp, Notebook, OpEffect };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
