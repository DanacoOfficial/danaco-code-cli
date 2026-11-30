// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/walk (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przechodzi drzewo katalogów oraz czyta wykaz plików z indeksu
//   repozytorium kontroli wersji, stosując zestawy wykluczanych katalogów, reguły wykluczeń
//   w składni zbliżonej do gitignore, limit liczby wpisów oraz reakcję na sygnał zatrzymania.
//   Udostępnia także rozdzielanie wzorców glob, odczyt metadanów wpisu i ocenę trafności ścieżki.
// Zależności: moduły `node:fs` i `node:path` oraz typ kontekstu z sektora rdzenia narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, lstatSync, readdirSync } from "node:fs";
import type { Dirent } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";

/** Rodzaj wpisu systemu plików: plik zwykły (`f`), katalog (`d`) albo dowiązanie symboliczne (`l`). */
type EntryType = "f" | "d" | "l";

/** Wpis drzewa przed odczytem metadanych: ścieżka względna wobec korzenia i typ. */
interface Candidate {
  rel: string;
  type: EntryType;
  /** Metadane odczytane razem z wykazem celu zdalnego; wpis lokalny ich nie niesie. */
  meta?: { size: number; mtimeMs: number; mode: number };
}

/** Wpis z metadanymi `lstat`. */
interface Entry extends Candidate {
  path: string;
  size: number;
  mtimeMs: number;
  mode: number;
  /** Wpis leży na celu zdalnym: jego treści nie czyta się z dysku hosta lokalnego. */
  remote?: true;
}

/** Parametry przejścia drzewa i doboru wpisów: korzeń, obsługa wpisów ukrytych, głębokość, blokady i limit. */
interface ListOptions {
  root: string;
  includeHidden: boolean;
  /** Największa głębokość podkatalogów; 0 oznacza brak limitu. */
  maxDepth: number;
  blockedNames: ReadonlySet<string>;
  excluded: (rel: string) => boolean;
  maxEntries: number;
}

/** Katalog oczekujący na przejście: ścieżka względna i głębokość. */
interface Level {
  rel: string;
  depth: number;
}

interface ExcludeRule {
  negate: boolean;
  matches: (rel: string) => boolean;
}

/** Wynik przejścia: wykaz wpisów, liczba przejrzanych pozycji, znacznik ograniczenia i źródło wykazu. */
interface Listing {
  candidates: Candidate[];
  scanned: number;
  truncated: boolean;
  /** Źródło wykazu: przejście drzewa albo indeks repozytorium git. */
  source: "walk" | "git";
}

/** Zestawy nazw katalogów wykluczanych z przejścia, pogrupowane według przeznaczenia (kontrola wersji, zależności, wyniki budowy, pamięci podręczne). */
const EXCLUDE_PRESETS: Readonly<Record<string, readonly string[]>> = {
  vcs: [".git", ".hg", ".svn", ".jj"],
  deps: ["node_modules", ".venv", "venv", "vendor", "bower_components", ".tox", "site-packages"],
  build: ["dist", "build", "target", "out", ".next", ".nuxt", ".output", "coverage"],
  cache: ["__pycache__", ".cache", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".gradle", ".turbo", ".parcel-cache"],
};
/** Wyrażenie regularne wykrywające w tekście znaki wieloznaczne wzorca glob. */
const GLOB_CHARS = /[*?[\]{}]/;
const YIELD_EVERY = 4000;
const PROGRESS_EVERY = 20_000;
const GIT_CAPTURE_CHARS = 64_000_000;

/** Rozdziela wzorzec na katalog stały i część z symbolami wieloznacznymi; wzorzec bezwzględny wyznacza własny korzeń. */
function splitPattern(pattern: string, base: string): { root: string; pattern: string } {
  const parts = pattern.split("/");
  const fixed: string[] = [];
  while (parts.length > 1 && !GLOB_CHARS.test(parts[0] ?? "")) fixed.push(parts.shift() ?? "");
  const prefix = fixed.join("/");
  if (isAbsolute(pattern)) return { root: resolve(prefix === "" ? "/" : prefix), pattern: parts.join("/") };
  return { root: prefix === "" ? base : resolve(base, prefix), pattern: parts.join("/") };
}

/**
 * Rozstrzyga, czy wzorzec zawiera człon odwołujący się do wpisu ukrytego (nazwa rozpoczynająca się kropką).
 *
 * @param pattern Wzorzec ścieżki z członami rozdzielonymi ukośnikiem.
 * @returns Prawda, gdy przynajmniej jeden człon wzorca wskazuje wpis ukryty.
 */
function hasHiddenSegment(pattern: string): boolean {
  return pattern.split("/").some((part) => part.startsWith(".") && part !== "." && part !== "..");
}

/**
 * Buduje regułę wykluczenia w składni zbliżonej do gitignore: wzorzec zawierający ukośnik dotyczy
 * ścieżki, a wzorzec bez ukośnika nazwy dowolnego członu ścieżki; przedrostek `!` oznacza regułę
 * przywracającą wpis.
 *
 * @param raw Surowy wzorzec wykluczenia.
 * @returns Reguła wykluczenia albo wartość `null`, gdy wzorzec jest pusty.
 */
function excludeRule(raw: string): ExcludeRule | null {
  const negate = raw.startsWith("!");
  const pattern = (negate ? raw.slice(1) : raw).replace(/^\//, "").replace(/\/$/, "");
  if (pattern === "") return null;
  if (pattern.includes("/")) {
    const globs = [new Bun.Glob(pattern), new Bun.Glob(pattern + "/**")];
    return { negate, matches: (rel) => globs.some((glob) => glob.match(rel)) };
  }
  const glob = new Bun.Glob(pattern);
  return { negate, matches: (rel) => rel.split("/").some((part) => glob.match(part)) };
}

/** Test wykluczenia: rozstrzyga ostatnia pasująca reguła, jak w gitignore; wpis wewnątrz wykluczonego katalogu nie jest przywracany. */
function excludeTest(patterns: readonly string[]): (rel: string) => boolean {
  const rules = patterns.map(excludeRule).filter((rule): rule is ExcludeRule => rule !== null);
  if (rules.length === 0) return () => false;
  return (rel) => {
    let excluded = false;
    for (const rule of rules) if (rule.matches(rel)) excluded = !rule.negate;
    return excluded;
  };
}

/**
 * Składa zbiór nazw katalogów zablokowanych na podstawie wskazanych zestawów wykluczanych katalogów.
 *
 * @param presets Lista nazw zestawów wykluczanych katalogów.
 * @returns Zbiór nazw katalogów pomijanych podczas przejścia.
 */
function blockedNames(presets: readonly string[]): Set<string> {
  return new Set(presets.flatMap((preset) => EXCLUDE_PRESETS[preset] ?? []));
}

function typeOf(entry: Dirent): EntryType | null {
  if (entry.isSymbolicLink()) return "l";
  if (entry.isDirectory()) return "d";
  return entry.isFile() ? "f" : null;
}

function readDirectory(path: string): Dirent[] {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch {
    return [];
  }
}

function pause(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

/** Przechodzi drzewo katalogów bez wchodzenia w dowiązania; kończy po limicie wpisów Operatora albo sygnale zatrzymania. */
async function listTree(context: ToolContext, options: ListOptions): Promise<Listing> {
  const candidates: Candidate[] = [];
  const stack: Level[] = [{ rel: "", depth: 0 }];
  const budget = options.maxEntries;
  let truncated = false;
  let nextPause = YIELD_EVERY;
  let nextProgress = PROGRESS_EVERY;
  while (stack.length > 0 && !truncated) {
    const directory = stack.pop() as Level;
    truncated = collectLevel(directory, options, candidates, stack, budget);
    const scanned = candidates.length;
    if (scanned >= nextProgress) {
      nextProgress = scanned + PROGRESS_EVERY;
      context.emit("przejrzano wpisów: " + String(scanned));
    }
    if (scanned < nextPause) continue;
    nextPause = scanned + YIELD_EVERY;
    await pause();
    if (context.signal.aborted) truncated = true;
  }
  return { candidates, scanned: candidates.length, truncated, source: "walk" };
}

/** Typ wpisu przyjętego do wykazu albo `null` dla wpisu ukrytego, zablokowanego zestawem, wykluczonego wzorcem i nieobsługiwanego. */
function acceptedType(entry: Dirent, rel: string, options: ListOptions): EntryType | null {
  const type = typeOf(entry);
  if (type === null || (!options.includeHidden && entry.name.startsWith("."))) return null;
  if ((type === "d" && options.blockedNames.has(entry.name)) || options.excluded(rel)) return null;
  return type;
}

/** Dopisuje wpisy jednego katalogu i podkatalogi do dalszego przejścia; zwraca prawdę po osiągnięciu limitu wpisów. */
function collectLevel(directory: Level, options: ListOptions, candidates: Candidate[], stack: Level[], budget: number): boolean {
  for (const entry of readDirectory(join(options.root, directory.rel))) {
    const rel = directory.rel === "" ? entry.name : directory.rel + "/" + entry.name;
    const type = acceptedType(entry, rel, options);
    if (type === null) continue;
    candidates.push({ rel, type });
    if (type === "d" && (options.maxDepth === 0 || directory.depth < options.maxDepth)) stack.push({ rel, depth: directory.depth + 1 });
    if (candidates.length >= budget) return true;
  }
  return false;
}

/** Katalog główny repozytorium git obejmującego ścieżkę albo `null`. */
function gitRoot(path: string): string | null {
  let current = path;
  for (;;) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function keptByNames(rel: string, options: ListOptions): boolean {
  const parts = rel.split("/");
  if (options.maxDepth > 0 && parts.length - 1 > options.maxDepth) return false;
  if (!options.includeHidden && parts.some((part) => part.startsWith("."))) return false;
  return !parts.slice(0, -1).some((part) => options.blockedNames.has(part)) && !options.excluded(rel);
}

/** Wykaz plików z indeksu git (śledzone i nieśledzone nieignorowane); `null`, gdy polecenie git zawiodło. */
async function listGit(context: ToolContext, options: ListOptions, timeoutMs: number): Promise<Listing | null> {
  const outcome = await context.spawn({ argv: ["git", "-C", options.root, "ls-files", "-co", "--exclude-standard", "-z"], timeoutMs, captureChars: GIT_CAPTURE_CHARS });
  if (outcome.exitCode !== 0 || outcome.stdoutChars > GIT_CAPTURE_CHARS) return null;
  const candidates: Candidate[] = [];
  let scanned = 0;
  for (const rel of outcome.stdout.split("\0")) {
    if (rel === "" || !keptByNames(rel, options)) continue;
    scanned += 1;
    candidates.push({ rel, type: "f" });
    if (scanned >= options.maxEntries) return { candidates, scanned, truncated: true, source: "git" };
  }
  return { candidates, scanned, truncated: false, source: "git" };
}

const REMOTE_LIST_CAPTURE = 64_000_000;

/** Zamienia typ wpisu z wykazu `find` na typ wpisu narzędzia; typy nieobsługiwane dają `null`. */
function remoteType(code: string): EntryType | null {
  if (code === "f" || code === "d" || code === "l") return code;
  return null;
}

/** Kandydat z jednego rekordu wykazu `find` (`typ TAB rozmiar TAB czas TAB prawa TAB ścieżka`); rekord niepoprawny daje `null`. */
function remoteCandidate(record: string): Candidate | null {
  const fields = record.split("\t");
  if (fields.length < 5) return null;
  const type = remoteType(fields[0] ?? "");
  const rel = fields.slice(4).join("\t");
  if (type === null || rel === "") return null;
  return { rel, type, meta: { size: Number(fields[1]) || 0, mtimeMs: Math.round((Number(fields[2]) || 0) * 1000), mode: Number.parseInt(fields[3] ?? "0", 8) || 0 } };
}

/** Wyrażenie `find` pomijające katalogi zablokowane zestawem i ukryte, o ile ukryte nie są dołączone. */
function pruneExpression(options: ListOptions): string[] {
  const names = [...options.blockedNames, ...(options.includeHidden ? [] : [".*"])];
  if (names.length === 0) return [];
  return ["(", "-type", "d", "(", ...names.flatMap((name, index) => (index === 0 ? ["-name", name] : ["-o", "-name", name])), ")", "-prune", ")", "-o"];
}

/**
 * Przechodzi drzewo katalogów celu zdalnego jednym wywołaniem `find`, które zwraca typ, rozmiar, czas zmiany i
 * prawa każdego wpisu. Reguły przyjęcia wpisu są takie jak w przejściu lokalnym: bez wchodzenia w dowiązania,
 * z pominięciem katalogów zablokowanych i ukrytych oraz wzorców wykluczeń, do limitu wpisów Operatora.
 *
 * @param context Kontekst wywołania narzędzia z uruchamianiem procesów na celu.
 * @param options Katalog główny, głębokość, reguły ukrycia i wykluczeń oraz limit wpisów.
 * @returns Wykaz kandydatów z metadanymi.
 * @throws Błąd narzędzia klasy `search_failed`, gdy `find` nie zwrócił żadnego wpisu i zakończył się błędem.
 */
async function listTreeRemote(context: ToolContext, options: ListOptions): Promise<Listing> {
  const argv = ["find", options.root, "-mindepth", "1", ...(options.maxDepth > 0 ? ["-maxdepth", String(options.maxDepth)] : []), ...pruneExpression(options), "-printf", "%y\\t%s\\t%T@\\t%m\\t%P\\0"];
  const outcome = await context.spawn({ argv, captureChars: REMOTE_LIST_CAPTURE });
  if (outcome.exitCode !== 0 && outcome.stdout === "") throw new ToolError("search_failed", "Wykaz plików celu zdalnego nie powiódł się: " + (outcome.stderr.trim().split("\n")[0] ?? "kod " + String(outcome.exitCode)) + ".");
  const candidates: Candidate[] = [];
  let truncated = false;
  for (const record of outcome.stdout.split("\0")) {
    const candidate = remoteCandidate(record);
    if (candidate === null) continue;
    const name = candidate.rel.slice(candidate.rel.lastIndexOf("/") + 1);
    if ((!options.includeHidden && name.startsWith(".")) || options.excluded(candidate.rel)) continue;
    candidates.push(candidate);
    if (candidates.length >= options.maxEntries) {
      truncated = true;
      break;
    }
  }
  return { candidates, scanned: candidates.length, truncated, source: "walk" };
}

/** Metadane wpisu celu zdalnego: z wykazu `find`, gdy kandydat je niesie, w przeciwnym razie jednym wywołaniem `stat`; brak wpisu daje `null`. */
async function describeRemote(context: ToolContext, root: string, candidate: Candidate): Promise<Entry | null> {
  const path = candidate.rel === "" ? root : root + "/" + candidate.rel;
  if (candidate.meta !== undefined) return { rel: candidate.rel, type: candidate.type, path, ...candidate.meta, remote: true };
  const outcome = await context.spawn({ argv: ["stat", "-c", "%F|%s|%Y|%a", "--", path] });
  if (outcome.exitCode !== 0) return null;
  const [kind = "", size = "0", mtime = "0", mode = "0"] = outcome.stdout.trim().split("|");
  const type: EntryType = kind === "symbolic link" ? "l" : kind === "directory" ? "d" : "f";
  return { rel: candidate.rel, type, path, size: Number(size) || 0, mtimeMs: (Number(mtime) || 0) * 1000, mode: Number.parseInt(mode, 8) || 0, remote: true };
}

/** Metadane wpisu bez podążania za dowiązaniem; wpis usunięty w trakcie pracy daje `null`. */
function describe(root: string, candidate: Candidate): Entry | null {
  const path = candidate.rel === "" ? root : root + sep + candidate.rel.split("/").join(sep);
  try {
    const stats = lstatSync(path);
    const type: EntryType = stats.isSymbolicLink() ? "l" : stats.isDirectory() ? "d" : "f";
    return { rel: candidate.rel, type, path, size: stats.size, mtimeMs: stats.mtimeMs, mode: stats.mode };
  } catch {
    return null;
  }
}

/** Ocena trafności ścieżki względem zapytania: nazwa pliku waży więcej niż katalogi, zgodność ciągła więcej niż rozproszona. */
function fuzzyScore(query: string, rel: string): number {
  const needle = query.toLowerCase();
  const path = rel.toLowerCase();
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (needle === "") return 0;
  if (name === needle || name.replace(/\.[^.]*$/, "") === needle) return 1000;
  if (name.startsWith(needle)) return 800;
  const inName = name.indexOf(needle);
  if (inName >= 0) return 600 - Math.min(100, inName);
  if (path.includes(needle)) return 400;
  return subsequenceScore(needle, name, 200) || subsequenceScore(needle, path, 60);
}

function subsequenceScore(needle: string, text: string, base: number): number {
  let position = -1;
  let gaps = 0;
  for (const char of needle) {
    const found = text.indexOf(char, position + 1);
    if (found < 0) return 0;
    if (position >= 0) gaps += found - position - 1;
    position = found;
  }
  return Math.max(1, base - Math.min(base - 1, gaps * 4));
}

export { EXCLUDE_PRESETS, GLOB_CHARS, splitPattern, hasHiddenSegment, excludeTest, blockedNames, listTree, listTreeRemote, listGit, gitRoot, describe, describeRemote, fuzzyScore };
export type { EntryType, Candidate, Entry, ListOptions, Listing };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
