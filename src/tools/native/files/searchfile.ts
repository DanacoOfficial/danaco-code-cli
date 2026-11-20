// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/searchfile (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie wyszukiwania plików i katalogów według wzorców
//   glob z obsługą dopasowania rozmytego, filtrów czasu modyfikacji, zestawów wykluczeń oraz
//   indeksu repozytorium kontroli wersji. Składa wyniki w postaci listy, drzewa katalogów,
//   podsumowania rozmiarów lub liczników grupujących, ze stronicowaniem i poszanowaniem
//   kontroli dostępu.
// Zależności: moduły `node:fs` i `node:path`, funkcje definicji narzędzia, błędu i typy
//   z sektora rdzenia narzędzi oraz moduły `common`, `settings` i `walk` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { ToolError, authorizeRemoteRead, defineTool } from "../core/index.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { CURSOR_PROPERTY, SHARED_PROPERTIES, charLimit, commonDirectory, finishResult, flagOf, formatSize, formatTime, integerOf, invalid, isRemote, listOf, pageOf, pageOffset, parseTimeSpec, plural, textOf } from "./common.ts";
import type { Input } from "./common.ts";
import { readFilesSettings } from "./settings.ts";
import type { FilesSettings } from "./settings.ts";
import { EXCLUDE_PRESETS, GLOB_CHARS, blockedNames, describe, describeRemote, excludeTest, fuzzyScore, gitRoot, hasHiddenSegment, listGit, listTree, listTreeRemote, splitPattern } from "./walk.ts";
import type { Candidate, Entry, EntryType, ListOptions, Listing } from "./walk.ts";

/** Ustalone parametry jednego wyszukiwania. */
interface Query {
  base: string;
  type: EntryType;
  includeHidden: boolean;
  options: Omit<ListOptions, "root">;
  useGit: boolean;
  newer: number | null;
  older: number | null;
  query: string | undefined;
  sort: string;
  descending: boolean;
}

/** Wynik jednego wzorca. */
interface Found {
  pattern: string;
  root: string;
  entries: Entry[];
  hidden: number;
  scanned: number;
  truncated: boolean;
  source: string;
}

const PATTERNS_MAX = 10;
const LINES_COLUMN_MAX_BYTES = 2_000_000;
const COLUMN_NAMES: readonly string[] = ["size", "mtime", "mode", "type", "lines"];

function patternsOf(input: Input): string[] {
  const patterns = [...new Set([textOf(input, "pattern"), ...listOf(input, "patterns")].filter((item): item is string => item !== undefined))];
  if (patterns.length === 0 && textOf(input, "query") !== undefined) return ["**/*"];
  if (patterns.length === 0) throw invalid("Wymagane jest pattern, patterns albo query.");
  if (patterns.length > PATTERNS_MAX) throw invalid("Jedno wywołanie przyjmuje najwyżej " + String(PATTERNS_MAX) + " wzorców.");
  return patterns;
}

function presetsOf(input: Input): string[] {
  const presets = input["exclude_preset"] === undefined ? ["vcs"] : listOf(input, "exclude_preset");
  const unknown = presets.filter((name) => !(name in EXCLUDE_PRESETS) && name !== "none");
  if (unknown.length > 0) throw invalid("Nieznane zestawy w exclude_preset: " + unknown.join(", ") + ".", "Dozwolone: " + Object.keys(EXCLUDE_PRESETS).join(", ") + ", none.");
  return presets.includes("none") ? [] : presets;
}

async function baseDirectory(input: Input, context: ToolContext): Promise<string> {
  const base = context.guard.check("search", textOf(input, "path") ?? context.cwd, context.cwd);
  if (isRemote(context)) {
    const meta = await context.transport.fs.stat(base).catch(() => null);
    if (meta === null) throw new ToolError("not_found", "Katalog startowy nie istnieje: " + base + ".");
    if (!meta.isDirectory) throw new ToolError("not_directory", "Ścieżka startowa nie jest katalogiem: " + base + ".", "Metadane pliku zwraca Stat.");
    return base;
  }
  try {
    if (!statSync(base).isDirectory()) throw new ToolError("not_directory", "Ścieżka startowa nie jest katalogiem: " + base + ".", "Metadane pliku zwraca Stat.");
  } catch (failure) {
    if (failure instanceof ToolError) throw failure;
    throw new ToolError("not_found", "Katalog startowy nie istnieje: " + base + ".");
  }
  return base;
}

async function queryOf(input: Input, context: ToolContext, settings: FilesSettings, patterns: readonly string[]): Promise<Query> {
  const type = (textOf(input, "type") ?? "f") as EntryType;
  const query = textOf(input, "query");
  const sort = textOf(input, "sort") ?? (query === undefined ? "mtime" : "rank");
  if (sort === "rank" && query === undefined) throw invalid("Sortowanie rank wymaga pola query.");
  const order = textOf(input, "order") ?? (sort === "name" ? "asc" : "desc");
  const newer = textOf(input, "newer_than");
  const older = textOf(input, "older_than");
  const includeHidden = flagOf(input, "include_hidden", false) || patterns.some(hasHiddenSegment);
  return {
    base: await baseDirectory(input, context),
    type,
    includeHidden,
    options: { includeHidden, maxDepth: Math.max(0, integerOf(input, "max_depth", 0)), blockedNames: blockedNames(presetsOf(input)), excluded: excludeTest(listOf(input, "exclude")), maxEntries: settings.searchMaxEntries },
    useGit: type === "f" && flagOf(input, "respect_gitignore", true),
    newer: newer === undefined ? null : parseTimeSpec(newer, "newer_than", context),
    older: older === undefined ? null : parseTimeSpec(older, "older_than", context),
    query,
    sort,
    descending: order === "desc",
  };
}

async function listingOf(context: ToolContext, settings: FilesSettings, query: Query, root: string, cache: Map<string, Listing>): Promise<Listing> {
  const known = cache.get(root);
  if (known !== undefined) return known;
  const options: ListOptions = { ...query.options, root };
  const remote = isRemote(context);
  // Na celu zdalnym repozytorium rozpoznaje samo polecenie git; brak repozytorium daje błąd i przejście po drzewie.
  const fromGit = query.useGit && (remote || gitRoot(root) !== null) ? await listGit(context, options, settings.searchTimeoutS * 1000) : null;
  const listing = fromGit ?? (await (remote ? listTreeRemote(context, options) : listTree(context, options)));
  cache.set(root, listing);
  return listing;
}

function compare(query: Query, scores: Map<string, number>): (a: Entry, b: Entry) => number {
  const direction = query.descending ? -1 : 1;
  if (query.sort === "name") return (a, b) => direction * (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);
  if (query.sort === "size") return (a, b) => direction * (a.size - b.size) || (a.rel < b.rel ? -1 : 1);
  if (query.sort === "rank") return (a, b) => direction * ((scores.get(a.rel) ?? 0) - (scores.get(b.rel) ?? 0)) || a.rel.length - b.rel.length || b.mtimeMs - a.mtimeMs;
  return (a, b) => direction * (a.mtimeMs - b.mtimeMs) || (a.rel < b.rel ? -1 : 1);
}

function keptByFilters(entry: Entry, query: Query): boolean {
  if (entry.type !== query.type) return false;
  if (query.newer !== null && entry.mtimeMs <= query.newer) return false;
  return query.older === null || entry.mtimeMs < query.older;
}

/** Wyszukuje wpisy jednego wzorca: wykaz drzewa (albo indeks git), dopasowanie glob, filtry, strażnica i sortowanie. */
async function findPattern(context: ToolContext, settings: FilesSettings, query: Query, pattern: string, cache: Map<string, Listing>): Promise<Found> {
  const split = splitPattern(pattern, query.base);
  const root = context.guard.check("search", split.root, context.cwd);
  const literal = !GLOB_CHARS.test(split.pattern);
  const listing: Listing = literal ? { candidates: [{ rel: split.pattern, type: "f" }], scanned: 1, truncated: false, source: "walk" } : await listingOf(context, settings, query, root, cache);
  const glob = new Bun.Glob(split.pattern);
  const typed = listing.source === "walk" && !literal ? listing.candidates.filter((candidate) => candidate.type === query.type) : listing.candidates;
  const matched: Candidate[] = literal ? typed : typed.filter((candidate) => glob.match(candidate.rel));
  const scores = new Map<string, number>();
  const entries: Entry[] = [];
  let hidden = 0;
  for (const candidate of matched) {
    const entry = isRemote(context) ? await describeRemote(context, root, candidate) : describe(root, candidate);
    if (entry === null || !keptByFilters(entry, query)) continue;
    if (query.query !== undefined) {
      const score = fuzzyScore(query.query, entry.rel);
      if (score === 0) continue;
      scores.set(entry.rel, score);
    }
    if (context.guard.isProtected(entry.path, context.cwd)) hidden += 1;
    else entries.push(entry);
  }
  entries.sort(compare(query, scores));
  return { pattern, root, entries, hidden, scanned: listing.scanned, truncated: listing.truncated, source: listing.source };
}

function lineCount(entry: Entry): string {
  if (entry.type !== "f" || entry.remote === true || entry.size > LINES_COLUMN_MAX_BYTES) return "-";
  try {
    const data = readFileSync(entry.path);
    let count = data.length > 0 && data[data.length - 1] !== 10 ? 1 : 0;
    for (const byte of data) if (byte === 10) count += 1;
    return String(count);
  } catch {
    return "-";
  }
}

function columnValue(entry: Entry, column: string): string {
  if (column === "size") return formatSize(entry.size);
  if (column === "mtime") return formatTime(entry.mtimeMs);
  if (column === "mode") return (entry.mode & 0o7777).toString(8).padStart(3, "0");
  return column === "type" ? entry.type : lineCount(entry);
}

function groupKey(rel: string, by: string, depth: number): string {
  if (by === "ext") return extname(rel) === "" ? "(brak)" : extname(rel);
  const parts = rel.split("/").slice(0, -1);
  return parts.length === 0 ? "./" : parts.slice(0, Math.max(1, depth)).join("/") + "/";
}

/** Liczniki wpisów według katalogu albo rozszerzenia, od najliczniejszych. */
function groupRows(relatives: readonly string[], by: string, depth: number): string[] {
  const counts = new Map<string, number>();
  for (const rel of relatives) counts.set(groupKey(rel, by, depth), (counts.get(groupKey(rel, by, depth)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([key, count]) => String(count) + "\t" + key);
}

/** Drzewo katalogów z liczbą dopasowanych wpisów w każdym katalogu. */
function treeRows(relatives: readonly string[]): string[] {
  const sorted = [...relatives].sort();
  const counts = new Map<string, number>();
  for (const rel of sorted) {
    const parts = rel.split("/");
    for (let depth = 1; depth < parts.length; depth += 1) counts.set(parts.slice(0, depth).join("/"), (counts.get(parts.slice(0, depth).join("/")) ?? 0) + 1);
  }
  const rows: string[] = [];
  const seen = new Set<string>();
  for (const rel of sorted) {
    const parts = rel.split("/");
    for (let depth = 1; depth < parts.length; depth += 1) {
      const directory = parts.slice(0, depth).join("/");
      if (seen.has(directory)) continue;
      seen.add(directory);
      rows.push(" ".repeat(depth - 1) + (parts[depth - 1] ?? "") + "/ (" + String(counts.get(directory) ?? 0) + ")");
    }
    rows.push(" ".repeat(parts.length - 1) + (parts[parts.length - 1] ?? ""));
  }
  return rows;
}

/** Katalogi do głębokości `depth` z sumą rozmiarów i liczbą plików, od największych. */
function sizeRows(entries: readonly Entry[], depth: number): string[] {
  const sums = new Map<string, { size: number; files: number }>();
  for (const entry of entries) {
    const parts = entry.rel.split("/").slice(0, -1);
    for (let level = 0; level <= Math.min(parts.length, Math.max(1, depth)); level += 1) {
      const key = level === 0 ? "./" : parts.slice(0, level).join("/") + "/";
      const sum = sums.get(key) ?? { size: 0, files: 0 };
      sum.size += entry.size;
      sum.files += 1;
      sums.set(key, sum);
    }
  }
  return [...sums].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1)).map(([key, sum]) => formatSize(sum.size) + "\t" + String(sum.files) + "\t" + key);
}

function notes(found: readonly Found[], settings: FilesSettings): string {
  const hidden = found.reduce((sum, item) => sum + item.hidden, 0);
  const truncated = found.some((item) => item.truncated);
  return (hidden > 0 ? " · pominięte chronione: " + String(hidden) : "") + (truncated ? " · przerwano po limicie " + String(settings.searchMaxEntries) + " wpisów" : "");
}

function emptyHint(pattern: string): string {
  return pattern.includes("/") || !GLOB_CHARS.test(pattern) ? "" : " (wzorzec bez ** obejmuje tylko katalog startowy; podkatalogi: **/" + pattern + ")";
}

/** Skrót listy przekraczającej limit znaków: liczniki katalogów w części budżetu przed pełną listą. */
function overflowSummary(relatives: readonly string[], limit: number): string[] {
  const rows = groupRows(relatives, "dir", 2);
  const kept: string[] = [];
  let used = 0;
  for (const row of rows) {
    if (used + row.length + 1 > limit * 0.45) break;
    kept.push(row);
    used += row.length + 1;
  }
  if (kept.length < rows.length) kept.push("…+" + String(rows.length - kept.length) + " katalogów");
  return ["# katalogi (liczba wpisów)", ...kept, "# lista"];
}

/** Parametry przedstawienia listy wpisów: styl ścieżek, kolumny dodatkowe, znacznik jawnego wyboru oraz budżet znaków. */
interface Shape {
  style: string;
  columns: string[];
  explicit: boolean;
  limit: number;
}

function labelsOf(entries: readonly Entry[], prefix: string, root: string, style: string): string[] {
  if (style === "absolute") return entries.map((entry) => entry.path);
  if (style === "relative") return entries.map((entry) => entry.rel);
  return entries.map((entry) => (prefix === "" ? entry.path : entry.path.slice(prefix.length)));
}

function listRows(entries: readonly Entry[], labels: readonly string[], columns: readonly string[]): string[] {
  if (columns.length === 0) return [...labels];
  return entries.map((entry, index) => [labels[index] ?? entry.path, ...columns.map((column) => columnValue(entry, column))].join("\t"));
}

function renderList(input: Input, found: Found, shape: Shape, settings: FilesSettings): { text: string; next: number | null; shown: Entry[] } {
  const offset = pageOffset(input);
  const { page, next } = pageOf(found.entries, offset, integerOf(input, "limit", 1000));
  const total = found.entries.length;
  if (total === 0) return { text: "brak wpisów dla " + found.pattern + " w " + found.root + emptyHint(found.pattern) + notes([found], settings), next: null, shown: [] };
  const prefix = shape.style === "factored" ? commonDirectory(page.map((entry) => entry.path)) : "";
  const lead = shape.style === "factored" && prefix !== "" ? prefix + " · " : shape.style === "relative" ? found.root + "/ · " : "";
  const paging = page.length < total ? " · " + String(offset + 1) + "–" + String(offset + page.length) + (next === null ? "" : " · cursor=" + String(next)) : "";
  const head = lead + plural(total, "wpis", "wpisy", "wpisów") + paging + notes([found], settings);
  const labels = labelsOf(page, prefix, found.root, shape.style);
  const rows = listRows(page, labels, shape.columns);
  const body = rows.join("\n");
  const summary = !shape.explicit && head.length + body.length + 1 > shape.limit && shape.limit > 0 ? overflowSummary(labels, shape.limit) : [];
  return { text: [head, ...summary, body].join("\n"), next, shown: page };
}

function renderView(input: Input, found: Found, settings: FilesSettings): string {
  const total = found.entries.length;
  const relatives = found.entries.map((entry) => entry.rel);
  const depth = Math.max(1, integerOf(input, "group_depth", 1));
  const head = found.root + "/ · " + plural(total, "wpis", "wpisy", "wpisów") + notes([found], settings);
  if (flagOf(input, "count_only", false)) return String(total) + notes([found], settings);
  const group = textOf(input, "group_by");
  if (group === "dir" || group === "ext") return [head, ...groupRows(relatives, group, depth)].join("\n");
  if (input["view"] === "tree") return [head, ...treeRows(relatives)].join("\n");
  const size = found.entries.reduce((sum, entry) => sum + entry.size, 0);
  return [found.root + "/ · " + formatSize(size) + " w " + plural(total, "pliku", "plikach", "plikach") + notes([found], settings), ...sizeRows(found.entries, depth)].join("\n");
}

function usesView(input: Input): boolean {
  const group = textOf(input, "group_by");
  return flagOf(input, "count_only", false) || group === "dir" || group === "ext" || input["view"] === "tree" || input["view"] === "sizes";
}

function entryData(entry: Entry): Record<string, unknown> {
  return { path: entry.path, type: entry.type, size: entry.size, mtime: formatTime(entry.mtimeMs) };
}

/** Wynik wielu wzorców: wspólny katalog w pierwszym wierszu i sekcja `# wzorzec (liczba)` dla każdego wzorca. */
function renderPatterns(input: Input, found: readonly Found[], settings: FilesSettings): string {
  const limit = integerOf(input, "limit", 1000);
  const pages = found.map((item) => item.entries.slice(0, limit <= 0 ? undefined : limit));
  const prefix = commonDirectory(pages.flat().map((entry) => entry.path));
  const total = found.reduce((sum, item) => sum + item.entries.length, 0);
  const rows: string[] = [(prefix === "" ? "" : prefix + " · ") + plural(total, "wpis", "wpisy", "wpisów") + notes(found, settings)];
  found.forEach((item, index) => {
    const page = pages[index] ?? [];
    rows.push("# " + item.pattern + " (" + String(item.entries.length) + ")", ...page.map((entry) => entry.path.slice(prefix.length)));
    if (page.length < item.entries.length) rows.push("…+" + String(item.entries.length - page.length));
  });
  return rows.join("\n");
}

/**
 * Realizuje wywołanie narzędzia wyszukiwania plików: ustala parametry zapytania, wyszukuje wpisy
 * dla każdego wzorca i składa wynik w wybranym widoku z poszanowaniem stronicowania i limitu znaków.
 *
 * @param input Wartości wejściowe wywołania narzędzia (wzorce, filtry, widok, parametry wspólne).
 * @param context Kontekst wywołania narzędzia dostarczający kontrolę dostępu, katalog roboczy,
 *   zmienne środowiskowe oraz uruchamianie procesów pomocniczych.
 * @returns Obietnica rozwiązywana wynikiem narzędzia z wykazem znalezionych wpisów.
 * @throws Błąd argumentu, gdy połączenie widoku i typu wpisu jest niedozwolone.
 */
async function run(input: Input, context: ToolContext): Promise<ToolResult> {
  await authorizeRemoteRead(context, input);
  const settings = readFilesSettings(context.env);
  const patterns = patternsOf(input);
  const query = await queryOf(input, context, settings, patterns);
  if (input["view"] === "sizes" && query.type === "d") throw invalid("Widok sizes sumuje rozmiary plików; type=d jest niedozwolone.");
  const cache = new Map<string, Listing>();
  const found: Found[] = [];
  for (const pattern of patterns) found.push(await findPattern(context, settings, query, pattern, cache));
  const first = found[0] as Found;
  const data: Record<string, unknown> = {
    root: first.root,
    total: found.reduce((sum, item) => sum + item.entries.length, 0),
    hidden_by_policy: found.reduce((sum, item) => sum + item.hidden, 0),
    scanned: found.reduce((sum, item) => sum + item.scanned, 0),
    truncated: found.some((item) => item.truncated),
    source: first.source,
  };
  if (found.length > 1) {
    data["patterns"] = found.map((item) => ({ pattern: item.pattern, total: item.entries.length, entries: item.entries.map(entryData) }));
    return finishResult(input, renderPatterns(input, found, settings), data);
  }
  if (usesView(input)) return finishResult(input, renderView(input, first, settings), { ...data, entries: first.entries.map(entryData) });
  const columns = listOf(input, "columns").filter((column) => COLUMN_NAMES.includes(column));
  const explicit = input["path_style"] !== undefined || input["view"] !== undefined || input["group_by"] !== undefined || columns.length > 0 || input["verbosity"] === "quiet";
  const rendered = renderList(input, first, { style: textOf(input, "path_style") ?? "factored", columns, explicit, limit: charLimit(input, context) }, settings);
  return finishResult(input, rendered.text, { ...data, entries: rendered.shown.map(entryData), next_cursor: rendered.next === null ? null : String(rendered.next) });
}

/** Definicja narzędzia `SearchFile` udostępniającego wyszukiwanie plików i katalogów według wzorców glob. */
const searchFile: ToolDefinition = defineTool<Input>({
  name: "SearchFile",
  title: "Wyszukiwanie plików",
  description:
    "Wyszukuje pliki i katalogi po wzorcu glob i zwraca ścieżki od najnowszych. Pierwszy wiersz podaje wspólny katalog, liczbę wpisów i cursor kolejnej strony; kolejne wiersze to ścieżki względne wobec tego katalogu.\n" +
    "- Wzorzec bez ** obejmuje tylko katalog startowy; podkatalogi obejmuje **/*.ts. Wzorzec bezwzględny jest dozwolony; patterns przyjmuje kilka wzorców z wynikiem pogrupowanym według wzorca.\n" +
    "- query z sort=rank porządkuje wpisy według trafności nazwy (dopasowanie rozmyte), bez znajomości dokładnego wzorca.\n" +
    "- W repozytorium git pliki ignorowane są pomijane (respect_gitignore=false je przywraca); wpisy ukryte wymagają include_hidden=true albo kropki we wzorcu.\n" +
    "- Lista dłuższa niż limit znaków zaczyna się licznikami katalogów; pełna lista jest w pliku wyniku. Ścieżki chronione są pomijane, a ich liczba podana.\n" +
    "- view=sizes zwraca katalogi z sumą rozmiarów i liczbą plików; view=tree drzewo z licznikami; group_by liczniki katalogów albo rozszerzeń. Treść plików przeszukuje SearchContent.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  inputSchema: {
    type: "object",
    properties: {
      pattern: { type: "string", minLength: 1, maxLength: 1000, description: "Wzorzec glob: *, ** (podkatalogi), ?, [abc], {a,b}. Domyślnie brak (wymagany, gdy patterns i query są pominięte)." },
      patterns: { type: "array", items: { type: "string", minLength: 1, maxLength: 1000 }, maxItems: PATTERNS_MAX, description: "Kilka wzorców glob w jednym wywołaniu; wynik pogrupowany według wzorca. Domyślnie brak." },
      query: { type: "string", minLength: 1, maxLength: 200, description: "Fragment nazwy do dopasowania rozmytego; zostawia wpisy pasujące i włącza sort=rank. Domyślnie brak." },
      path: { type: "string", minLength: 1, description: "Katalog startowy wyszukiwania. Domyślnie katalog roboczy." },
      sort: { type: "string", enum: ["mtime", "name", "size", "rank"], description: "Klucz sortowania: mtime, name, size albo rank (trafność względem query). Domyślnie mtime; rank, gdy podano query." },
      order: { type: "string", enum: ["asc", "desc"], description: "Kierunek sortowania: asc albo desc. Domyślnie desc dla mtime, size i rank, asc dla name." },
      limit: { type: "integer", minimum: 0, description: "Najwyższa liczba wpisów na stronie; 0 oznacza brak limitu. Domyślnie 1000." },
      offset: { type: "integer", minimum: 0, description: "Liczba pominiętych wpisów. Domyślnie 0." },
      cursor: CURSOR_PROPERTY,
      type: { type: "string", enum: ["f", "d", "l"], description: "Typ wpisu: f (plik), d (katalog) albo l (dowiązanie). Domyślnie f." },
      max_depth: { type: "integer", minimum: 0, description: "Największa głębokość podkatalogów; 0 oznacza brak limitu. Domyślnie 0." },
      newer_than: { type: "string", minLength: 1, description: "Tylko wpisy nowsze niż: data ISO, czas względny (2h, 7d) albo ścieżka pliku wzorcowego. Domyślnie brak." },
      older_than: { type: "string", minLength: 1, description: "Tylko wpisy starsze niż: data ISO, czas względny (2h, 7d) albo ścieżka pliku wzorcowego. Domyślnie brak." },
      include_hidden: { type: "boolean", description: "Uwzględnia wpisy ukryte (nazwa z kropką). Domyślnie false." },
      respect_gitignore: { type: "boolean", description: "Pomija pliki ignorowane przez git (tylko type f, w repozytorium git). Domyślnie true." },
      exclude: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 50, description: "Wzorce wykluczeń w składni gitignore (wzorzec z ! przywraca wpis; rozstrzyga ostatni pasujący); najwyżej 50. Domyślnie brak." },
      exclude_preset: { type: "array", items: { type: "string", enum: ["vcs", "deps", "build", "cache", "none"] }, maxItems: 5, description: "Zestawy wykluczeń: vcs, deps, build, cache albo none. Domyślnie vcs." },
      count_only: { type: "boolean", description: "Zwraca samą liczbę wpisów. Domyślnie false." },
      group_by: { type: "string", enum: ["dir", "ext", "none"], description: "Liczniki zamiast listy: dir albo ext; none zwraca listę. Domyślnie brak." },
      group_depth: { type: "integer", minimum: 1, maximum: 20, description: "Głębokość grupowania katalogów. Domyślnie 1." },
      columns: { type: "array", items: { type: "string", enum: [...COLUMN_NAMES] }, maxItems: 5, description: "Kolumny po ścieżce, rozdzielone tabulatorem: size, mtime, mode, type, lines. Domyślnie same ścieżki." },
      path_style: { type: "string", enum: ["absolute", "relative", "factored"], description: "Ścieżki: absolute, relative (wobec katalogu startowego) albo factored (wspólny katalog raz w pierwszym wierszu). Domyślnie factored." },
      view: { type: "string", enum: ["list", "tree", "sizes"], description: "Widok: list, tree (drzewo z licznikami) albo sizes (katalogi z sumą rozmiarów i liczbą plików do głębokości group_depth, od największych). Domyślnie list." },
      ...SHARED_PROPERTIES,
    },
    additionalProperties: false,
  },
  run,
});

export { searchFile, groupRows, treeRows, sizeRows };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
