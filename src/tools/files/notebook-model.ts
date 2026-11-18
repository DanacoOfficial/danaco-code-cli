// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł modelu notatnika Jupyter (nbformat 4). Odpowiada za walidację struktury, odczyt i zapis
// ze stylem (wcięcie, końcowy znak nowego wiersza, BOM, CRLF), identyfikatory komórek, operacje
// na komórkach (replace, insert, delete, move, copy, clear_outputs, normalize) i render odczytu.

import { clip } from "./common.ts";
import { textLines } from "./diff.ts";
import { detectEol } from "./write-doc.ts";

// --- Typy i walidacja ---
/** Komórka notatnika jako rekord JSON. */
type Cell = Record<string, unknown>;

/** Notatnik jako rekord JSON z listą komórek. */
interface Notebook {
  cells: Cell[];
  metadata: Record<string, unknown>;
  nbformat: number;
  nbformat_minor: number;
  [key: string]: unknown;
}

/** Notatnik jest niepoprawny albo operacja nie daje się zastosować. */
class NotebookError extends Error {
  /** Tworzy błąd z komunikatem. */
  constructor(message: string) {
    super(message);
    this.name = "NotebookError";
  }
}

/** Dopuszczalne typy komórek notatnika. */
const CELL_TYPES = ["code", "markdown", "raw"];
/** Wzorzec poprawnego identyfikatora komórki. */
const CELL_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Klucze metadanych komórki usuwane przy normalize. */
const NOISE_CELL_METADATA = ["collapsed", "scrolled", "ExecuteTime", "execution"];

/** Źródło komórki jako jeden tekst. */
function sourceText(cell: Cell): string {
  const source = cell["source"];
  return Array.isArray(source) ? source.join("") : typeof source === "string" ? source : "";
}

/** Dzieli tekst na wiersze z zachowaniem końców (postać listy `source`). */
function splitSource(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+/g) ?? [];
}

/** Problemy struktury jednej komórki. */
function validateCell(position: number, cell: unknown): string[] {
  if (typeof cell !== "object" || cell === null || Array.isArray(cell)) return ["cell " + position + " is not an object"];
  const record = cell as Cell;
  const problems: string[] = [];
  const kind = record["cell_type"];
  const source = record["source"];
  if (typeof kind !== "string" || !CELL_TYPES.includes(kind)) problems.push("cell " + position + ": unknown cell_type");
  if (!(typeof source === "string" || (Array.isArray(source) && source.every((line) => typeof line === "string")))) problems.push("cell " + position + ": source must be a string or a list of strings");
  if (typeof record["metadata"] !== "object" || record["metadata"] === null || Array.isArray(record["metadata"])) problems.push("cell " + position + ": missing metadata");
  if (kind === "code") {
    if (!Array.isArray(record["outputs"])) problems.push("cell " + position + ": missing outputs");
    if (!("execution_count" in record)) problems.push("cell " + position + ": missing execution_count");
  }
  return problems;
}

/** Pozycje komórek bez poprawnego albo z powtórzonym id (nbformat_minor ≥ 5). */
function faultyIdPositions(cells: Cell[], minor: number): number[] {
  if (minor < 5) return [];
  const seen = new Set<string>();
  const faulty: number[] = [];
  cells.forEach((cell, position) => {
    const identifier = cell["id"];
    if (typeof identifier === "string" && CELL_ID.test(identifier) && !seen.has(identifier)) seen.add(identifier);
    else faulty.push(position);
  });
  return faulty;
}

/**
 * Lista problemów struktury nbformat 4 (pusta = poprawny); `checkIds=false` pomija naprawialne id.
 */
function validateNotebook(notebook: unknown, checkIds = true): string[] {
  if (typeof notebook !== "object" || notebook === null || Array.isArray(notebook)) return ["root is not an object"];
  const record = notebook as Record<string, unknown>;
  const problems: string[] = [];
  if (record["nbformat"] !== 4) problems.push("only nbformat 4 is supported");
  if (!Number.isInteger(record["nbformat_minor"])) problems.push("missing nbformat_minor");
  if (typeof record["metadata"] !== "object" || record["metadata"] === null || Array.isArray(record["metadata"])) problems.push("missing metadata");
  const cells = record["cells"];
  if (!Array.isArray(cells)) return [...problems, "missing cells list"];
  cells.forEach((cell, position) => problems.push(...validateCell(position, cell)));
  if (checkIds) for (const position of faultyIdPositions(cells as Cell[], Number.isInteger(record["nbformat_minor"]) ? (record["nbformat_minor"] as number) : 0)) problems.push("cell " + position + ": missing valid or unique id (nbformat_minor >= 5)");
  return problems;
}

// --- Odczyt i zapis ze stylem ---
/** Styl zapisu pliku notatnika odtwarzany przy zapisie. */
interface NotebookFormat {
  indent: number | undefined;
  finalNewline: boolean;
  byteOrderMark: boolean;
  crlf: boolean;
}

/** `[notatnik, styl]`; niepoprawna struktura to `NotebookError`. */
function parseNotebook(raw: Uint8Array): [Notebook, NotebookFormat] {
  let text: string;
  let notebook: unknown;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf ? raw.subarray(3) : raw);
    notebook = JSON.parse(text);
  } catch (failure) {
    throw new NotebookError("file is not valid JSON in utf-8: " + (failure as Error).message);
  }
  const problems = validateNotebook(notebook, false);
  if (problems.length > 0) throw new NotebookError("invalid notebook: " + problems.slice(0, 3).join("; "));
  const found = /\n( +)"/.exec(text);
  const indent = found !== null ? found[1]!.length : text.trim().includes("\n") ? 1 : undefined;
  return [notebook as Notebook, { indent, finalNewline: text.endsWith("\n"), byteOrderMark: raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf, crlf: detectEol(text) === "crlf" }];
}

/** Bajty notatnika w stylu wejściowym. */
function dumpNotebook(notebook: Notebook, style: NotebookFormat): Uint8Array {
  let text = JSON.stringify(notebook, null, style.indent) + (style.finalNewline ? "\n" : "");
  if (style.crlf) text = text.replace(/\n/g, "\r\n");
  return Buffer.concat([style.byteOrderMark ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(text, "utf-8")]);
}

/** Nowy, niepowtarzalny identyfikator komórki (8 znaków szesnastkowych). */
function uniqueCellId(cells: Cell[]): string {
  const used = new Set(cells.map((cell) => cell["id"]));
  for (;;) {
    const candidate = Array.from(crypto.getRandomValues(new Uint8Array(4))).map((byte) => byte.toString(16).padStart(2, "0")).join("");
    if (!used.has(candidate)) return candidate;
  }
}

/** Nadaje nowe id komórkom bez poprawnego albo z powtórzonym id; zwraca liczbę nadanych. */
function assignCellIds(notebook: Notebook): number {
  const faulty = faultyIdPositions(notebook.cells, notebook.nbformat_minor);
  for (const position of faulty) {
    const cell = notebook.cells[position]!;
    const identifier = uniqueCellId(notebook.cells);
    if ("id" in cell) {
      cell["id"] = identifier;
      continue;
    }
    const ordered: Cell = {};
    for (const [key, value] of Object.entries(cell)) {
      if (!("id" in ordered) && key > "id") ordered["id"] = identifier;
      ordered[key] = value;
    }
    if (!("id" in ordered)) ordered["id"] = identifier;
    for (const key of Object.keys(cell)) delete cell[key];
    Object.assign(cell, ordered);
  }
  return faulty.length;
}

// --- Operacje na komórkach ---
/** Nowa komórka danego typu ze źródłem; id tylko dla nbformat_minor ≥ 5. */
function newCell(notebook: Notebook, cellType: string, source: string): Cell {
  const cell: Cell = { cell_type: cellType };
  if (cellType === "code") cell["execution_count"] = null;
  if (notebook.nbformat_minor >= 5) cell["id"] = uniqueCellId(notebook.cells);
  cell["metadata"] = {};
  if (cellType === "code") cell["outputs"] = [];
  cell["source"] = splitSource(source);
  return cell;
}

/** Pozycja komórki z `cell_id` albo `index`; brak, konflikt albo zakres to `NotebookError`. */
function selectCell(cells: Cell[], cellId: unknown, index: unknown): number {
  if (cellId !== undefined && cellId !== null) {
    const position = cells.findIndex((cell) => cell["id"] === cellId);
    if (position < 0) throw new NotebookError("no cell with id " + String(cellId) + ".");
    if (index !== undefined && index !== null && index !== position) throw new NotebookError("cell_id and index point at different cells.");
    return position;
  }
  if (index === undefined || index === null) throw new NotebookError("give cell_id or index (numbered from 0).");
  const number = index as number;
  if (number < 0 || number >= cells.length) throw new NotebookError("index " + number + " out of range: the notebook has " + cells.length + " cells (numbered from 0).");
  return number;
}

/** Zmienia typ komórki i porządkuje pola alfabetycznie. */
function setCellType(cell: Cell, cellType: string): void {
  if (cellType === "code") {
    cell["outputs"] ??= [];
    if (!("execution_count" in cell)) cell["execution_count"] = null;
  } else {
    delete cell["outputs"];
    delete cell["execution_count"];
  }
  cell["cell_type"] = cellType;
  const sorted = Object.fromEntries(Object.entries(cell).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  for (const key of Object.keys(cell)) delete cell[key];
  Object.assign(cell, sorted);
}

/** Czyści wyjścia i numer wykonania komórki code; zwraca, czy coś zmieniono. */
function resetOutputs(cell: Cell): boolean {
  const outputs = cell["outputs"];
  if (cell["cell_type"] !== "code" || ((!Array.isArray(outputs) || outputs.length === 0) && (cell["execution_count"] === null || cell["execution_count"] === undefined))) return false;
  cell["outputs"] = [];
  cell["execution_count"] = null;
  return true;
}

/** Specyfikacja operacji po walidacji. */
interface Spec {
  action: string;
  cell_id?: string;
  index?: number;
  new_index?: number;
  cell_type?: string;
  source?: string;
}

/** Operacja replace: nowe źródło (czyści wyjścia) albo zmiana typu. */
function opReplace(notebook: Notebook, spec: Spec): number[] {
  const position = selectCell(notebook.cells, spec.cell_id, spec.index);
  if (spec.source === undefined && spec.cell_type === undefined) throw new NotebookError("action replace needs the field source or cell_type.");
  const cell = notebook.cells[position]!;
  if (spec.cell_type !== undefined && spec.cell_type !== cell["cell_type"]) setCellType(cell, spec.cell_type);
  if (spec.source !== undefined) {
    cell["source"] = splitSource(spec.source);
    resetOutputs(cell);
  }
  return [position];
}

/** Operacja insert: po komórce `cell_id` albo na pozycji `index` (0…N). */
function opInsert(notebook: Notebook, spec: Spec): number[] {
  if (spec.cell_id !== undefined && spec.index !== undefined) throw new NotebookError("action insert takes cell_id (insert after the cell) or index (position of the new cell), not both.");
  let position = 0;
  if (spec.cell_id !== undefined) position = selectCell(notebook.cells, spec.cell_id, undefined) + 1;
  else if (spec.index !== undefined) {
    position = spec.index;
    if (position < 0 || position > notebook.cells.length) throw new NotebookError("index " + position + " out of the insertion range 0…" + notebook.cells.length + ".");
  }
  notebook.cells.splice(position, 0, newCell(notebook, spec.cell_type ?? "code", spec.source ?? ""));
  return [position];
}

/** Operacja delete. */
function opDelete(notebook: Notebook, spec: Spec): number[] {
  const position = selectCell(notebook.cells, spec.cell_id, spec.index);
  notebook.cells.splice(position, 1);
  return [position];
}

/** Operacja move na `new_index` (0…N−1). */
function opMove(notebook: Notebook, spec: Spec): number[] {
  const position = selectCell(notebook.cells, spec.cell_id, spec.index);
  const target = spec.new_index;
  if (target === undefined || target < 0 || target >= notebook.cells.length) throw new NotebookError("action move needs new_index within 0…" + (notebook.cells.length - 1) + ".");
  const [cell] = notebook.cells.splice(position, 1);
  notebook.cells.splice(target, 0, cell!);
  return [target];
}

/** Operacja copy: kopia po oryginale albo na `new_index` (0…N) z nowym id. */
function opDuplicate(notebook: Notebook, spec: Spec): number[] {
  const position = selectCell(notebook.cells, spec.cell_id, spec.index);
  const duplicate = JSON.parse(JSON.stringify(notebook.cells[position])) as Cell;
  if ("id" in duplicate) duplicate["id"] = uniqueCellId(notebook.cells);
  const target = spec.new_index ?? position + 1;
  if (target < 0 || target > notebook.cells.length) throw new NotebookError("new_index out of range 0…" + notebook.cells.length + ".");
  notebook.cells.splice(target, 0, duplicate);
  return [target];
}

/** Operacja clear_outputs: jedna komórka code albo wszystkie. */
function opClearOutputs(notebook: Notebook, spec: Spec): number[] {
  if (spec.cell_id === undefined && spec.index === undefined) return notebook.cells.map((cell, index) => (resetOutputs(cell) ? index : -1)).filter((index) => index >= 0);
  const position = selectCell(notebook.cells, spec.cell_id, spec.index);
  if (notebook.cells[position]!["cell_type"] !== "code") throw new NotebookError("only code cells have outputs.");
  resetOutputs(notebook.cells[position]!);
  return [position];
}

/** Operacja normalize: wyjścia, numery wykonania, szum metadanych i `widgets`. */
function opNormalize(notebook: Notebook): number[] {
  const changed: number[] = [];
  notebook.cells.forEach((cell, position) => {
    let touched = resetOutputs(cell);
    const metadata = cell["metadata"] as Record<string, unknown>;
    for (const key of NOISE_CELL_METADATA) {
      if (key in metadata) {
        delete metadata[key];
        touched = true;
      }
    }
    if (touched) changed.push(position);
  });
  delete notebook.metadata["widgets"];
  return changed;
}

/**
 * Wykonuje operacje w pamięci; zwraca pozycje zmienionych komórek; zły wynik to `NotebookError`.
 */
function applySpecs(notebook: Notebook, specs: Spec[]): number[] {
  const changed: number[] = [];
  for (const spec of specs) {
    const handler = { replace: opReplace, insert: opInsert, delete: opDelete, move: opMove, copy: opDuplicate, clear_outputs: opClearOutputs }[spec.action];
    changed.push(...(spec.action === "normalize" ? opNormalize(notebook) : handler !== undefined ? handler(notebook, spec) : []));
  }
  const problems = validateNotebook(notebook);
  if (problems.length > 0) throw new NotebookError("result is not a valid notebook: " + problems.slice(0, 3).join("; "));
  return changed;
}

// --- Render odczytu ---
/** Tekst wartości wyjścia (lista albo napis). */
function textOf(value: unknown): string {
  return Array.isArray(value) ? value.join("") : String(value ?? "");
}

/** Znacznik obrazu z rozmiarem w KB. */
function imageMarker(mime: string, value: unknown): string {
  return "[" + mime + " " + Math.max(1, Math.round((textOf(value).trim().length * 3) / 4 / 1024)) + " KB]";
}

/** Podsumowanie jednego wyjścia komórki. */
function outputSummary(output: Cell): string {
  const kind = output["output_type"];
  if (kind === "stream") return "stream " + String(output["name"] ?? "stdout") + " " + textLines(textOf(output["text"])).length + "L";
  if (kind === "execute_result" || kind === "display_data") {
    const data = (output["data"] ?? {}) as Record<string, unknown>;
    return kind + " " + Object.entries(data).map(([mime, value]) => (mime.startsWith("image/") ? imageMarker(mime, value) : mime + " " + textLines(textOf(value)).length + "L")).join(", ");
  }
  if (kind === "error") return "error " + String(output["ename"] ?? "") + ": " + clip(String(output["evalue"] ?? ""), 80);
  return String(kind);
}

/** Wiersze tekstowe wyjścia komórki. */
function outputLines(output: Cell): string[] {
  const kind = output["output_type"];
  if (kind === "stream") return textLines(textOf(output["text"]));
  if (kind === "execute_result" || kind === "display_data") {
    const data = (output["data"] ?? {}) as Record<string, unknown>;
    return [...textLines(textOf(data["text/plain"])), ...Object.entries(data).filter(([mime]) => mime.startsWith("image/")).map(([mime, value]) => imageMarker(mime, value))];
  }
  if (kind === "error") return [String(output["ename"] ?? "") + ": " + String(output["evalue"] ?? "")];
  return [];
}

/** Wyjście z obrazami zastąpionymi znacznikami. */
function outputWithoutImages(output: Cell): Cell {
  const data = output["data"];
  if (typeof data !== "object" || data === null || Array.isArray(data)) return output;
  return { ...output, data: Object.fromEntries(Object.entries(data as Record<string, unknown>).map(([mime, value]) => [mime, mime.startsWith("image/") ? imageMarker(mime, value) : value])) };
}

/** Nagłówek komórki `[N] typ id exec=K`. */
function cellHeader(position: number, cell: Cell): string {
  let header = "[" + position + "] " + String(cell["cell_type"]) + (typeof cell["id"] === "string" && cell["id"] !== "" ? " " + cell["id"] : "");
  if (cell["cell_type"] === "code" && cell["execution_count"] !== null && cell["execution_count"] !== undefined) header += " exec=" + String(cell["execution_count"]);
  return header;
}

/** Wiersze komórki wg widoku (full albo outline) i trybu wyjść. */
function renderCell(position: number, cell: Cell, view: string, outputs: string, sourceLimit: number): string[] {
  const source = sourceText(cell);
  const header = cellHeader(position, cell);
  const cellOutputs = Array.isArray(cell["outputs"]) ? (cell["outputs"] as Cell[]) : [];
  if (view === "outline") {
    const first = source.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";
    return [(header + " " + clip(first, 60) + " (" + textLines(source).length + "L" + (cellOutputs.length > 0 ? ", " + cellOutputs.length + " out" : "") + ")").trimEnd()];
  }
  const lines = [header];
  const shown = sourceLimit <= 0 || source.length <= sourceLimit ? source : source.slice(0, sourceLimit);
  if (source !== "") lines.push(...shown.split("\n").map((line) => (line !== "" ? "  " + line : "")));
  if (shown.length < source.length) lines.push("  …[+" + (source.length - shown.length) + " chars; source_max_chars]");
  if (outputs === "summary") lines.push(...cellOutputs.map((o) => "  out: " + outputSummary(o)));
  else if (outputs === "text") for (const output of cellOutputs) lines.push(...outputLines(output).map((line) => "  out> " + line));
  else if (outputs === "full" && cellOutputs.length > 0) lines.push("  out: " + JSON.stringify(cellOutputs.map(outputWithoutImages)));
  return lines;
}

/** Eksport notatnika jako skrypt `py` (komórki `# %%`) albo `md` (bloki kodu). */
function exportNotebook(notebook: Notebook, format: string): string {
  const language = String(((notebook.metadata["language_info"] as Record<string, unknown> | undefined) ?? {})["name"] ?? "python");
  const blocks = notebook.cells.map((cell, position) => {
    const source = sourceText(cell).replace(/\n+$/, "");
    if (format === "py") return "# %% [" + String(cell["cell_type"]) + "] " + position + "\n" + (cell["cell_type"] === "code" ? source : source.split("\n").map((line) => "# " + line).join("\n"));
    return cell["cell_type"] === "code" ? "```" + language + "\n" + source + "\n```" : source;
  });
  return blocks.length > 0 ? blocks.join(format === "md" ? "\n\n" : "\n") : "0";
}

export { CELL_ID, CELL_TYPES, NotebookError, applySpecs, assignCellIds, cellHeader, dumpNotebook, exportNotebook, faultyIdPositions, parseNotebook, renderCell, sourceText, validateNotebook };
export type { Cell, Notebook, NotebookFormat, Spec };
