// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł odczytu obrazów i PDF narzędzia Read. Odpowiada za blok obrazu (albo opis), skalowanie
// ponad limity, strony PDF jako tekst z nagłówkami `[page N]` oraz jako obrazy PNG, wraz
// z liniami sterującymi o pominiętych stronach.

import { ToolError } from "../tool.ts";
import { argumentError, integerArgument } from "./common.ts";
import type { FilesRun } from "./common.ts";
import { imageSize, pdfPageCount, pdfRender, pdfText, prepareImage } from "./media.ts";
import { parsePages, readRegular, truncateLine } from "./ops.ts";
import type { FileScan } from "./ops.ts";
import { fitLines } from "./paging.ts";
import type { ViewNode } from "../../view/index.ts";

// --- Wspólny kształt wyniku odczytu jednego pliku ---
/** Wynik odczytu jednego pliku: metadane, wiersze, linie sterujące, bloki obrazów i ścieżka. */
interface ReadOutcome {
  meta: Record<string, unknown>;
  out: string[];
  control: string[];
  blocks: ViewNode[];
  header?: boolean;
  path: string;
}

/** Węzeł podglądu obrazu z danymi w adresie `data:`. */
function imageBlock(data: Uint8Array, mime: string, width: number, height: number): ViewNode {
  const node: ViewNode = { kind: "preview", props: { previewKind: "image", uri: "data:" + mime + ";base64," + Buffer.from(data).toString("base64") } };
  if (width > 0) node.props.width = width;
  if (height > 0) node.props.height = height;
  return node;
}

/** Metadane bazowe pliku dla wyniku. */
function baseMeta(scan: FileScan, kind: string, isoMtime: string): Record<string, unknown> {
  return { kind, size: scan.size, mtime: isoMtime, sha256: scan.sha256 };
}

// --- Obraz ---
/** Odczyt obrazu: wymiary z nagłówka, blok obrazu (albo sam opis w trybie describe), skalowanie. */
function readImage(run: FilesRun, real: string, scan: FileScan, mime: string, isoMtime: string, record: (partial: boolean) => void, verify: (actual: string) => void): ReadOutcome {
  const mode = run.settings.READ_IMAGE_MODE === "describe" ? "describe" : "block";
  const head = readRegular(real, verify).subarray(0, 65536);
  const [width, height] = imageSize(head) ?? [0, 0];
  const meta = { ...baseMeta(scan, "image", isoMtime), mime, width, height };
  record(true);
  if (mode === "describe") return { meta, out: ["image " + width + "x" + height + " " + mime + " " + scan.size + "B"], control: [], blocks: [], path: real };
  const prepared = prepareImage(real, mime, run.settings.READ_IMAGE_MAX_BYTES, run.settings.READ_IMAGE_MAX_DIM, run.settings.PROGRAM_TIMEOUT_S, run.env);
  if (prepared.error !== undefined) throw new ToolError("too_large", prepared.error, "Shrink the image with magick or set DANACO_TOOLS_FILES_READ_IMAGE_MODE=describe.");
  Object.assign(meta, { width: prepared.width, height: prepared.height, mime: prepared.mime, converted: prepared.converted });
  return { meta, out: ["image"], control: [], blocks: [imageBlock(prepared.data!, prepared.mime, prepared.width, prepared.height)], path: real };
}

// --- PDF ---
/** Liczba stron, wybrane strony i limit stron na odczyt. */
function pdfPages(run: FilesRun, arg: Record<string, unknown>, real: string): [number, number[], number] {
  const total = pdfPageCount(real, run.settings.PROGRAM_TIMEOUT_S, run.env);
  if (total <= 0) throw new ToolError("invalid_argument", "could not read the PDF page count (file damaged, encrypted, or pdfinfo missing).", "Check the file with pdfinfo from the program catalogue.");
  const maximum = run.settings.READ_PDF_MAX_PAGES;
  const spec = typeof arg["pages"] === "string" && arg["pages"].trim() !== "" ? arg["pages"].trim() : "1-" + Math.min(total, maximum);
  try {
    return [total, parsePages(spec, total, maximum), maximum];
  } catch (failure) {
    throw argumentError((failure as Error).message + ".");
  }
}

/** Strony PDF jako obrazy PNG do limitu `READ_PDF_IMAGE_PAGES` z linią o pominiętych stronach. */
function pdfPagesAsImages(run: FilesRun, real: string, meta: Record<string, unknown>, pages: number[], record: (partial: boolean) => void): ReadOutcome {
  const limit = run.settings.READ_PDF_IMAGE_PAGES;
  const rendered = pages.slice(0, limit);
  const blocks: ViewNode[] = [];
  rendered.forEach((page, index) => {
    run.ctx.emit({ version: 1, root: { kind: "progress", props: { value: index + 1, total: rendered.length, label: "rendering page " + (index + 1) + " of " + rendered.length } } });
    const data = pdfRender(real, page, run.settings.READ_PDF_DPI, run.settings.PDF_TIMEOUT_S, run.env);
    if (data.length === 0) throw new ToolError("invalid_argument", "could not render page " + page + " (pdftoppm).", "The PDF may be damaged or encrypted; pdf_mode without the image value gives text.");
    const [width, height] = imageSize(data) ?? [0, 0];
    blocks.push(imageBlock(data, "image/png", width, height));
  });
  const shown = Math.min(limit, pages.length);
  const omitted = pages.length - shown;
  record(true);
  meta["pages_shown"] = shown;
  const control = omitted > 0 ? ['…[+' + omitted + ' pages, pages="' + pages[shown] + "-" + pages[pages.length - 1] + '"]'] : [];
  return { meta, out: ["pages " + pages[0] + "-" + pages[shown - 1]], control, blocks, path: real };
}

/**
 * Wiersze tekstu stron z nagłówkami `[page N]`; skan bez warstwy tekstu daje pustą listę i
 * podpowiedź.
 */
function pdfTextLines(run: FilesRun, real: string, pages: number[]): [string[], string[]] {
  const [texts, error] = pdfText(real, pages[0]!, pages[pages.length - 1]!, run.settings.PDF_TIMEOUT_S, run.env);
  if (error !== "") throw new ToolError("invalid_argument", "PDF text extraction failed: " + error, "The PDF may be damaged or encrypted; pdf_mode=image returns pages as images.");
  const lines: string[] = [];
  for (const page of pages) {
    const body = (texts[page - pages[0]!] ?? "").replace(/\s+$/, "").split("\n");
    lines.push("[page " + page + "]", ...body.map((row) => row.replace(/\s+$/, "")));
  }
  if (!lines.some((row) => !row.startsWith("[page ") && row.trim() !== "")) return [[], ["hint: PDF without a text layer (scan); pdf_mode=image returns pages as images"]];
  return [lines, []];
}

/** Odczyt PDF: tekst stron z oknem offset/limit albo strony jako obrazy. */
function readPdf(run: FilesRun, arg: Record<string, unknown>, real: string, scan: FileScan, budget: number, isoMtime: string, record: (partial: boolean) => void): ReadOutcome {
  const [totalPages, pages, maximum] = pdfPages(run, arg, real);
  const meta: Record<string, unknown> = { ...baseMeta(scan, "pdf", isoMtime), pages: totalPages, pages_read: pages.length };
  if (arg["pdf_mode"] === "image") return pdfPagesAsImages(run, real, meta, pages, record);
  const [lines, control] = pdfTextLines(run, real, pages);
  const offset = Math.max(integerArgument(arg, "offset", 1, 0, 1e9), 1);
  const limit = integerArgument(arg, "limit", run.settings.READ_MAX_LINES, 1, 1e9);
  const maxColumns = integerArgument(arg, "max_columns", run.settings.READ_MAX_COLUMNS, 20, 1e9);
  const window = lines.slice(offset - 1, offset - 1 + limit).map((row) => truncateLine(row, maxColumns));
  const shown = window.slice(0, fitLines(window, budget));
  const end = offset - 1 + shown.length;
  meta["lines"] = lines.length;
  meta["next_offset"] = 0;
  if (end < lines.length) {
    meta["next_offset"] = end + 1;
    meta["truncated"] = true;
    control.push("…[+" + (lines.length - end) + "L, offset=" + (end + 1) + "]");
  }
  if (totalPages > pages.length && !(typeof arg["pages"] === "string" && arg["pages"] !== ""))
    control.push('hint: PDF has ' + totalPages + ' pages; pages="' + (pages.length + 1) + "-" + Math.min(totalPages, pages.length + maximum) + '" reads further');
  record(true);
  return { meta, out: shown, control, blocks: [], path: real };
}

export { baseMeta, imageBlock, readImage, readPdf };
export type { ReadOutcome };
