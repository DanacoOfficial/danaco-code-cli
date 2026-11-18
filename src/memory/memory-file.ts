// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł plików pamięci. Odpowiada za trwałość pamięci w plikach markdown: frontmatter wpisu
// (nazwa, opis, typ), indeks pamięci z jednowierszowymi wskaźnikami, przycinanie indeksu do limitów
// z ostrzeżeniem, walidację ścieżek i rozmiaru oraz zapis atomowy przez plik tymczasowy i rename.

import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { MemoryConfig } from "./keys.ts";

// --- Typy pamięci i frontmatter pliku ---
/**
 * Typ pamięci z pierwowzoru: o użytkowniku, zwrotna (feedback), o projekcie, odwołanie do systemu
 * zewnętrznego (reference).
 */
type MemoryType = "user" | "feedback" | "project" | "reference";

/**
 * Lista typów pamięci w kolejności prezentacji.
 */
const MEMORY_TYPES: readonly MemoryType[] = ["user", "feedback", "project", "reference"];

/**
 * Frontmatter pliku pamięci: nazwa, jednowierszowy opis i typ.
 */
interface MemoryFrontmatter {
  readonly name: string;
  readonly description: string;
  readonly type: MemoryType;
}

/**
 * Plik pamięci po odczycie: nazwa pliku, frontmatter i treść.
 */
interface MemoryFile {
  readonly fileName: string;
  readonly frontmatter: MemoryFrontmatter;
  readonly body: string;
}

/**
 * Serializuje frontmatter i treść do postaci zapisywanej w pliku markdown.
 */
function serializeMemoryFile(frontmatter: MemoryFrontmatter, body: string): string {
  return ["---", `name: ${frontmatter.name}`, `description: ${frontmatter.description}`, `type: ${frontmatter.type}`, "---", body.trim(), ""].join("\n");
}

/**
 * Parsuje plik pamięci: frontmatter między wierszami "---" z polami name, description i type;
 * brak frontmatteru albo nieznany typ daje błąd.
 */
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

// --- Indeks pamięci: wpisy jednowierszowe i przycinanie ---
/**
 * Jeden wpis indeksu: tytuł, nazwa pliku i jednowierszowy opis.
 */
interface IndexEntry {
  readonly title: string;
  readonly file: string;
  readonly hook: string;
}

/**
 * Buduje wiersz indeksu w formacie "- [Title](file.md) — hook" i przycina go do limitu znaków.
 */
function formatIndexEntry(entry: IndexEntry, config: MemoryConfig): string {
  const line = `- [${entry.title}](${entry.file}) — ${entry.hook}`;
  return line.length <= config.indexEntryMaxChars ? line : line.slice(0, config.indexEntryMaxChars - 1) + "…";
}

/**
 * Parsuje wiersze indeksu w formacie wskaźnika; wiersze w innym formacie są pomijane.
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
 * Wynik przycięcia indeksu: treść (z ostrzeżeniem, gdy ucięto), liczby wierszy i bajtów oraz flagi.
 */
interface TruncatedIndex {
  readonly content: string;
  readonly lineCount: number;
  readonly byteCount: number;
  readonly wasLineTruncated: boolean;
  readonly wasByteTruncated: boolean;
}

/**
 * Przycina indeks pamięci do limitu wierszy i bajtów jak pierwowzór: ucięcie po ostatnim końcu
 * wiersza przed limitem bajtów, ostrzeżenie z liczbą uciętych wierszy i pierwszym uciętym
 * wierszem (do 80 znaków), bez zmian gdy mieści się w limitach.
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

// --- Walidacja ścieżek i treści wpisów ---
/**
 * Przyczyny odrzucenia zapisu pamięci, zgodne z kodami pierwowzoru.
 */
type RejectReason = "content_too_large" | "invalid_path" | "content_secret";

/**
 * Sprawdza ścieżkę względną wpisu: limit bajtów, limit segmentów, brak segmentów "." i "..",
 * brak znaków sterujących i formatujących, normalizacja NFC.
 */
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
 * Wzorce wyglądające na poświadczenia: klucze API i tokeny; dopasowanie odrzuca zapis.
 */
const SECRET_PATTERNS: readonly RegExp[] = [/sk-[A-Za-z0-9_-]{16,}/, /AKIA[0-9A-Z]{16}/, /ghp_[A-Za-z0-9]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

/**
 * Sprawdza treść wpisu: limit bajtów i brak poświadczeń.
 */
function validateEntryContent(content: string, config: MemoryConfig): Result<string, RejectReason> {
  if (Buffer.byteLength(content, "utf8") > config.entryMaxBytes) return err("content_too_large");
  if (SECRET_PATTERNS.some((pattern) => pattern.test(content))) return err("content_secret");
  return ok(content);
}

// --- Zapis atomowy i odczyt katalogu pamięci ---
/**
 * Zapisuje plik atomowo: treść trafia do pliku tymczasowego obok celu, potem rename; katalog
 * jest tworzony w razie potrzeby.
 */
async function writeAtomic(path: string, content: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, content, "utf8");
  await rename(temporary, path);
}

/**
 * Zawartość katalogu pamięci: indeks (po przycięciu) oraz poprawne pliki pamięci i błędy
 * parsowania.
 */
interface MemoryDirectory {
  readonly index: TruncatedIndex | null;
  readonly files: readonly MemoryFile[];
  readonly errors: readonly { file: string; error: string }[];
}

/**
 * Czyta katalog pamięci: indeks według nazwy z konfiguracji i wszystkie pliki .md poza indeksem;
 * nieistniejący katalog daje pusty wynik.
 */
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
 * Zapisuje wpis pamięci dwuetapowo jak pierwowzór: plik tematyczny z frontmatterem, potem wskaźnik
 * w indeksie (dopisany, gdy go nie ma). Zwraca ścieżkę pliku albo przyczynę odrzucenia.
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

export { MEMORY_TYPES, serializeMemoryFile, parseMemoryFile, formatIndexEntry, parseIndex, truncateIndex, validateEntryPath, validateEntryContent, SECRET_PATTERNS, writeAtomic, readMemoryDirectory, saveMemoryEntry };
export type { MemoryType, MemoryFrontmatter, MemoryFile, IndexEntry, TruncatedIndex, RejectReason, MemoryDirectory };
