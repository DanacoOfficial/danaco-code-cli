// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł indeksu lokalnego. Odpowiada za przegląd plików źródłowych pod korzeniem (z pominięciem
// katalogów zbędnych i chronionych), budowę indeksu symboli (ast, ctags, regex), wyszukiwanie
// po nazwie z porządkiem trafień, identyfikator na pozycji i wystąpienia słowa.

import * as fs from "node:fs";
import * as path from "node:path";
import { isProtected } from "./guard.ts";
import { isRegular, readText as readLimited } from "./files.ts";
import { languageFor } from "./servers.ts";
import { pythonSymbols } from "./symbols-python.ts";
import { ctagsAvailable, ctagsSymbols, normalizeKind, regexSymbols, REGEX_RULES } from "./symbols-regex.ts";
import type { CodeSymbol } from "./symbols-regex.ts";
import type { LspSettings } from "./settings.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Kontekst analizy lokalnej ---
/**
 * Kontekst indeksu: ustawienia, katalog roboczy i środowisko dla ochrony ścieżek oraz zgoda na
 * uruchamianie procesów zewnętrznych (`ctags`).
 */
interface LocalContext {
  settings: LspSettings;
  cwd: string;
  env: EnvSource;
  execAllowed: boolean;
}

/** Katalogi pomijane przy przeglądzie. */
const SKIP_DIRECTORIES = new Set([".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", ".tox", ".mypy_cache", ".pytest_cache", "dist", "build", "target", ".worktrees", ".idea", ".vscode"]);

/** Identyfikator w kodzie (z dozwolonym `$`). */
const WORD = /[A-Za-z_$][\w$]*/g;

// --- Odczyt i symbole pojedynczego pliku ---
/** Treść zwykłego pliku do `MAX_FILE_BYTES` albo `null`. */
function readText(filePath: string, context: LocalContext): string | null {
  return readLimited(filePath, context.settings.MAX_FILE_BYTES);
}

/** Dopasowanie w stylu `fnmatch`: `*` (także przez `/`), `?`, klasy znaków `[...]`. */
function fnmatch(name: string, glob: string): boolean {
  let pattern = "";
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index]!;
    if (char === "*") pattern += ".*";
    else if (char === "?") pattern += ".";
    else if (char === "[") {
      const close = glob.indexOf("]", index + 1);
      if (close < 0) pattern += "\\[";
      else {
        let body = glob.slice(index + 1, close);
        if (body.startsWith("!")) body = "^" + body.slice(1);
        pattern += "[" + body.replace(/\\/g, "\\\\") + "]";
        index = close;
      }
    } else pattern += char.replace(/[.+^${}()|\\]/g, "\\$&");
  }
  return new RegExp("^" + pattern + "$", "s").test(name);
}

/**
 * Symbole pliku i źródło analizy: `ast` dla Pythona, `ctags` gdy dostępny i coś zwrócił, `regex`
 * dla języka z regułami, inaczej `none` (także plik nieczytelny).
 */
function fileSymbols(filePath: string, context: LocalContext, text?: string | null): { symbols: CodeSymbol[]; source: string } {
  const language = languageFor(filePath);
  const content = text === undefined ? readText(filePath, context) : text;
  if (content === null) return { symbols: [], source: "none" };
  if (language === "python") return { symbols: pythonSymbols(filePath, content), source: "ast" };
  const tagged = context.execAllowed ? ctagsSymbols([filePath], context.settings, context.env) : [];
  if (tagged.length > 0) return { symbols: tagged, source: "ctags" };
  if (language !== null && language in REGEX_RULES) return { symbols: regexSymbols(filePath, content, language), source: "regex" };
  return { symbols: [], source: "none" };
}

// --- Przegląd plików ---
/**
 * Pliki źródłowe pod `root` w porządku nazw: bez katalogów pomijanych i chronionych, tylko zwykłe
 * pliki do limitu rozmiaru, zawężone językiem i wzorcem (ścieżka względna albo nazwa), najwyżej
 * `MAX_FILES`. Plik jako `root` daje listę z nim samym.
 */
function iterFiles(root: string, context: LocalContext, glob = "", language = ""): string[] {
  let rootInfo: fs.Stats;
  try {
    rootInfo = fs.statSync(root);
  } catch {
    return [];
  }
  if (rootInfo.isFile()) return [root];
  const result: string[] = [];
  const limit = context.settings.MAX_FILES;
  const walk = (directory: string): boolean => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return false;
    }
    const names = entries.map((entry) => entry.name).sort();
    for (const name of names) {
      const entry = entries.find((item) => item.name === name)!;
      if (entry.isDirectory()) continue;
      const filePath = path.join(directory, name);
      const fileLanguage = languageFor(filePath);
      if (fileLanguage === null || (language && fileLanguage !== language)) continue;
      if (glob && !fnmatch(path.relative(root, filePath), glob) && !fnmatch(name, glob)) continue;
      if (!isRegular(filePath, context.settings.MAX_FILE_BYTES) || isProtected(filePath, context.cwd, context.env)) continue;
      result.push(filePath);
      if (result.length >= limit) return true;
    }
    for (const name of names) {
      const entry = entries.find((item) => item.name === name)!;
      if (!entry.isDirectory() || SKIP_DIRECTORIES.has(name)) continue;
      const child = path.join(directory, name);
      if (isProtected(child, context.cwd, context.env)) continue;
      if (walk(child)) return true;
    }
    return false;
  };
  walk(root);
  return result;
}

// --- Indeks i wyszukiwanie ---
/** Wynik indeksowania: symbole, liczba plików wg źródła i czy ucięto liczbę plików. */
interface IndexResult {
  symbols: CodeSymbol[];
  sources: Record<string, number>;
  filesCapped: boolean;
}

/**
 * Wszystkie symbole pod `root`: Python przez `ast`, pozostałe pliki jednym wywołaniem `ctags`,
 * a bez ctags (albo gdy nic nie zwrócił) regex per plik.
 */
function index(root: string, context: LocalContext, glob = "", language = ""): IndexResult {
  const files = iterFiles(root, context, glob, language);
  const symbols: CodeSymbol[] = [];
  const sources: Record<string, number> = {};
  const other: string[] = [];
  for (const filePath of files) {
    if (languageFor(filePath) === "python") {
      const text = readText(filePath, context);
      if (text !== null) {
        symbols.push(...pythonSymbols(filePath, text));
        sources["ast"] = (sources["ast"] ?? 0) + 1;
      }
    } else other.push(filePath);
  }
  const tagged = other.length > 0 && context.execAllowed && ctagsAvailable(context.env) ? ctagsSymbols(other, context.settings, context.env) : [];
  if (tagged.length > 0) {
    symbols.push(...tagged);
    sources["ctags"] = other.length;
  } else {
    for (const filePath of other) {
      const text = readText(filePath, context);
      if (text !== null) {
        symbols.push(...regexSymbols(filePath, text, languageFor(filePath) ?? ""));
        sources["regex"] = (sources["regex"] ?? 0) + 1;
      }
    }
  }
  return { symbols, sources, filesCapped: files.length >= context.settings.MAX_FILES };
}

/** Tryb dopasowania nazwy symbolu. */
type MatchMode = "substring" | "prefix" | "exact" | "regex";

/** Czy nazwa pasuje do zapytania w danym trybie; puste zapytanie pasuje do wszystkiego. */
function matches(name: string, query: string, mode: MatchMode): boolean {
  if (query.length === 0) return true;
  if (mode === "exact") return name === query;
  if (mode === "prefix") return name.toLowerCase().startsWith(query.toLowerCase());
  if (mode === "regex") return new RegExp(query).test(name);
  return name.toLowerCase().includes(query.toLowerCase());
}

/** Parametry wyszukiwania symboli. */
interface SearchOptions {
  kind?: string;
  mode?: MatchMode;
  glob?: string;
  language?: string;
  limit?: number;
}

/** Wynik wyszukiwania: trafienia do limitu, liczba wszystkich, źródła i flagi ucięcia. */
interface SearchResult {
  symbols: CodeSymbol[];
  total: number;
  truncated: boolean;
  sources: Record<string, number>;
  filesCapped: boolean;
}

/**
 * Wyszukuje symbole po nazwie; wyniki uporządkowane: dokładne, prefiksowe, reszta, potem ścieżka i
 * wiersz. Tryb `regex` z niepoprawnym wyrażeniem rzuca `SyntaxError` przed indeksowaniem.
 */
function search(root: string, query: string, context: LocalContext, options: SearchOptions = {}): SearchResult {
  const mode = options.mode ?? "substring";
  if (mode === "regex") new RegExp(query);
  const wanted = normalizeKind(options.kind ?? "");
  const limit = options.limit ?? context.settings.SEARCH_DEFAULT_LIMIT;
  const indexed = index(root, context, options.glob ?? "", options.language ?? "");
  const hits = indexed.symbols.filter((item) => matches(item.name, query, mode) && (!wanted || item.kind === wanted));
  const lowered = query.toLowerCase();
  const rank = (item: CodeSymbol): [number, number] => [item.name === query ? 0 : 1, item.name.toLowerCase().startsWith(lowered) ? 0 : 1];
  hits.sort((a, b) => {
    const [exactA, prefixA] = rank(a);
    const [exactB, prefixB] = rank(b);
    if (exactA !== exactB) return exactA - exactB;
    if (prefixA !== prefixB) return prefixA - prefixB;
    if (a.path !== b.path) return a.path < b.path ? -1 : 1;
    return a.line - b.line;
  });
  return { symbols: hits.slice(0, limit), total: hits.length, truncated: hits.length > limit, sources: indexed.sources, filesCapped: indexed.filesCapped };
}

// --- Identyfikator na pozycji i wystąpienia słowa ---
/** Identyfikator w wierszu (numeracja od 1) obejmujący kolumnę albo kończący się tuż przed nią. */
function wordAt(text: string, line: number, column: number): string {
  const lines = text.split(/\r\n|\r|\n/);
  if (line < 1 || line > lines.length) return "";
  const content = lines[line - 1]!;
  const position = Math.max(0, Math.min(column - 1, content.length));
  for (const match of content.matchAll(WORD)) {
    const start = match.index ?? 0;
    if (start <= position && position <= start + match[0].length) return match[0];
  }
  return "";
}

/** Wystąpienie słowa: plik, wiersz, kolumna i przycięty tekst wiersza. */
interface WordUse {
  path: string;
  line: number;
  column: number;
  text: string;
}

/** Wystąpienia identyfikatora jako całego słowa pod `root` (dla `references`), do `limit`. */
function findUses(root: string, word: string, context: LocalContext, options: { glob?: string; language?: string; limit?: number } = {}): WordUse[] {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp("(?<![\\w$])" + escaped + "(?![\\w$])", "g");
  const limit = options.limit ?? context.settings.DEFAULT_LIMIT;
  const uses: WordUse[] = [];
  for (const filePath of iterFiles(root, context, options.glob ?? "", options.language ?? "")) {
    const text = readText(filePath, context);
    if (text === null) continue;
    const lines = text.split(/\r\n|\r|\n/);
    for (let number = 0; number < lines.length; number++) {
      const line = lines[number]!;
      for (const match of line.matchAll(pattern)) {
        uses.push({ path: filePath, line: number + 1, column: (match.index ?? 0) + 1, text: line.trim().slice(0, context.settings.TEXT_PREVIEW_CHARS) });
        if (uses.length >= limit) return uses;
      }
    }
  }
  return uses;
}

export { SKIP_DIRECTORIES, readText, fnmatch, fileSymbols, iterFiles, index, matches, search, wordAt, findUses };
export type { LocalContext, IndexResult, MatchMode, SearchOptions, SearchResult, WordUse };
