// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/media (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł obsługuje odczyt plików nietekstowych oraz strukturalnych na potrzeby
//   narzędzia odczytu: rozpoznaje rodzaj pliku z rozszerzenia, wyznacza wymiary obrazów,
//   przygotowuje podgląd obrazu, czyta tekst i obrazy stron dokumentów PDF, przedstawia
//   komórki notebooka oraz wartości JSON wskazane ścieżką. Dostarcza także wspólną strukturę
//   wyniku pojedynczego celu odczytu.
// Zależności: moduły `node:fs` i `node:path`, klasa błędu i typ kontekstu z sektora rdzenia
//   narzędzi, funkcja skrótu z programu bezpieczeństwa oraz moduły `common`, `loader`, `lines`
//   i `settings` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, openSync, readSync, closeSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import { sha256 } from "../safety/index.ts";
import { formatSize, integerOf, invalid, textOf } from "./common.ts";
import type { Input } from "./common.ts";
import type { LoadedFile, Located } from "./loader.ts";
import type { Row } from "./lines.ts";
import type { FilesSettings } from "./settings.ts";

/** Wynik odczytu jednego celu: pola nagłówka, wiersze treści i dane strukturalne. */
interface Block {
  path: string;
  sha256: string;
  /** Pola nagłówka po znaku `@` i ścieżce. */
  head: string;
  rows: Row[];
  outline: string[];
  /** Prawda, gdy wiersze niosą numery wierszy pliku (podstawa wyznaczenia `next_offset`). */
  lined: boolean;
  /** Prawda dla jednego ciągłego przedziału wierszy. */
  contiguous: boolean;
  nextOffset: number | null;
  unchanged: boolean;
  data: Record<string, unknown>;
  view?: unknown;
}

/** Pojedyncza komórka notebooka: rodzaj, identyfikator, treść źródłowa oraz wyniki wykonania. */
interface NotebookCell {
  cell_type?: string;
  id?: string;
  source?: string | string[];
  outputs?: Array<Record<string, unknown>>;
}

const IMAGE_TYPES: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp" };
const IMAGE_PROBE_BYTES = 262_144;
const OUTPUT_LINES_BRIEF = 3;
const OUTPUT_LINES_FULL = 50;
const PDF_CAPTURE_CHARS = 4_000_000;

/**
 * Składa prosty wynik odczytu bez numeracji wierszy i informacji o dalszym ciągu.
 *
 * @param path Bezwzględna ścieżka pliku.
 * @param digest Skrót treści pliku albo pusty napis, gdy skrót nie jest wyznaczany.
 * @param head Tekst nagłówka wyniku umieszczany po znaku rozpoznawczym i ścieżce.
 * @param texts Wiersze treści wyniku.
 * @param data Dane strukturalne wyniku.
 * @returns Struktura wyniku pojedynczego celu odczytu.
 */
function plainBlock(path: string, digest: string, head: string, texts: readonly string[], data: Record<string, unknown>): Block {
  return { path, sha256: digest, head, rows: texts.map((text) => ({ text, last: 0 })), outline: [], lined: false, contiguous: false, nextOffset: null, unchanged: false, data };
}

/** Rodzaj pliku wyznaczony z rozszerzenia: obraz, PDF, notebook albo tekst. */
function mediaKind(path: string): "image" | "pdf" | "notebook" | "text" {
  const extension = extname(path).toLowerCase();
  if (extension in IMAGE_TYPES) return "image";
  if (extension === ".pdf") return "pdf";
  return extension === ".ipynb" ? "notebook" : "text";
}

function jpegSize(data: Uint8Array): [number, number] {
  let index = 2;
  while (index + 9 < data.length && data[index] === 0xff) {
    const marker = data[index + 1] ?? 0;
    const length = ((data[index + 2] ?? 0) << 8) | (data[index + 3] ?? 0);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return [((data[index + 7] ?? 0) << 8) | (data[index + 8] ?? 0), ((data[index + 5] ?? 0) << 8) | (data[index + 6] ?? 0)];
    index += 2 + length;
  }
  return [0, 0];
}

/** Wymiary obrazu WebP z pierwszego fragmentu: stratny `VP8 `, bezstratny `VP8L` albo rozszerzony `VP8X`. */
function webpSize(data: Uint8Array, view: DataView): [number, number] {
  const kind = String.fromCharCode(data[12] ?? 0, data[13] ?? 0, data[14] ?? 0, data[15] ?? 0);
  if (kind === "VP8 ") return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
  if (kind === "VP8X") return [1 + (view.getUint32(24, true) & 0xffffff), 1 + (view.getUint32(27, true) & 0xffffff)];
  if (kind !== "VP8L") return [0, 0];
  const bits = view.getUint32(21, true);
  return [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)];
}

function isWebp(data: Uint8Array): boolean {
  return data.length >= 31 && data[0] === 0x52 && data[1] === 0x49 && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50;
}

/** Wymiary obrazu z nagłówka PNG, GIF, BMP, JPEG albo WebP; nieznany format daje zera. */
function imageSize(data: Uint8Array): [number, number] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (isWebp(data)) return webpSize(data, view);
  if (data.length >= 24 && data[0] === 0x89 && data[1] === 0x50) return [view.getUint32(16), view.getUint32(20)];
  if (data.length >= 10 && data[0] === 0x47 && data[1] === 0x49) return [view.getUint16(6, true), view.getUint16(8, true)];
  if (data.length >= 26 && data[0] === 0x42 && data[1] === 0x4d) return [view.getInt32(18, true), Math.abs(view.getInt32(22, true))];
  if (data.length >= 4 && data[0] === 0xff && data[1] === 0xd8) return jpegSize(data);
  return [0, 0];
}

/** Obraz: wiersz opisu w tekście i podgląd z danymi w `view`; obraz ponad limit Operatora zwraca sam opis. */
function readImage(settings: FilesSettings, located: Located): Block {
  const { path, stats } = located;
  const mime = IMAGE_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
  const whole = stats.size <= settings.readImageMaxBytes;
  let data: Uint8Array;
  if (whole) data = readFileSync(path);
  else {
    const buffer = new Uint8Array(IMAGE_PROBE_BYTES);
    const handle = openSync(path, "r");
    const count = readSync(handle, buffer, 0, IMAGE_PROBE_BYTES, 0);
    closeSync(handle);
    data = buffer.subarray(0, count);
  }
  const [width, height] = imageSize(data);
  const digest = whole ? sha256(data) : "";
  const head = "image " + String(width) + "x" + String(height) + " " + mime + " " + formatSize(stats.size) + (whole ? " sha256=" + digest.slice(0, 12) : " (ponad limit podglądu " + formatSize(settings.readImageMaxBytes) + ")");
  const block = plainBlock(path, digest, head, [], { kind: "image", mime, width, height, size: stats.size });
  if (whole) block.view = { kind: "preview", props: { previewKind: "image", width, height, uri: "data:" + mime + ";base64," + Buffer.from(data).toString("base64") } };
  return block;
}

/** Rozwija specyfikację stron (`3`, `1-5`, `2,5-7`) do rosnącej listy numerów w granicach dokumentu. */
function parsePages(spec: string, total: number, maximum: number): number[] {
  const pages = new Set<number>();
  for (const part of spec.split(",")) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (match === null) throw invalid("Pole pages ma postać 3, 1-5 albo 2,5-7.");
    const from = Number(match[1]);
    const to = Math.min(total, Number(match[2] ?? match[1]));
    if (from < 1 || from > total || to < from) throw invalid("Strony spoza dokumentu: " + part.trim() + " (dokument ma " + String(total) + ").");
    for (let page = from; page <= to; page += 1) pages.add(page);
  }
  if (pages.size > maximum) throw invalid("Wybrano " + String(pages.size) + " stron; limit jednego odczytu to " + String(maximum) + ".");
  return [...pages].sort((a, b) => a - b);
}

async function pdfPageCount(context: ToolContext, settings: FilesSettings, path: string): Promise<number> {
  const outcome = await context.spawn({ argv: ["pdfinfo", path], timeoutMs: settings.programTimeoutS * 1000, env: { LC_ALL: "C" } });
  const pages = /^Pages:\s+(\d+)/m.exec(outcome.stdout);
  if (pages === null) throw new ToolError("pdf_unreadable", "Nie udało się odczytać liczby stron PDF (plik uszkodzony, zaszyfrowany albo brak programu pdfinfo).");
  return Number(pages[1]);
}

async function pdfTextRows(context: ToolContext, settings: FilesSettings, path: string, pages: readonly number[]): Promise<string[]> {
  const first = pages[0] ?? 1;
  const last = pages[pages.length - 1] ?? first;
  const outcome = await context.spawn({ argv: ["pdftotext", "-f", String(first), "-l", String(last), "-layout", path, "-"], timeoutMs: settings.programTimeoutS * 1000, captureChars: PDF_CAPTURE_CHARS });
  if (outcome.exitCode !== 0) throw new ToolError("pdf_unreadable", "Odczyt tekstu PDF nie powiódł się: " + (outcome.stderr.trim().split("\n")[0] ?? "błąd pdftotext") + ".", "Strony jako obrazy zwraca pdf_mode=image.");
  const texts = outcome.stdout.split("\f");
  const rows: string[] = [];
  for (const page of pages) {
    const body = (texts[page - first] ?? "").replace(/\s+$/, "");
    rows.push("[strona " + String(page) + "]", ...body.split("\n").map((row) => row.replace(/\s+$/, "")).filter((row, index, all) => row !== "" || all[index - 1] !== ""));
  }
  return rows;
}

async function pdfImageRows(context: ToolContext, settings: FilesSettings, path: string, pages: readonly number[]): Promise<{ rows: string[]; files: string[] }> {
  const area = context.session.area("files");
  const rows: string[] = [];
  const files: string[] = [];
  for (const page of pages.slice(0, settings.readPdfImagePages)) {
    if (context.signal.aborted) break;
    context.emit("render strony " + String(page));
    const base = join(area, "pdf-" + context.call.id + "-p" + String(page));
    await context.spawn({ argv: ["pdftoppm", "-png", "-r", String(settings.readPdfDpi), "-f", String(page), "-l", String(page), "-singlefile", path, base], timeoutMs: settings.programTimeoutS * 1000 });
    if (!existsSync(base + ".png")) throw new ToolError("pdf_unreadable", "Nie udało się wyrenderować strony " + String(page) + " (pdftoppm).");
    files.push(base + ".png");
    rows.push("strona " + String(page) + ": " + base + ".png");
  }
  if (pages.length > files.length) rows.push("…[+" + String(pages.length - files.length) + " stron; limit obrazów na odczyt: " + String(settings.readPdfImagePages) + "]");
  return { rows, files };
}

/** PDF: tekst stron z nagłówkami `[strona N]` albo strony jako obrazy PNG w katalogu sesji. */
async function readPdf(context: ToolContext, settings: FilesSettings, located: Located, args: Input): Promise<Block> {
  const { path, stats } = located;
  const total = await pdfPageCount(context, settings, path);
  const pages = parsePages(textOf(args, "pages") ?? "1-" + String(Math.min(total, settings.readPdfMaxPages)), total, settings.readPdfMaxPages);
  const range = String(pages[0]) + "–" + String(pages[pages.length - 1]) + "/" + String(total);
  const data: Record<string, unknown> = { kind: "pdf", pages: total, size: stats.size, shown: pages };
  if (args["pdf_mode"] === "image") {
    const rendered = await pdfImageRows(context, settings, path, pages);
    const block = plainBlock(path, "", "pdf obrazy stron " + range, rendered.rows, { ...data, images: rendered.files });
    block.view = rendered.files.map((file) => ({ kind: "preview", props: { previewKind: "image", path: file } }));
    return block;
  }
  const rows = await pdfTextRows(context, settings, path, pages);
  const empty = !rows.some((row) => !row.startsWith("[strona ") && row.trim() !== "");
  const more = (pages[pages.length - 1] ?? total) < total ? " dalej: pages=" + String((pages[pages.length - 1] ?? 0) + 1) + "-" + String(total) : "";
  if (empty) return plainBlock(path, "", "pdf strony " + range + " bez warstwy tekstu (skan); obrazy stron: pdf_mode=image", [], data);
  return plainBlock(path, "", "pdf strony " + range + more, rows, data);
}

function sourceOf(cell: NotebookCell): string[] {
  const source = Array.isArray(cell.source) ? cell.source.join("") : (cell.source ?? "");
  return source.replace(/\n$/, "").split("\n");
}

function joined(value: unknown): string {
  return Array.isArray(value) ? value.join("") : typeof value === "string" ? value : "";
}

function outputText(output: Record<string, unknown>): string {
  if (output["output_type"] === "error") return String(output["ename"] ?? "error") + ": " + String(output["evalue"] ?? "");
  if (output["text"] !== undefined) return joined(output["text"]);
  const bundle = (output["data"] ?? {}) as Record<string, unknown>;
  if (bundle["text/plain"] !== undefined) return joined(bundle["text/plain"]);
  return "[" + Object.keys(bundle).join(", ") + "]";
}

function cellRows(cell: NotebookCell, index: number, outputLines: number): string[] {
  const rows = ["[" + String(index) + "] " + (cell.cell_type ?? "raw"), ...sourceOf(cell)];
  const lines = (cell.outputs ?? []).flatMap((output) => outputText(output).replace(/\s+$/, "").split("\n")).filter((line) => line !== "");
  for (const line of lines.slice(0, outputLines)) rows.push("→ " + line);
  if (lines.length > outputLines) rows.push("→ …+" + String(lines.length - outputLines) + " w.");
  return rows;
}

function pickCell(cells: readonly NotebookCell[], selector: unknown): number {
  const index = typeof selector === "number" ? selector : cells.findIndex((cell) => cell.id === selector);
  if (index < 0 || index >= cells.length || !Number.isInteger(index)) throw new ToolError("element_not_found", "Brak komórki " + String(selector) + ".", "Notebook ma komórki 0–" + String(cells.length - 1) + ".");
  return index;
}

/** Notebook: komórki ze źródłem i skrótem wyjść; `cell` (indeks albo identyfikator) zwraca jedną komórkę z pełniejszym wyjściem. */
function readNotebook(file: LoadedFile, args: Input): Block {
  let cells: NotebookCell[];
  try {
    const parsed = JSON.parse(file.text) as { cells?: NotebookCell[] };
    cells = Array.isArray(parsed.cells) ? parsed.cells : [];
  } catch (failure) {
    throw new ToolError("invalid_notebook", "Notebook nie jest poprawnym JSON: " + (failure as Error).message + ".");
  }
  const digest = "sha256=" + file.sha256.slice(0, 12);
  if (args["cell"] !== undefined) {
    const index = pickCell(cells, args["cell"]);
    const cell = cells[index] as NotebookCell;
    const head = digest + " komórka " + String(index) + "/" + String(cells.length) + " (JSON: cells[" + String(index) + "])";
    return plainBlock(file.path, file.sha256, head, cellRows(cell, index, OUTPUT_LINES_FULL).slice(1), { kind: "notebook", cell: index, cell_type: cell.cell_type ?? "raw", cells: cells.length });
  }
  const code = cells.filter((cell) => cell.cell_type === "code").length;
  const rows = cells.flatMap((cell, index) => cellRows(cell, index, OUTPUT_LINES_BRIEF));
  return plainBlock(file.path, file.sha256, digest + " komórki: " + String(cells.length) + " (code " + String(code) + ")", rows, { kind: "notebook", cells: cells.length, code });
}

function jsonStep(value: unknown, step: string, path: string): unknown {
  if (/^\d+$/.test(step) && Array.isArray(value)) {
    if (Number(step) >= value.length) throw new ToolError("element_not_found", "Indeks " + step + " poza tablicą (" + String(value.length) + " pozycji) w " + path + ".");
    return value[Number(step)];
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value) && step in value) return (value as Record<string, unknown>)[step];
  const known = typeof value === "object" && value !== null ? Object.keys(value).slice(0, 15).join(", ") : "";
  throw new ToolError("element_not_found", "Brak klucza " + step + " w ścieżce " + path + ".", known === "" ? "" : "Dostępne: " + known + ".");
}

function preview(value: unknown, depth: number): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return depth <= 0 ? "[…" + String(value.length) + "]" : value.map((item) => preview(item, depth - 1));
  const entries = Object.entries(value);
  if (depth <= 0) return "{…" + String(entries.length) + "}";
  return Object.fromEntries(entries.map(([key, item]) => [key, preview(item, depth - 1)]));
}

function shapeOf(value: unknown): string {
  if (Array.isArray(value)) return "array(" + String(value.length) + ")";
  if (typeof value === "object" && value !== null) return "object(" + String(Object.keys(value).length) + ")";
  return value === null ? "null" : typeof value;
}

/** Wartość JSON pod ścieżką `a.b[0].c` z podglądem ograniczonym do `json_depth` poziomów. */
function readJsonValue(file: LoadedFile, args: Input): Block {
  let value: unknown;
  try {
    value = JSON.parse(file.text);
  } catch (failure) {
    throw new ToolError("invalid_json", "Plik nie jest poprawnym JSON: " + (failure as Error).message + ".");
  }
  const path = textOf(args, "json_path") ?? "";
  for (const step of path.split(/[.[\]]+/).filter((part) => part !== "")) value = jsonStep(value, step, path);
  const depth = args["json_depth"] === undefined ? 99 : Math.max(0, integerOf(args, "json_depth", 99));
  const shown = preview(value, depth);
  const text = typeof shown === "object" && shown !== null ? JSON.stringify(shown, null, 1) : JSON.stringify(shown);
  const head = "sha256=" + file.sha256.slice(0, 12) + " " + (path === "" ? "$" : path) + " " + shapeOf(value);
  return plainBlock(file.path, file.sha256, head, text.split("\n"), { kind: "json", json_path: path, type: shapeOf(value), value: shown });
}

export { mediaKind, plainBlock, imageSize, readImage, parsePages, readPdf, readNotebook, readJsonValue };
export type { Block };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
