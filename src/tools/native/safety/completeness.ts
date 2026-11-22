// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wykrywanie odniesień do symbolu dla kontroli kompletności zmiany.
// Odpowiedzialność: moduł wyznacza pliki kandydujące, wyszukuje w nich odniesienia do wskazanego symbolu
// z podziałem na kategorie oraz formatuje raport kompletności, który wskazuje miejsca wymagające
// uzgodnienia ze zmianą.
// Zależności: moduł korzysta z operacji systemu plików modułu node:fs, z operacji ścieżki modułu node:path
// oraz z prymitywów modułów store, syntax, text i verify.

import { readFileSync, readdirSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { entryStat } from "./store.ts";
import { findOccurrences, languageOf } from "./syntax.ts";
import type { RegionKind } from "./syntax.ts";
import { decodeText, splitLines } from "./text.ts";
import type { CommandRunner } from "./verify.ts";

/** Typ dotyczy: kategoria odniesienia do nazwy: kod, import, konfiguracja, dokumentacja, test albo nazwa pliku. */
type ReferenceCategory = "code" | "import" | "config" | "docs" | "test" | "filename";

/** Typ dotyczy: pozostawione odwołanie do nazwy. */
interface Reference {
  path: string;
  line: number;
  text: string;
  category: ReferenceCategory;
  region: RegionKind;
}

/** Typ dotyczy: żądanie wyszukania odniesień: nazwa symbolu, zakres przeszukania, wyłączenia, strażnica ścieżek oraz ograniczenia dopasowania. */
interface ReferenceRequest {
  name: string;
  /** Pole dotyczy: katalogi i pliki do przeszukania. */
  roots: readonly string[];
  /** Pole dotyczy: pliki pomijane (na przykład już zmienione przez operację). */
  exclude?: readonly string[];
  /** Najwyższa liczba odwołań w wyniku; licznik obejmuje wszystkie. Domyślnie 200. */
  limit?: number;
  /** Lista plików wyznaczona wcześniej (na przykład programem `rg`); zastępuje przejście po katalogach. */
  candidates?: readonly string[];
  /** Pole dotyczy: dopasowanie wyłącznie całego identyfikatora. Domyślnie `true`. */
  wholeIdentifier?: boolean;
}

/** Typ dotyczy: raport odniesień: nazwa symbolu, znalezione odwołania, liczności według kategorii, suma, znacznik obcięcia oraz liczba przeszukanych plików. */
interface ReferenceReport {
  name: string;
  references: Reference[];
  counts: Record<ReferenceCategory, number>;
  total: number;
  truncated: boolean;
  filesScanned: number;
}

const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist", "build", "target", ".venv", "venv", "__pycache__", ".cache", "coverage", ".next", ".worktrees"]);
const FILE_BYTES_MAX = 2 * 1024 * 1024;
const LINE_TEXT_MAX = 120;
const DOC_EXTENSIONS = new Set([".md", ".markdown", ".rst", ".txt", ".adoc"]);
const CONFIG_EXTENSIONS = new Set([".json", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".xml", ".properties", ".env", ".lock"]);
const CONFIG_NAMES = new Set(["makefile", "dockerfile", ".gitignore", ".editorconfig"]);
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:[._-](?:test|spec)\.[^/]+$)|(?:^|\/)test_[^/]+$/;
const IMPORT_LINE = /^\s*(?:import\b|from\s+\S+\s+import\b|export\s[^=]*\bfrom\b|use\s|#\s*include\b|using\s|require\b|source\s|\.\s)|\brequire\s*\(|\bimport\s*\(/;
const LABELS: Readonly<Record<ReferenceCategory, string>> = { code: "kod", import: "importy", config: "konfiguracja", docs: "dokumentacja", test: "testy", filename: "nazwy plików" };
const ORDER: readonly ReferenceCategory[] = ["code", "import", "config", "docs", "test", "filename"];

function fileCategory(path: string): ReferenceCategory | null {
  const name = basename(path).toLowerCase();
  if (TEST_PATH.test(path)) return "test";
  if (DOC_EXTENSIONS.has(extname(name)) || /(?:^|\/)docs?\//.test(path)) return "docs";
  if (CONFIG_EXTENSIONS.has(extname(name)) || CONFIG_NAMES.has(name)) return "config";
  return null;
}

/** Funkcja dotyczy: pliki zwykłe pod podanymi korzeniami z pominięciem katalogów pochodnych i dowiązań. */
function walkFiles(roots: readonly string[], skip: (path: string) => boolean): string[] {
  const files: string[] = [];
  const pending = [...roots].reverse();
  while (pending.length > 0) {
    const path = pending.pop() as string;
    const stat = entryStat(path);
    if (stat === null || stat.isSymbolicLink() || skip(path)) continue;
    if (stat.isFile()) files.push(path);
    if (!stat.isDirectory()) continue;
    for (const name of readdirSync(path).sort().reverse()) if (!SKIPPED_DIRECTORIES.has(name)) pending.push(join(path, name));
  }
  return files;
}

function nameMatchesFile(path: string, name: string): boolean {
  const stem = basename(path, extname(path)).toLowerCase().replace(/[-_.]/g, "");
  return stem === name.toLowerCase().replace(/[-_.]/g, "");
}

function fileReferences(path: string, request: ReferenceRequest): Reference[] {
  const found: Reference[] = [];
  if (nameMatchesFile(path, request.name)) found.push({ path, line: 0, text: basename(path), category: "filename", region: "code" });
  const stat = entryStat(path);
  if (stat === null || stat.size > FILE_BYTES_MAX) return found;
  const text = decodeText(readFileSync(path));
  if (text === null || !text.includes(request.name)) return found;
  const lines = splitLines(text);
  const base = fileCategory(path);
  let lastLine = 0;
  for (const hit of findOccurrences(text, request.name, languageOf(path), request.wholeIdentifier ?? true)) {
    if (hit.line === lastLine) continue;
    lastLine = hit.line;
    const line = lines[hit.line - 1] ?? "";
    const category = base ?? (IMPORT_LINE.test(line) ? "import" : "code");
    found.push({ path, line: hit.line, text: line.trim().slice(0, LINE_TEXT_MAX), category, region: hit.region });
  }
  return found;
}

/** Wyszukuje pozostawione odwołania do nazwy w kodzie, importach, konfiguracji, dokumentacji, testach i nazwach plików. */
function findReferences(request: ReferenceRequest): ReferenceReport {
  const excluded = new Set(request.exclude ?? []);
  const skip = (path: string): boolean => excluded.has(path);
  const files = request.candidates === undefined ? walkFiles(request.roots, skip) : request.candidates.filter((path) => !skip(path));
  const limit = request.limit ?? 200;
  const report: ReferenceReport = { name: request.name, references: [], counts: { code: 0, import: 0, config: 0, docs: 0, test: 0, filename: 0 }, total: 0, truncated: false, filesScanned: files.length };
  for (const path of files) {
    for (const reference of fileReferences(path, request)) {
      report.total += 1;
      report.counts[reference.category] += 1;
      if (report.references.length < limit) report.references.push(reference);
    }
  }
  report.truncated = report.total > report.references.length;
  return report;
}

/** Zawęża listę plików programem `rg`; `null`, gdy program jest niedostępny. */
async function candidateFiles(name: string, roots: readonly string[], runner: CommandRunner): Promise<string[] | null> {
  try {
    const outcome = await runner(["rg", "--files-with-matches", "--fixed-strings", "--no-messages", "--hidden", "--glob", "!.git", "--", name, ...roots], "");
    if (outcome.exitCode !== 0 && outcome.exitCode !== 1) return null;
    return outcome.stdout.split("\n").filter((line) => line !== "");
  } catch {
    return null;
  }
}

/** Zwięzły wykaz odwołań pogrupowany według rodzaju; `max` ogranicza liczbę wierszy. */
function formatReferences(report: ReferenceReport, max = 12): string {
  if (report.total === 0) return "Kontrola kompletności: brak pozostałych odwołań do „" + report.name + "”.";
  const summary = ORDER.filter((category) => report.counts[category] > 0).map((category) => LABELS[category] + " " + String(report.counts[category])).join(", ");
  const lines = ["Kontrola kompletności: pozostałe odwołania do „" + report.name + "”: " + String(report.total) + " (" + summary + ")"];
  const sorted = [...report.references].sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  for (const reference of sorted.slice(0, max)) {
    const place = reference.line === 0 ? reference.path : reference.path + ":" + String(reference.line);
    const region = reference.region === "code" ? "" : reference.region === "comment" ? " [komentarz]" : " [napis]";
    lines.push("  " + LABELS[reference.category] + ": " + place + region + (reference.line === 0 ? "" : " " + reference.text));
  }
  if (report.total > Math.min(max, sorted.length)) lines.push("  … oraz " + String(report.total - Math.min(max, sorted.length)) + " kolejnych");
  return lines.join("\n");
}

export { findReferences, candidateFiles, formatReferences };
export type { Reference, ReferenceCategory, ReferenceRequest, ReferenceReport };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
