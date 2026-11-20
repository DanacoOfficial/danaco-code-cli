// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/searchcontent (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie przeszukiwania treści plików wyrażeniem
//   regularnym. Przygotowuje żądanie wyszukiwania, przetwarza trafienia (ograniczenie do stref
//   składni, dopisanie obejmującego elementu, porządkowanie według trafności), składa wynik
//   w trybach wykazu plików, liczników i treści, a dla dużej liczby trafień tworzy skrót,
//   z poszanowaniem kontroli dostępu i stronicowania.
// Zależności: moduły `node:fs` i `node:path`, funkcje definicji narzędzia i typy z sektora
//   rdzenia narzędzi, funkcje analizy struktury z programu bezpieczeństwa oraz moduły `common`,
//   `lines`, `rg` i `settings` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, statSync } from "node:fs";
import { dirname, extname } from "node:path";
import { authorizeRemoteRead, defineTool } from "../core/index.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { enclosingElement, languageOf, lineStarts, outline, regionAt, scanRegions } from "../safety/index.ts";
import { CURSOR_PROPERTY, SHARED_PROPERTIES, charLimit, commonDirectory, finishResult, flagOf, integerOf, invalid, isRemote, listOf, pageOf, pageOffset, plural, textOf } from "./common.ts";
import type { Input } from "./common.ts";
import { clip } from "./lines.ts";
import { runRipgrep } from "./rg.ts";
import type { FileHits, HitRow, RgOutcome, RgRequest } from "./rg.ts";
import { readFilesSettings } from "./settings.ts";
import type { FilesSettings } from "./settings.ts";

/** Parametry przetwarzania wyniku po zakończeniu ripgrep. */
interface Shaping {
  mode: string;
  scope: string | undefined;
  enclosing: boolean;
  before: number;
  after: number;
  numbered: boolean;
  onlyMatching: boolean;
  trim: boolean;
  maxColumns: number;
  sort: string | undefined;
}

const PATTERNS_MAX = 10;
const PATHS_MAX = 200;
const SCOPE_KINDS: Readonly<Record<string, string>> = { code: "code", comments: "comment", strings: "string" };
const SUMMARY_FILES = 10;
const SUMMARY_DIRECTORIES = 5;
const SUMMARY_HITS = 3;
const DEFINITION_WORDS = "function|def|class|interface|type|enum|struct|trait|fn|func|const|let|var|impl|module|namespace|record";
const GENERATED_PATH = /(^|\/)(node_modules|dist|build|vendor|target|coverage|generated|\.next)(\/|$)|\.min\.|\.lock$|-lock\.|\.map$/;
const TEST_PATH = /(^|\/)(tests?|__tests__|spec|fixtures)(\/|$)|[._-](test|spec)\./;
const DOCUMENT_PATH = /\.(md|markdown|rst|txt|adoc)$|(^|\/)docs?(\/|$)/;

function patternsOf(input: Input): string[] {
  const patterns = [...new Set([textOf(input, "pattern"), ...listOf(input, "patterns")].filter((item): item is string => item !== undefined))];
  if (patterns.length === 0) throw invalid("Wymagane jest pattern albo patterns.");
  if (patterns.length > PATTERNS_MAX) throw invalid("Jedno wywołanie przyjmuje najwyżej " + String(PATTERNS_MAX) + " wzorców.");
  return patterns;
}

function searchPaths(input: Input, context: ToolContext): string[] {
  const raw = [textOf(input, "path"), ...listOf(input, "paths")].filter((item): item is string => item !== undefined);
  const paths = (raw.length === 0 ? [context.cwd] : raw).map((path) => context.guard.check("search", path, context.cwd));
  return [...new Set(paths)];
}

function exclusionGlobs(context: ToolContext, paths: readonly string[], input: Input): string[] {
  const globs = (textOf(input, "glob") ?? "").split(/\s+/).filter((item) => item !== "");
  const guarded = new Set<string>();
  for (const path of paths) for (const glob of context.guard.exclusionGlobs(path)) guarded.add(glob);
  return [...globs, ...guarded];
}

function requestOf(input: Input, context: ToolContext, settings: FilesSettings, patterns: string[], paths: string[], mode: RgRequest["mode"]): RgRequest {
  const around = integerOf(input, "-C", 0);
  return {
    patterns,
    paths,
    mode,
    ignoreCase: flagOf(input, "-i", false),
    fixed: flagOf(input, "fixed_strings", false),
    multiline: flagOf(input, "multiline", false),
    before: integerOf(input, "-B", around),
    after: integerOf(input, "-A", around),
    maxPerFile: Math.max(0, integerOf(input, "max_count_per_file", 0)),
    globs: exclusionGlobs(context, paths, input),
    type: textOf(input, "type"),
    hidden: flagOf(input, "include_hidden", false),
    sortPath: input["sort"] === "path",
    maxFilesize: settings.searchMaxFilesize,
    timeoutMs: settings.searchTimeoutS * 1000,
    stopAfterRows: settings.searchMaxRows,
  };
}

async function readSource(context: ToolContext, path: string, maxBytes: number): Promise<string | null> {
  try {
    if (isRemote(context)) return (await context.transport.fs.stat(path)).size > maxBytes ? null : await context.transport.fs.readFile(path);
    return statSync(path).size > maxBytes ? null : readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function nearMatch(row: HitRow, matches: readonly HitRow[], shaping: Shaping): boolean {
  return matches.some((match) => row.line >= match.line - shaping.before && row.line <= match.line + shaping.after);
}

/** Filtruje trafienia według strefy składni i dopisuje nazwę obejmującego elementu; plik ponad limit rozmiaru zostaje bez zmian. */
async function refineFile(context: ToolContext, file: FileHits, shaping: Shaping, settings: FilesSettings): Promise<FileHits> {
  const text = await readSource(context, file.path, settings.searchStructureMaxBytes);
  if (text === null) return file;
  const starts = lineStarts(text);
  const offsetOf = (row: HitRow): number => (starts[row.line - 1] ?? 0) + row.column;
  let rows = file.rows;
  if (shaping.scope !== undefined) {
    const regions = scanRegions(text, languageOf(file.path));
    const wanted = SCOPE_KINDS[shaping.scope];
    const matches = rows.filter((row) => row.match && regionAt(regions, offsetOf(row)) === wanted);
    rows = rows.filter((row) => matches.includes(row) || nearMatch(row, matches, shaping)).map((row) => (row.match && !matches.includes(row) ? { ...row, match: false, parts: [] } : row));
  }
  if (shaping.enclosing) {
    const elements = outline(file.path, text);
    for (const row of rows) {
      const element = row.match ? enclosingElement(elements, offsetOf(row)) : undefined;
      if (element !== undefined) row.scope = element.path;
    }
  }
  return { path: file.path, rows, count: shaping.scope === undefined ? file.count : rows.filter((row) => row.match).reduce((sum, row) => sum + Math.max(1, row.parts.length), 0) };
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isDefinition(row: HitRow): boolean {
  const name = row.parts[0];
  if (name === undefined || name === "") return false;
  const escaped = escapeRegex(name);
  return new RegExp("\\b(?:" + DEFINITION_WORDS + ")\\s+[\\w.<>*&]*" + escaped).test(row.text) || new RegExp(escaped + "\\w*\\s*[:=]\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*(?::[^=]+)?=>)").test(row.text);
}

/** Ocena pliku w rankingu: definicje przed użyciami, źródła przed testami i dokumentacją, pliki generowane na końcu. */
function rankScore(file: FileHits): number {
  const kind = GENERATED_PATH.test(file.path) ? -200 : DOCUMENT_PATH.test(file.path) ? 10 : TEST_PATH.test(file.path) ? 20 : 30;
  return (file.rows.some((row) => row.match && isDefinition(row)) ? 100 : 0) + kind;
}

async function modifiedAt(context: ToolContext, path: string): Promise<number> {
  try {
    return isRemote(context) ? (await context.transport.fs.stat(path)).modifiedMs : statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

async function sortFiles(context: ToolContext, files: FileHits[], sort: string | undefined): Promise<FileHits[]> {
  if (sort === "rank") {
    const scores = new Map(files.map((file) => [file.path, rankScore(file)]));
    return [...files].sort((a, b) => (scores.get(b.path) ?? 0) - (scores.get(a.path) ?? 0) || b.count - a.count || (a.path < b.path ? -1 : 1));
  }
  if (sort === "mtime") {
    const times = new Map(await Promise.all(files.map(async (file): Promise<[string, number]> => [file.path, await modifiedAt(context, file.path)])));
    return [...files].sort((a, b) => (times.get(b.path) ?? 0) - (times.get(a.path) ?? 0) || (a.path < b.path ? -1 : 1));
  }
  return sort === "path" ? [...files].sort((a, b) => (a.path < b.path ? -1 : 1)) : files;
}

function rowText(row: HitRow, shaping: Shaping): string {
  const raw = shaping.onlyMatching && row.match ? row.parts.join(" ") : row.text;
  const body = clip(shaping.trim ? raw.trim() : raw, shaping.maxColumns);
  return shaping.numbered ? String(row.line) + (row.match ? ": " : "- ") + body : body;
}

/** Wiersze treści jednego pliku; zmianę obejmującego elementu poprzedza wiersz `▸ nazwa`. */
function fileRows(file: FileHits, shaping: Shaping): string[] {
  const rows: string[] = [];
  let scope = "";
  for (const row of file.rows) {
    if (shaping.onlyMatching && !row.match) continue;
    if (row.match && row.scope !== undefined && row.scope !== scope) {
      scope = row.scope;
      rows.push("▸ " + scope);
    }
    rows.push(rowText(row, shaping));
  }
  return rows;
}

function countRows(files: readonly FileHits[], prefix: string, by: string): string[] {
  const counts = new Map<string, number>();
  for (const file of files) {
    const rel = file.path.slice(prefix.length);
    const key = by === "dir" ? (dirname(rel) === "." ? "./" : dirname(rel) + "/") : by === "ext" ? extname(rel) || "(brak)" : rel;
    counts.set(key, (counts.get(key) ?? 0) + file.count);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([key, count]) => String(count) + "\t" + key);
}

function topRows(rows: readonly string[], top: number, noun: string): string[] {
  return rows.length <= top ? [...rows] : [...rows.slice(0, top), "…+" + String(rows.length - top) + " " + noun];
}

/** Skrót wyniku z dużą liczbą trafień: liczniki katalogów i plików oraz pierwsze trafienia. */
function summaryRows(files: readonly FileHits[], prefix: string, shaping: Shaping): string[] {
  const rows = ["# pliki (trafienia)", ...topRows(countRows(files, prefix, "file"), SUMMARY_FILES, "plików")];
  const directories = countRows(files, prefix, "dir");
  if (directories.length > 1) rows.push("# katalogi", ...topRows(directories, SUMMARY_DIRECTORIES, "katalogów"));
  rows.push("# pierwsze trafienia");
  let left = SUMMARY_HITS;
  for (const file of files) {
    const hits = file.rows.filter((row) => row.match).slice(0, left);
    if (hits.length === 0) continue;
    rows.push(file.path.slice(prefix.length), ...hits.map((row) => rowText(row, shaping)));
    left -= hits.length;
    if (left <= 0) break;
  }
  return rows;
}

/** Wyrażenie JavaScript odpowiadające wzorcowi ripgrep; początkowa flaga `(?i)` przechodzi do flag, a składnia bez odpowiednika daje `null`. */
function countExpression(pattern: string, fixed: boolean, flags: string): RegExp | null {
  const inline = fixed ? null : /^\(\?([ims]+)\)/.exec(pattern);
  const body = inline === null ? pattern : pattern.slice(inline[0].length);
  try {
    return new RegExp(fixed ? escapeRegex(body) : body, [...new Set(flags + (inline?.[1] ?? ""))].join(""));
  } catch {
    return null;
  }
}

/** Liczniki trafień na wzorzec wyznaczone z dopasowanych fragmentów; wzorzec o składni bez odpowiednika w JavaScript dostaje znak `?` zamiast liczby. */
function patternCounts(files: readonly FileHits[], patterns: readonly string[], input: Input): string {
  if (patterns.length < 2) return "";
  const flags = flagOf(input, "-i", false) ? "i" : "";
  const fixed = flagOf(input, "fixed_strings", false);
  const parts = files.flatMap((file) => file.rows.flatMap((row) => row.parts));
  const counts: string[] = [];
  for (const pattern of patterns) {
    const expression = countExpression(pattern, fixed, flags);
    counts.push(pattern + ": " + (expression === null ? "?" : String(parts.filter((part) => expression.test(part)).length)));
  }
  return " · " + counts.join(", ");
}

function dedupeRows(files: readonly FileHits[], shaping: Shaping): string[] {
  const counts = new Map<string, number>();
  for (const file of files) for (const row of file.rows) if (row.match) counts.set(rowText(row, { ...shaping, numbered: false }), (counts.get(rowText(row, { ...shaping, numbered: false })) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([text, count]) => (count > 1 ? String(count) + "× " : "") + text);
}

/** Złożony wynik przedstawienia trafień: tekst wyniku oraz przesunięcie kolejnej strony albo jego brak. */
interface Rendered {
  text: string;
  next: number | null;
}

function tail(outcome: RgOutcome, hidden: number): string {
  return (hidden > 0 ? " · pominięte chronione: " + String(hidden) : "") + (outcome.timedOut ? " · przerwano po limicie czasu (wynik częściowy)" : "") + (outcome.truncated ? " · treść ponad limit pamięci pominięta" : "") + (outcome.cutShort ? " · przerwano po limicie wierszy treści (liczniki częściowe)" : "");
}

function pagingText(offset: number, shown: number, total: number, next: number | null, noun: string): string {
  return shown < total ? " · " + noun + " " + String(offset + 1) + "–" + String(offset + shown) + (next === null ? "" : " · cursor=" + String(next)) : "";
}

/** Tryb treści: trafienia pogrupowane według pliku, stronicowane po wierszach wyniku. */
function renderContent(input: Input, files: readonly FileHits[], shaping: Shaping, head: string, prefix: string, limit: number, threshold: number): Rendered {
  const matches = files.reduce((sum, file) => sum + file.count, 0);
  if (flagOf(input, "dedupe_lines", false)) {
    const rows = dedupeRows(files, shaping);
    return { text: [head + " · różnych wierszy: " + String(rows.length), ...rows].join("\n"), next: null };
  }
  const flat = files.flatMap((file) => fileRows(file, shaping).map((text) => ({ file, text })));
  const offset = pageOffset(input);
  const { page, next } = pageOf(flat, offset, integerOf(input, "head_limit", 1000));
  const body: string[] = [];
  let current: FileHits | undefined;
  for (const item of page) {
    if (item.file !== current) body.push(item.file.path.slice(prefix.length));
    current = item.file;
    body.push(item.text);
  }
  const lead = head + pagingText(offset, page.length, flat.length, next, "wiersze");
  const adaptive = input["adaptive"];
  if (adaptive === true && matches > threshold) return { text: [lead, ...summaryRows(files, prefix, shaping)].join("\n"), next };
  const overflow = adaptive !== false && files.length > 1 && matches > threshold && lead.length + body.join("\n").length + 1 > limit;
  return { text: [lead, ...(overflow ? [...summaryRows(files, prefix, shaping), "# treść"] : []), ...body].join("\n"), next };
}

function renderFiles(input: Input, files: readonly FileHits[], head: string, prefix: string, counted: boolean): Rendered {
  const offset = pageOffset(input);
  const { page, next } = pageOf(files, offset, integerOf(input, "head_limit", 1000));
  const rows = page.map((file) => file.path.slice(prefix.length) + (counted ? ":" + String(file.count) : ""));
  return { text: [head + pagingText(offset, page.length, files.length, next, "pliki"), ...rows].join("\n"), next };
}

function shapingOf(input: Input, mode: string): Shaping {
  const around = integerOf(input, "-C", 0);
  return {
    mode,
    scope: textOf(input, "scope"),
    enclosing: flagOf(input, "enclosing", false),
    before: integerOf(input, "-B", around),
    after: integerOf(input, "-A", around),
    numbered: flagOf(input, "-n", true),
    onlyMatching: flagOf(input, "only_matching", false),
    trim: flagOf(input, "trim", false),
    maxColumns: Math.max(20, integerOf(input, "max_columns", 500)),
    sort: textOf(input, "sort"),
  };
}

function rgMode(input: Input, shaping: Shaping, patterns: readonly string[]): RgRequest["mode"] {
  if (flagOf(input, "files_without_match", false)) return "without";
  const needsRows = shaping.mode === "content" || shaping.scope !== undefined || shaping.sort === "rank" || patterns.length > 1;
  return needsRows ? "json" : "count";
}

/**
 * Realizuje wywołanie narzędzia przeszukiwania treści: składa żądanie, uruchamia wyszukiwanie,
 * odfiltrowuje ścieżki chronione, przetwarza i porządkuje trafienia oraz składa wynik w trybie
 * wybranym przez wywołanie.
 *
 * @param input Wartości wejściowe wywołania narzędzia (wzorce, ścieżki, tryb wyniku, parametry wspólne).
 * @param context Kontekst wywołania narzędzia dostarczający kontrolę dostępu, katalog roboczy,
 *   zmienne środowiskowe oraz uruchamianie procesu wyszukiwania.
 * @returns Obietnica rozwiązywana wynikiem narzędzia z trafieniami w wybranym trybie.
 */
async function run(input: Input, context: ToolContext): Promise<ToolResult> {
  await authorizeRemoteRead(context, input);
  const settings = readFilesSettings(context.env);
  const patterns = patternsOf(input);
  const paths = searchPaths(input, context);
  const shaping = shapingOf(input, textOf(input, "output_mode") ?? "files_with_matches");
  const mode = rgMode(input, shaping, patterns);
  const outcome = await runRipgrep(context, requestOf(input, context, settings, patterns, paths, mode));
  const [allowed, hidden] = context.guard.partition(outcome.files.map((file) => file.path), context.cwd);
  const visible = new Set(allowed);
  let files = outcome.files.filter((file) => visible.has(file.path));
  if (mode === "json" && (shaping.scope !== undefined || shaping.enclosing)) files = (await Promise.all(files.map((file) => refineFile(context, file, shaping, settings)))).filter((file) => file.count > 0);
  files = await sortFiles(context, files, shaping.sort);
  const matches = files.reduce((sum, file) => sum + file.count, 0);
  const data: Record<string, unknown> = { total_matches: matches, files: files.map((file) => ({ path: file.path, count: file.count })), hidden_by_policy: hidden, timed_out: outcome.timedOut, truncated: outcome.truncated, cut_short: outcome.cutShort };
  const notes = tail(outcome, hidden);
  if (files.length === 0) return finishResult(input, (mode === "without" ? "brak plików bez trafień" : "brak trafień") + notes, data);
  const prefix = commonDirectory(files.map((file) => file.path));
  const lead = prefix === "" ? "" : prefix + " · ";
  if (mode === "without") {
    const rendered = renderFiles(input, files, lead + plural(files.length, "plik", "pliki", "plików") + " bez trafień" + notes, prefix, false);
    return finishResult(input, rendered.text, { ...data, next_cursor: rendered.next === null ? null : String(rendered.next) });
  }
  const head = lead + plural(matches, "trafienie", "trafienia", "trafień") + " w " + plural(files.length, "pliku", "plikach", "plikach") + patternCounts(files, patterns, input) + notes;
  const by = textOf(input, "count_by");
  let rendered: Rendered;
  if (by !== undefined) rendered = { text: [head, ...countRows(files, prefix, by)].join("\n"), next: null };
  else if (shaping.mode === "content") rendered = renderContent(input, files, shaping, head, prefix, charLimit(input, context), settings.searchAdaptiveThreshold);
  else rendered = renderFiles(input, files, head, prefix, shaping.mode === "count");
  return finishResult(input, rendered.text, { ...data, next_cursor: rendered.next === null ? null : String(rendered.next) });
}

/** Definicja narzędzia `SearchContent` udostępniającego przeszukiwanie treści plików wyrażeniem regularnym. */
const searchContent: ToolDefinition = defineTool<Input>({
  name: "SearchContent",
  title: "Wyszukiwanie treści",
  description:
    "Przeszukuje treść plików wyrażeniem regularnym (ripgrep) i zwraca pliki, liczby albo dopasowane wiersze. Pierwszy wiersz podaje wspólny katalog, liczbę trafień i plików oraz cursor; trafienia są pogrupowane według pliku: ścieżka względna, pod nią wiersz: treść (kontekst jako wiersz- treść).\n" +
    "- output_mode: files_with_matches (pliki), content (wiersze) albo count (liczby); kontekst -A, -B, -C działa z content.\n" +
    "- Przy wielu trafieniach wynik content zaczyna się licznikami plików i katalogów oraz pierwszymi trafieniami; pełna treść jest w pliku wyniku.\n" +
    "- scope ogranicza trafienia do kodu, komentarzy albo napisów; enclosing dopisuje obejmującą funkcję albo klasę; sort=rank stawia definicje i pliki źródłowe przed testami, dokumentacją i plikami generowanymi.\n" +
    "- patterns przyjmuje kilka wzorców jednym wywołaniem z licznikami na wzorzec; paths dodaje kolejne pliki i katalogi do path.\n" +
    "- Pliki ignorowane przez git i ukryte są pomijane (include_hidden=true dołącza ukryte); ścieżki chronione są pomijane, a ich liczba podana. Listę plików po nazwie zwraca SearchFile.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  inputSchema: {
    type: "object",
    properties: {
      pattern: { type: "string", minLength: 1, maxLength: 5000, description: "Wyrażenie regularne ripgrep do wyszukania; najwyżej 5000 znaków. Domyślnie brak (wymagany, gdy patterns jest pominięty)." },
      patterns: { type: "array", items: { type: "string", minLength: 1, maxLength: 5000 }, maxItems: PATTERNS_MAX, description: "Kilka wyrażeń w jednym wywołaniu; pierwszy wiersz podaje liczniki na wzorzec. Domyślnie brak." },
      path: { type: "string", minLength: 1, description: "Plik lub katalog do przeszukania. Domyślnie katalog roboczy." },
      paths: { type: "array", items: { type: "string", minLength: 1 }, maxItems: PATHS_MAX, description: "Dodatkowe pliki i katalogi do przeszukania; najwyżej 200. Domyślnie brak." },
      glob: { type: "string", minLength: 1, description: "Filtr nazw plików w składni glob (*.py); kilka filtrów rozdziela spacja. Domyślnie brak." },
      type: { type: "string", pattern: "^[A-Za-z0-9_+-]+$", description: "Typ plików ripgrep (ts, py, rust, md). Domyślnie brak." },
      output_mode: { type: "string", enum: ["content", "files_with_matches", "count"], description: "Wynik: files_with_matches (pliki), content (wiersze) albo count (liczby). Domyślnie files_with_matches." },
      "-A": { type: "integer", minimum: 0, maximum: 100, description: "Wiersze kontekstu po trafieniu, 0–100; tylko output_mode=content. Domyślnie wartość -C (0)." },
      "-B": { type: "integer", minimum: 0, maximum: 100, description: "Wiersze kontekstu przed trafieniem, 0–100; tylko output_mode=content. Domyślnie wartość -C (0)." },
      "-C": { type: "integer", minimum: 0, maximum: 100, description: "Wiersze kontekstu przed i po trafieniu, 0–100; tylko output_mode=content. Domyślnie 0." },
      "-i": { type: "boolean", description: "Ignoruje wielkość liter. Domyślnie false." },
      "-n": { type: "boolean", description: "Numeruje wiersze; tylko output_mode=content. Domyślnie true." },
      multiline: { type: "boolean", description: "Dopuszcza dopasowanie przez granice wierszy. Domyślnie false." },
      head_limit: { type: "integer", minimum: 0, description: "Najwyższa liczba wierszy wyniku na stronie; 0 oznacza brak limitu. Domyślnie 1000." },
      offset: { type: "integer", minimum: 0, description: "Liczba pominiętych wierszy wyniku. Domyślnie 0." },
      cursor: CURSOR_PROPERTY,
      fixed_strings: { type: "boolean", description: "Traktuje pattern jako tekst dosłowny. Domyślnie false." },
      sort: { type: "string", enum: ["path", "mtime", "rank"], description: "Kolejność plików: path, mtime (od najnowszych) albo rank (definicje i źródła przed testami, dokumentacją i plikami generowanymi). Domyślnie kolejność ripgrep." },
      max_columns: { type: "integer", minimum: 20, description: "Najwyższa liczba znaków w wierszu wyniku; dłuższy wiersz jest obcinany. Domyślnie 500." },
      max_count_per_file: { type: "integer", minimum: 0, description: "Najwyższa liczba trafień w jednym pliku; 0 oznacza brak limitu. Domyślnie 0." },
      files_without_match: { type: "boolean", description: "Zwraca pliki bez trafień. Domyślnie false." },
      adaptive: { type: "boolean", description: "Wartość true zwraca liczniki i pierwsze trafienia zamiast treści, gdy trafień jest więcej niż 50; false zawsze zwraca samą treść. Domyślnie liczniki przed treścią, gdy treść przekracza limit znaków." },
      count_by: { type: "string", enum: ["file", "dir", "ext"], description: "Liczniki grupowane według file, dir albo ext. Domyślnie brak." },
      dedupe_lines: { type: "boolean", description: "Zwija identyczne wiersze z liczbą wystąpień. Domyślnie false." },
      only_matching: { type: "boolean", description: "Zwraca same dopasowane fragmenty; tylko output_mode=content. Domyślnie false." },
      trim: { type: "boolean", description: "Usuwa białe znaki z początku i końca wierszy. Domyślnie false." },
      enclosing: { type: "boolean", description: "Dodaje nazwę obejmującej funkcji, metody albo klasy (wiersz ▸ nazwa); języki rozpoznawane przez strukturę plików. Domyślnie false." },
      scope: { type: "string", enum: ["code", "comments", "strings"], description: "Ogranicza trafienia do kodu, komentarzy albo napisów. Domyślnie brak." },
      include_hidden: { type: "boolean", description: "Przeszukuje także pliki i katalogi ukryte (nazwa z kropką). Domyślnie false." },
      ...SHARED_PROPERTIES,
    },
    additionalProperties: false,
  },
  run,
});

export { searchContent, rankScore, isDefinition };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
