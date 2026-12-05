// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/memory-file.ts
// Responsibility:   Moduł memory-file.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/memory-file — pliki pamięci w formacie markdown.
 *
 * Odpowiedzialność: moduł serializuje i odczytuje pliki pamięci z blokiem frontmatter, składa i
 * parsuje indeks ze wskaźnikami do plików tematycznych, przycina indeks do limitów wierszy i bajtów,
 * waliduje ścieżkę i treść wpisu oraz zapisuje pliki atomowo wraz z aktualizacją wskaźników indeksu.
 *
 * Zależności: moduł korzysta z typu wyniku modułu współdzielonego, z typu konfiguracji
 * `MemoryConfig` modułu `keys` oraz z modułów `node:fs/promises` i `node:path`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { MemoryConfig } from "./keys.ts";

/**
 * Typ dotyczy: rodzaj wpisu pamięci: wpis o użytkowniku, o uwagach zwrotnych, o projekcie albo o odnośniku.
 */
type MemoryType = "user" | "feedback" | "project" | "reference";

/**
 * Stała dotyczy: zbiór dopuszczalnych rodzajów wpisów pamięci.
 */
const MEMORY_TYPES: readonly MemoryType[] = ["user", "feedback", "project", "reference"];

/**
 * Typ dotyczy: metadane pliku pamięci: nazwa, opis oraz rodzaj wpisu.
 */
interface MemoryFrontmatter {
  readonly name: string;
  readonly description: string;
  readonly type: MemoryType;
}

/**
 * Typ dotyczy: plik pamięci: nazwa pliku, metadane oraz treść wpisu.
 */
interface MemoryFile {
  readonly fileName: string;
  readonly frontmatter: MemoryFrontmatter;
  readonly body: string;
}

/** Składa plik pamięci: blok frontmatter z nazwą, opisem oraz rodzajem i typem wpisu w polu `metadata`, a po pustym wierszu treść wpisu. */
function serializeMemoryFile(frontmatter: MemoryFrontmatter, body: string): string {
  return ["---", `name: ${frontmatter.name}`, `description: ${frontmatter.description}`, "metadata:", "  node_type: memory", `  type: ${frontmatter.type}`, "---", "", body.trim(), ""].join("\n");
}

/** Pole `type` jest czytane z `metadata` albo z najwyższego poziomu frontmatter. */
function parseMemoryFile(fileName: string, text: string): Result<MemoryFile, Error> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return err(new Error(`${fileName}: memory file has no frontmatter`));
  const fields = new Map<string, string>();
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0) fields.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  const type = fields.get("type");
  if (!MEMORY_TYPES.includes(type as MemoryType)) return err(new Error(`${fileName}: memory type must be one of ${MEMORY_TYPES.join(", ")}`));
  return ok({ fileName, frontmatter: { name: fields.get("name") ?? basename(fileName, ".md"), description: fields.get("description") ?? "", type: type as MemoryType }, body: match[2] ?? "" });
}

/**
 * Typ dotyczy: pozycja indeksu pamięci: tytuł, nazwa pliku wpisu oraz krótki opis.
 */
interface IndexEntry {
  readonly title: string;
  readonly file: string;
  readonly hook: string;
}

/**
 * Formatuje pozycję indeksu pamięci jako wiersz listy. Wiersz dłuższy od limitu konfiguracji
 * jest skracany i kończony wielokropkiem.
 *
 * @param entry Pozycja indeksu do sformatowania.
 * @param config Konfiguracja pamięci z największą długością wiersza indeksu.
 * @returns Wiersz indeksu w postaci tekstu.
 */
function formatIndexEntry(entry: IndexEntry, config: MemoryConfig): string {
  const line = `- [${entry.title}](${entry.file}) — ${entry.hook}`;
  return line.length <= config.indexEntryMaxChars ? line : line.slice(0, config.indexEntryMaxChars - 1) + "…";
}

/**
 * Odczytuje pozycje indeksu pamięci z tekstu; wiersze niepasujące do formatu listy są pomijane.
 *
 * @param text Treść indeksu pamięci.
 * @returns Lista odczytanych pozycji indeksu.
 */
function parseIndex(text: string): readonly IndexEntry[] {
  const entries: IndexEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^-\s+\[([^\]]+)\]\(([^)]+)\)\s*(?:[—-]\s*(.*))?$/.exec(line.trim());
    if (match) entries.push({ title: match[1] ?? "", file: match[2] ?? "", hook: (match[3] ?? "").trim() });
  }
  return entries;
}

/**
 * Typ dotyczy: indeks pamięci po przycięciu do limitów wraz z liczbą wierszy, liczbą bajtów oraz znacznikami
 * przycięcia według wierszy i według bajtów.
 */
interface TruncatedIndex {
  readonly content: string;
  readonly lineCount: number;
  readonly byteCount: number;
  readonly wasLineTruncated: boolean;
  readonly wasByteTruncated: boolean;
}

/**
 * Przycina tekst indeksu do limitów wierszy i bajtów: cięcie następuje po ostatnim końcu wiersza
 * przed limitem bajtów, a dołączone ostrzeżenie wskazuje pierwszy ucięty wiersz.
 */
function truncateIndex(text: string, config: MemoryConfig, indexName: string): TruncatedIndex {
  const trimmed = text.trim();
  const lines = trimmed === "" ? [] : trimmed.split("\n");
  const byteCount = Buffer.byteLength(trimmed, "utf8");
  const wasLineTruncated = lines.length > config.indexMaxLines;
  const wasByteTruncated = byteCount > config.indexMaxBytes;
  if (!wasLineTruncated && !wasByteTruncated) return { content: trimmed, lineCount: lines.length, byteCount, wasLineTruncated, wasByteTruncated };
  let kept = wasLineTruncated ? lines.slice(0, config.indexMaxLines).join("\n") : trimmed;
  if (Buffer.byteLength(kept, "utf8") > config.indexMaxBytes) {
    const cut = kept.lastIndexOf("\n", config.indexMaxBytes);
    kept = kept.slice(0, cut > 0 ? cut : config.indexMaxBytes);
  }
  const keptLines = kept !== "" && trimmed[kept.length] === "\n" ? kept.split("\n").length : 0;
  const firstCut = (lines[keptLines] ?? "").trim();
  const where = keptLines === 0 ? `everything after the first ${kept.length} characters of line 1 was cut off` : `${lines.length - keptLines} of ${lines.length} lines were cut off, starting at line ${keptLines + 1}${firstCut ? ` ("${firstCut.slice(0, 80)}")` : ""}`;
  const size = wasByteTruncated && !wasLineTruncated ? `${byteCount} bytes (limit: ${config.indexMaxBytes}) — index entries are too long` : wasLineTruncated && !wasByteTruncated ? `${lines.length} lines (limit: ${config.indexMaxLines})` : `${lines.length} lines and ${byteCount} bytes`;
  const warning = `${indexName} is ${size}. Only part of it was loaded: ${where}. Keep index entries to one line under ~${config.indexEntryMaxChars} chars; move detail into topic files.`;
  return { content: `${kept}\n\n> WARNING: ${warning}`, lineCount: lines.length, byteCount, wasLineTruncated, wasByteTruncated };
}

/** Typ dotyczy: kody przyczyn odrzucenia zapisu wpisu pamięci. */
type RejectReason = "content_too_large" | "invalid_path";

/** Ścieżka musi być już w NFC, bo normalizacja po zapisie rozjechałaby nazwę pliku z indeksem. */
function validateEntryPath(path: string, config: MemoryConfig): Result<string, RejectReason> {
  if (Buffer.byteLength(path, "utf8") > config.pathMaxBytes) return err("invalid_path");
  const segments = path.split("/");
  if (segments.length > config.pathMaxSegments) return err("invalid_path");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return err("invalid_path");
  if (/[\p{Cc}\p{Cf}]/u.test(path)) return err("invalid_path");
  if (path.normalize("NFC") !== path) return err("invalid_path");
  return ok(path);
}

/**
 * Sprawdza treść wpisu pamięci pod kątem największego rozmiaru.
 *
 * @param content Treść wpisu.
 * @param config Konfiguracja pamięci z największym rozmiarem wpisu w bajtach.
 * @returns Wynik pomyślny z treścią albo błąd z przyczyną odrzucenia.
 */
function validateEntryContent(content: string, config: MemoryConfig): Result<string, RejectReason> {
  if (Buffer.byteLength(content, "utf8") > config.entryMaxBytes) return err("content_too_large");
  return ok(content);
}

/**
 * Zapisuje plik atomowo: treść trafia do pliku tymczasowego, który następnie zastępuje plik
 * docelowy. Brakujące katalogi nadrzędne są tworzone.
 *
 * @param path Bezwzględna ścieżka pliku docelowego.
 * @param content Treść pliku.
 * @throws Error przekazywany z operacji systemu plików; plik tymczasowy jest wówczas usuwany.
 */
async function writeAtomic(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, content, "utf8");
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Typ dotyczy: wynik odczytu katalogu pamięci: przycięty indeks, wczytane pliki oraz błędy odczytu
 * poszczególnych plików.
 */
interface MemoryDirectory {
  readonly index: TruncatedIndex | null;
  readonly files: readonly MemoryFile[];
  readonly errors: readonly { file: string; error: string }[];
}

/** Nieistniejący katalog daje pusty wynik. */
async function readMemoryDirectory(dir: string, config: MemoryConfig): Promise<MemoryDirectory> {
  let names: string[];
  try {
    names = (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith(".md")).map((entry) => entry.name);
  } catch {
    return { index: null, files: [], errors: [] };
  }
  const files: MemoryFile[] = [];
  const errors: { file: string; error: string }[] = [];
  let index: TruncatedIndex | null = null;
  for (const name of names.sort()) {
    const text = await readFile(join(dir, name), "utf8");
    if (name === config.indexFile) {
      index = truncateIndex(text, config, config.indexFile);
      continue;
    }
    const parsed = parseMemoryFile(name, text);
    if (parsed.ok) files.push(parsed.value);
    else errors.push({ file: name, error: parsed.error.message });
  }
  return { index, files, errors };
}

/**
 * Zapisuje wpis pamięci dwuetapowo: najpierw plik tematyczny, a następnie wskaźnik w indeksie,
 * o ile wskaźnik o tej nazwie pliku jeszcze w indeksie nie występuje.
 */
async function saveMemoryEntry(dir: string, fileName: string, frontmatter: MemoryFrontmatter, body: string, config: MemoryConfig): Promise<Result<string, RejectReason>> {
  const path = validateEntryPath(fileName, config);
  if (!path.ok) return path;
  const content = validateEntryContent(body, config);
  if (!content.ok) return content;
  await writeAtomic(join(dir, fileName), serializeMemoryFile(frontmatter, body));
  const indexPath = join(dir, config.indexFile);
  const existing = await readFile(indexPath, "utf8").catch(() => "");
  if (!parseIndex(existing).some((entry) => entry.file === fileName)) {
    const line = formatIndexEntry({ title: frontmatter.name, file: fileName, hook: frontmatter.description }, config);
    await writeAtomic(indexPath, existing.trimEnd() === "" ? `${line}\n` : `${existing.trimEnd()}\n${line}\n`);
  }
  return ok(join(dir, fileName));
}

/** Usuwa plik tematyczny i jego wskaźnik z indeksu; brak pliku nie jest błędem. */
async function removeMemoryEntry(dir: string, fileName: string, config: MemoryConfig): Promise<Result<string, RejectReason>> {
  const path = validateEntryPath(fileName, config);
  if (!path.ok) return path;
  await rm(join(dir, fileName), { force: true });
  const indexPath = join(dir, config.indexFile);
  const existing = await readFile(indexPath, "utf8").catch(() => "");
  const kept = existing.split(/\r?\n/).filter((line) => parseIndex(line)[0]?.file !== fileName);
  if (existing !== "" && kept.length !== existing.split(/\r?\n/).length) await writeAtomic(indexPath, kept.join("\n"));
  return ok(join(dir, fileName));
}

/** Buduje wykaz plików tematycznych dla polecenia wyciągu, po jednym wierszu na plik: typ wpisu, nazwa pliku, czas ostatniej zmiany oraz opis. */
async function memoryManifest(dir: string, config: MemoryConfig): Promise<string> {
  const directory = await readMemoryDirectory(dir, config);
  const lines: string[] = [];
  for (const file of directory.files) {
    const changed = await stat(join(dir, file.fileName)).then((info) => new Date(info.mtimeMs).toISOString(), () => "");
    const head = `- [${file.frontmatter.type}] ${file.fileName}${changed === "" ? "" : ` (${changed})`}`;
    lines.push(file.frontmatter.description === "" ? head : `${head}: ${file.frontmatter.description}`);
  }
  return lines.join("\n");
}

export { MEMORY_TYPES, serializeMemoryFile, parseMemoryFile, formatIndexEntry, parseIndex, truncateIndex, validateEntryPath, validateEntryContent, writeAtomic, readMemoryDirectory, saveMemoryEntry, removeMemoryEntry, memoryManifest };
export type { MemoryType, MemoryFrontmatter, MemoryFile, IndexEntry, TruncatedIndex, RejectReason, MemoryDirectory };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
