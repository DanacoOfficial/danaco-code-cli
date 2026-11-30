// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/symbol-index (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł utrzymuje indeks symboli korzenia projektu w pamięci podręcznej sesji i
//   odświeża go przyrostowo na podstawie czasu zmiany i rozmiaru plików. Moduł wymienia pliki kodu pod
//   korzeniem z uwzględnieniem wykluczeń strażnicy dostępu, wczytuje i zapisuje pamięć podręczną oraz
//   udostępnia wczytany indeks wraz ze statystyką ponownego przetworzenia.
// Zależności: funkcje skrótu, systemu plików i ścieżek środowiska wykonawczego, typ kontekstu z sektora
//   rdzenia, rozpoznawanie języka z modułu languages, typ ustawień z modułu settings oraz wyznaczanie
//   symboli z modułu symbols.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { ToolContext } from "../core/index.ts";
import { languageFor } from "./languages.ts";
import type { LspSettings } from "./settings.ts";
import { canIndex, fileSymbols } from "./symbols.ts";
import type { CodeSymbol } from "./symbols.ts";

/** Typ dotyczy: wiersz symbolu w pliku pamięci podręcznej: nazwa, rodzaj, wiersz, kolumna, wiersz końcowy, kontener, sygnatura, widoczność. */
type SymbolRow = [string, string, number, number, number, string, string, number];

/** Typ dotyczy: zapis pliku w indeksie: czas zmiany (`m`), rozmiar (`s`) oraz wiersze symboli (`y`) służące do wykrycia dezaktualizacji. */
interface FileRecord {
  m: number;
  s: number;
  y: SymbolRow[];
}

/** Typ dotyczy: zawartość indeksu zapisywana w pamięci podręcznej: wersja formatu, korzeń projektu oraz zapisy plików według ścieżki względnej. */
interface IndexData {
  version: number;
  root: string;
  files: Record<string, FileRecord>;
}

/** Typ dotyczy: statystyka wczytania indeksu: liczba plików, liczba plików przetworzonych ponownie, liczba usuniętych oraz pochodzenie i ścieżka pamięci podręcznej. */
interface IndexStats {
  files: number;
  reparsed: number;
  removed: number;
  /** Czy indeks pochodził z pamięci podręcznej sesji (pamięć procesu albo plik). */
  cached: boolean;
  /** Czy lista plików została ucięta limitem Operatora. */
  truncated: boolean;
  path: string;
}

/** Typ dotyczy: wczytany indeks symboli: korzeń projektu, pełna lista symboli oraz statystyka wczytania. */
interface LoadedIndex {
  root: string;
  symbols: CodeSymbol[];
  stats: IndexStats;
}

const INDEX_VERSION = 2;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "__pycache__", "venv", ".venv"]);

function cacheName(root: string): string {
  return "lsp/index/" + createHash("sha256").update(root).digest("hex").slice(0, 16) + ".json";
}

function walk(root: string, limit: number): string[] {
  const found: string[] = [];
  const pending = [root];
  while (pending.length > 0 && found.length < limit) {
    const directory = pending.pop() ?? root;
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !SKIPPED_DIRECTORIES.has(entry.name)) pending.push(join(directory, entry.name));
      else if (entry.isFile()) found.push(join(directory, entry.name));
    }
  }
  return found;
}

/** Funkcja dotyczy: lista plików kodu pod korzeniem: `rg --files` z wykluczeniami katalogów pomijanych, a bez programu przejście po katalogach. */
async function sourceFiles(context: ToolContext, root: string, settings: LspSettings): Promise<{ paths: string[]; truncated: boolean }> {
  let listed: string[] | null = null;
  try {
    const globs = [...SKIPPED_DIRECTORIES].map((name) => "!**/" + name + "/**").flatMap((glob) => ["--glob", glob]);
    const outcome = await context.spawn({ argv: ["rg", "--files", "--hidden", "--no-messages", ...globs], cwd: root, captureChars: 8_000_000, timeoutMs: 30_000 });
    if (outcome.exitCode === 0 || outcome.exitCode === 1) listed = outcome.stdout.split("\n").filter((line) => line !== "").map((line) => join(root, line));
  } catch {
    listed = null;
  }
  const candidates = (listed ?? walk(root, settings.indexMaxFiles * 4)).filter((path) => canIndex(path) && languageFor(path) !== null).sort();
  return { paths: candidates.slice(0, settings.indexMaxFiles), truncated: candidates.length > settings.indexMaxFiles };
}

function toRow(symbol: CodeSymbol): SymbolRow {
  return [symbol.name, symbol.kind, symbol.line, symbol.column, symbol.end_line, symbol.container, symbol.signature, symbol.exported ? 1 : 0];
}

function fromRow(path: string, row: SymbolRow): CodeSymbol {
  return { name: row[0], kind: row[1], path, line: row[2], column: row[3], end_line: row[4], container: row[5], signature: row[6], exported: row[7] === 1 };
}

function parseFile(path: string, size: number, settings: LspSettings): SymbolRow[] {
  if (size > settings.fileBytesMax) return [];
  try {
    const text = readFileSync(path, "utf8");
    return text.includes("\u0000") ? [] : fileSymbols(path, text, languageFor(path) ?? "").map(toRow);
  } catch {
    return [];
  }
}

/** Klasa dotyczy: indeks symboli korzenia projektu w pamięci podręcznej sesji, odświeżany przyrostowo po `mtime` i rozmiarze plików. */
class SymbolIndex {
  readonly #memory = new Map<string, IndexData>();
  readonly #loading = new Map<string, Promise<LoadedIndex>>();

  /**
   * Wczytuje indeks symboli korzenia projektu, odświeżając go przyrostowo i łącząc równoległe wywołania
   * dla tego samego korzenia w jedną operację.
   *
   * @param context Kontekst wywołania z dostępem do katalogu sesji, strażnicy dostępu i uruchamiania programów.
   * @param root Korzeń projektu, którego indeks jest wczytywany.
   * @param settings Ustawienia Operatora wyznaczające limity liczby plików i rozmiaru pliku.
   * @returns Obietnica wczytanego indeksu symboli wraz ze statystyką.
   */
  load(context: ToolContext, root: string, settings: LspSettings): Promise<LoadedIndex> {
    const key = context.session.dir + "\n" + root;
    const running = this.#loading.get(key);
    if (running !== undefined) return running;
    const started = this.#refresh(context, key, root, settings).finally(() => this.#loading.delete(key));
    this.#loading.set(key, started);
    return started;
  }

  #stored(context: ToolContext, key: string, root: string): IndexData | null {
    const memory = this.#memory.get(key);
    if (memory !== undefined) return memory;
    try {
      const parsed = JSON.parse(readFileSync(context.session.path(...cacheName(root).split("/")), "utf8")) as IndexData;
      return parsed.version === INDEX_VERSION && parsed.root === root ? parsed : null;
    } catch {
      return null;
    }
  }

  async #refresh(context: ToolContext, key: string, root: string, settings: LspSettings): Promise<LoadedIndex> {
    const previous = this.#stored(context, key, root);
    const listing = await sourceFiles(context, root, settings);
    const data: IndexData = { version: INDEX_VERSION, root, files: {} };
    const symbols: CodeSymbol[] = [];
    let reparsed = 0;
    for (const path of listing.paths) {
      let stat;
      try {
        stat = statSync(path);
      } catch {
        continue;
      }
      const name = relative(root, path).split(sep).join("/");
      const known = previous?.files[name];
      const fresh = known !== undefined && known.m === stat.mtimeMs && known.s === stat.size;
      const record: FileRecord = fresh ? known : { m: stat.mtimeMs, s: stat.size, y: parseFile(path, stat.size, settings) };
      if (!fresh) {
        reparsed += 1;
        if (reparsed % 500 === 0) context.emit("indeks symboli: " + String(reparsed) + " plików");
      }
      data.files[name] = record;
      for (const row of record.y) symbols.push(fromRow(path, row));
    }
    const removed = previous === null ? 0 : Object.keys(previous.files).filter((name) => data.files[name] === undefined).length;
    this.#memory.set(key, data);
    const path = reparsed > 0 || removed > 0 || previous === null ? context.session.write(cacheName(root), JSON.stringify(data)) : context.session.path(...cacheName(root).split("/"));
    return { root, symbols, stats: { files: listing.paths.length, reparsed, removed, cached: previous !== null, truncated: listing.truncated, path } };
  }
}

export { SymbolIndex };
export type { LoadedIndex, IndexStats };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
