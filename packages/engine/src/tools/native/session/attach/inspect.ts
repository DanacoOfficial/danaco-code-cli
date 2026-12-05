// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/attach/inspect.ts
// Responsibility:   moduł opisuje zawartość załącznika zależnie od jego rodzaju: plik tekstowy (liczba wierszy, sekrety, zarys i początek), archiwum (wykaz wpisów) oraz media (wskazanie narzędzia odczytu); treść z sekretem nie jest cytowana.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa oraz z modułów archive, common i detect programu załączników.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { MASK_LABELS, maskResult } from "../../core/index.ts";
import type { CoreSettings } from "../../core/index.ts";
import { describeElement, outline } from "../../safety/index.ts";
import { listArchive } from "./archive.ts";
import type { ArchiveListing } from "./archive.ts";
import { formatBytes } from "./common.ts";
import { decode, detect, refineZip } from "./detect.ts";
import type { Category, Detected } from "./detect.ts";

/** To wskazanie narzędzia odczytu mediów; interfejs innego programu podłączany przez integratora. */
interface MediaAdvisor {
  hint(file: { path: string; category: Category; format: string; mime: string; size: number }): string | null;
}

/** To wynik sprawdzenia załącznika: rozpoznany typ, znacznik archiwum i opis zawartości. */
interface Inspection {
  detected: Detected;
  archive: boolean;
  executable: boolean;
  secrets: string[];
  summary: string[];
}

/** To żądanie sprawdzenia załącznika: nazwa i bajty pliku oraz pozostałe parametry. */
interface InspectRequest {
  name: string;
  bytes: Uint8Array;
  settings: CoreSettings;
  /** To prawo wykonania pliku źródłowego. */
  executableBit: boolean;
}

const ANALYSIS_LIMIT = 2 * 1024 * 1024;
const OUTLINE_ITEMS = 6;
const HEAD_LINES = 5;
const HEAD_WIDTH = 120;
const LISTING_ITEMS = 8;
const CATEGORY_LABELS: Readonly<Record<Category, string>> = {
  text: "tekst",
  image: "obraz",
  audio: "dźwięk",
  video: "wideo",
  document: "dokument",
  archive: "archiwum",
  executable: "plik wykonywalny",
  font: "krój pisma",
  data: "dane",
  binary: "plik binarny",
};

function outlineLine(name: string, text: string): string[] {
  const elements = outline(name, text).filter((element) => element.depth === 0);
  if (elements.length === 0) return [];
  const shown = elements.slice(0, OUTLINE_ITEMS).map(describeElement);
  const rest = elements.length - shown.length;
  return ["zarys: " + shown.join("; ") + (rest > 0 ? " … oraz " + String(rest) + " kolejnych" : "")];
}

function headLines(text: string): string[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "").slice(0, HEAD_LINES);
  if (lines.length === 0) return [];
  return ["początek:", ...lines.map((line) => "  " + (line.length > HEAD_WIDTH ? line.slice(0, HEAD_WIDTH) + "…" : line))];
}

/** Opis pliku tekstowego: liczba wierszy, sekrety, zarys i początek; treść z sekretem nie jest cytowana. */
function describeText(request: InspectRequest, secrets: string[]): string[] {
  const text = decode(request.bytes.subarray(0, ANALYSIS_LIMIT));
  const kinds = maskResult(text, request.settings)[1];
  secrets.push(...new Set(kinds.map((kind) => MASK_LABELS[kind])));
  const lines = ["wierszy " + String(text.split("\n").length) + (request.bytes.length > ANALYSIS_LIMIT ? " w zbadanej części " + formatBytes(ANALYSIS_LIMIT) : "")];
  if (secrets.length > 0) return [...lines, "wykryte sekrety: " + secrets.join(", ") + "; początek treści pominięty"];
  return [...lines, ...outlineLine(request.name, text), ...headLines(text)];
}

function describeListing(listing: ArchiveListing | null): string[] {
  if (listing === null) return ["spis treści niedostępny bez dekompresji; archiwum nie zostało rozpakowane"];
  const lines = ["spis treści: pozycji " + String(listing.total) + "; archiwum nie zostało rozpakowane"];
  lines.push(...listing.entries.slice(0, LISTING_ITEMS).map((entry) => "  " + entry.name + " (" + formatBytes(entry.size) + ")"));
  if (listing.total > LISTING_ITEMS) lines.push("  … oraz " + String(listing.total - LISTING_ITEMS) + " kolejnych");
  return lines;
}

/** Bada treść pliku w procesie: typ z sygnatur, znaczniki, sekrety i zwięzły opis; niczego nie uruchamia. */
function inspect(request: InspectRequest): Inspection {
  const base = detect(request.bytes);
  const listing = base.category === "archive" ? listArchive(base.format, request.bytes) : null;
  const refined = base.format === "zip" && listing !== null ? refineZip(listing.entries.map((entry) => entry.name)) : null;
  const detected = refined ?? base;
  const archive = base.category === "archive" && (refined === null || refined.category === "executable");
  const executable = detected.category === "executable" || request.executableBit;
  const secrets: string[] = [];
  const summary: string[] = [];
  if (detected.text) summary.push(...describeText(request, secrets));
  if (archive) summary.push(...describeListing(listing));
  if (executable) summary.push("plik wykonywalny: zapisany bez prawa wykonania, nie jest uruchamiany");
  return { detected, archive, executable, secrets, summary };
}

/**
 * Składa etykietę typu załącznika z nazwy kategorii i formatu.
 *
 * @param category Kategoria pliku.
 * @param format Krótka nazwa formatu.
 * @returns Etykieta typu.
 */
function typeLabel(category: Category, format: string): string {
  return CATEGORY_LABELS[category] + " " + format;
}

export { inspect, typeLabel };
export type { Inspection, InspectRequest, MediaAdvisor };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
