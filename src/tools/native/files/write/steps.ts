// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/write/steps (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł sprawdza i normalizuje opisy pojedynczych zmian oraz wykonuje je
//   na treści pliku: zamianę fragmentu z tolerancją białych znaków, zamianę wyrażeniem
//   regularnym, zmianę zakresu wierszy, wstawienie przy kotwicy oraz zamianę elementu
//   strukturalnego, z filtrem świadomym stref składni i granic identyfikatorów. Wyznacza cel
//   ochrony przed zmianą poza zakresem oraz składa serie zmian kolejno na jednej treści.
// Zależności: klasa błędu i typ schematu z sektora rdzenia narzędzi, funkcje analizy i zmiany
//   tekstu z programu bezpieczeństwa oraz moduł `target` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../../core/index.ts";
import type { JsonSchemaProperty } from "../../core/index.ts";
import { OUTSIDE_ELEMENTS, adaptBlock, adaptReplacement, detectEol, elementsInRange, indentOf, keepLines, languageOf, lineAt, lineStarts, locate, regionAt, scanRegions, structureFormat, toEol } from "../../safety/index.ts";
import type { Element, MatchMode, RegionKind, TextMatch } from "../../safety/index.ts";
import { TARGET, cachedOutline, deepestContaining, parseTarget, removalRange, resolveTarget, valueRange } from "./target.ts";
import type { TargetSpec } from "./target.ts";

/** Tolerancja różnic białych znaków przy dopasowaniu fragmentu: dokładna, końcowe spacje, wcięcia albo pełna normalizacja. */
type Whitespace = "exact" | "trailing" | "indent" | "normalize";
/** Strefa składni objęta zamianą: kod, komentarze, napisy albo wszystkie strefy. */
type Scope = "code" | "comments" | "strings" | "all";

/** Jedna zmiana treści pliku w zapisie parametrów narzędzia Edit. */
interface ChangeSpec {
  old_string?: string;
  new_string: string;
  replace_all: boolean;
  occurrence?: number;
  regex: boolean;
  expected_count?: number;
  line_range?: [number, number];
  insert_after?: string;
  insert_before?: string;
  at_line?: number;
  in_lines?: [number, number];
  whitespace: Whitespace;
  on_missing: "error" | "skip";
  target?: TargetSpec;
  scope?: Scope;
  whole_identifier?: boolean;
}

/** Wynik jednej zmiany treści pliku: nowa treść, liczba zamian, cele oraz informacje o pominiętych wystąpieniach i usuniętych elementach. */
interface StepOutcome {
  text: string;
  replaced: number;
  /** Elementy uznane za cel zmiany; pusty wykaz oznacza cel domyślny warstwy bezpieczeństwa. */
  targets: string[];
  skippedRegions: number;
  skippedPartial: number;
  /** Zmiana identyfikatora we wszystkich wystąpieniach: podstawa kontroli kompletności. */
  rename: { from: string; to: string } | null;
  /** Nazwy elementów usuniętych w całości. */
  removed: string[];
  mode: MatchMode | "regex" | "lines" | "insert" | "element" | "skip";
}

interface Region {
  from: number;
  to: number;
  element: Element | null;
}

interface StepOptions {
  /** Usunięcie całego elementu (cel bez old_string i pusty new_string) jest dozwolone wyłącznie w planie dwukrokowym. */
  allowRemoval: boolean;
  /**
   * Największa liczba elementów obejmowanych przez `replace_all` jednym krokiem bez wskazanego celu; ponad nią cel
   * domyślny nie powstaje i pozostałe elementy wymagają potwierdzenia. Brak wartości wyłącza kontrolę (plan dwukrokowy).
   */
  massElements?: number;
}

/** Funkcja wykonująca pojedynczą zmianę treści pliku; umożliwia podstawienie wariantu dla komórek notebooka. */
type Stepper = (path: string, text: string, spec: ChangeSpec, options: StepOptions) => StepOutcome;

const MODE_ORDER: readonly MatchMode[] = ["exact", "eol", "trailing", "indent", "whitespace"];
const TOLERANCE: Readonly<Record<Whitespace, MatchMode>> = { exact: "exact", trailing: "trailing", indent: "indent", normalize: "whitespace" };
const SCOPES: Readonly<Record<Scope, readonly RegionKind[]>> = { code: ["code"], comments: ["comment"], strings: ["string"], all: ["code", "comment", "string"] };
const CODE_LANGUAGES: readonly string[] = ["javascript", "c", "go", "rust", "php", "python", "shell", "sql", "lua", "css", "scss"];
const IDENTIFIER = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const IDENTIFIER_PART = /[\p{L}\p{N}_$]/u;
const CANDIDATES_SHOWN = 8;
const CONTEXT_CHARS = 60;

const LINE_PAIR: JsonSchemaProperty = { type: "array", items: { type: "integer", minimum: 1 }, minItems: 2, maxItems: 2 };

/** Pola pojedynczej zmiany wspólne dla wywołania i dla pozycji listy `edits`. */
const CHANGE_PROPERTIES: Record<string, JsonSchemaProperty> = {
  old_string: { type: "string", description: "Fragment do zastąpienia; pusty napis w nieistniejącym pliku tworzy plik. Dopasowanie pomija różnice wcięć, białych znaków i końców wierszy. Domyślnie brak." },
  new_string: { type: "string", description: "Tekst zastępczy; pusty napis usuwa fragment. Domyślnie brak." },
  replace_all: { type: "boolean", description: "Zastępuje wszystkie dopasowania old_string; wyklucza occurrence. Domyślnie false." },
  occurrence: { type: "integer", minimum: 1, description: "Numer dopasowania do zastąpienia; wyklucza replace_all. Domyślnie brak." },
  regex: { type: "boolean", description: "Traktuje old_string jako wyrażenie regularne, a new_string może zawierać grupy ($1); wyklucza whitespace. Domyślnie false." },
  expected_count: { type: "integer", minimum: 1, description: "Wymagana liczba dopasowań; inna liczba odrzuca zmianę. Domyślnie brak." },
  line_range: { ...LINE_PAIR, description: "Zakres wierszy [od, do] zastępowany przez new_string. Domyślnie brak." },
  insert_after: { type: "string", minLength: 1, description: "Wiersz kotwicy, po którym wstawiany jest new_string. Domyślnie brak." },
  insert_before: { type: "string", minLength: 1, description: "Wiersz kotwicy, przed którym wstawiany jest new_string. Domyślnie brak." },
  at_line: { type: "integer", minimum: 1, description: "Numer wiersza: pozycja wstawienia albo zawężenie kotwicy. Domyślnie brak." },
  in_lines: { ...LINE_PAIR, description: "Zakres wierszy [od, do], w którym szukany jest old_string. Domyślnie cały plik albo granice target." },
  whitespace: { type: "string", enum: ["exact", "trailing", "indent", "normalize"], description: "Tolerancja białych znaków: exact, trailing, indent albo normalize; styl pliku jest zachowany. Domyślnie normalize." },
  on_missing: { type: "string", enum: ["error", "skip"], description: "Zachowanie przy braku dopasowania: error albo skip. Domyślnie error." },
  target: TARGET,
  scope: { type: "string", enum: ["code", "comments", "strings", "all"], description: "Strefy składni objęte zamianą: code, comments, strings albo all. Domyślnie code przy replace_all identyfikatora w pliku kodu, w pozostałych przypadkach all." },
  whole_identifier: { type: "boolean", description: "Dopasowuje wyłącznie cały identyfikator, bez części dłuższej nazwy. Domyślnie true przy replace_all identyfikatora, w pozostałych przypadkach false." },
};

function invalid(label: string, message: string): ToolError {
  return new ToolError("invalid_argument", label + message);
}

function linePair(raw: unknown, name: string, label: string): [number, number] | undefined {
  if (raw === undefined || raw === null) return undefined;
  const pair = raw as number[];
  const from = pair[0];
  const to = pair[1];
  if (!Array.isArray(raw) || from === undefined || to === undefined || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) throw invalid(label, name + " musi mieć postać [od, do], od ≥ 1 i do ≥ od.");
  return [from, to];
}

function checkExclusive(raw: Record<string, unknown>, label: string): void {
  const ways = [raw["line_range"] !== undefined, raw["insert_after"] !== undefined || raw["insert_before"] !== undefined, typeof raw["old_string"] === "string" && raw["old_string"] !== ""];
  if (ways.filter(Boolean).length > 1) throw invalid(label, "podaj dokładnie jeden sposób zmiany: old_string, line_range albo insert_after/insert_before.");
  if (raw["insert_after"] !== undefined && raw["insert_before"] !== undefined) throw invalid(label, "insert_after i insert_before wykluczają się.");
  if (raw["replace_all"] === true && raw["occurrence"] !== undefined) throw invalid(label, "replace_all i occurrence wykluczają się.");
  if (raw["regex"] === true && raw["whitespace"] !== undefined) throw invalid(label, "regex i whitespace wykluczają się.");
  if (typeof raw["new_string"] !== "string") throw invalid(label, "pole new_string jest wymagane.");
}

/** Sprawdza i normalizuje opis zmiany; `label` poprzedza komunikaty błędów pozycji listy `edits`. */
function parseSpec(raw: Record<string, unknown>, label = ""): ChangeSpec {
  checkExclusive(raw, label);
  const spec: ChangeSpec = {
    new_string: raw["new_string"] as string,
    replace_all: raw["replace_all"] === true,
    regex: raw["regex"] === true,
    whitespace: (raw["whitespace"] as Whitespace | undefined) ?? "normalize",
    on_missing: raw["on_missing"] === "skip" ? "skip" : "error",
  };
  for (const name of ["old_string", "insert_after", "insert_before"] as const) if (typeof raw[name] === "string") spec[name] = raw[name];
  for (const name of ["occurrence", "expected_count", "at_line"] as const) if (typeof raw[name] === "number") spec[name] = raw[name];
  for (const name of ["line_range", "in_lines"] as const) {
    const pair = linePair(raw[name], name, label);
    if (pair !== undefined) spec[name] = pair;
  }
  const target = parseTarget(raw["target"], label);
  if (target !== undefined) spec.target = target;
  if (typeof raw["scope"] === "string") spec.scope = raw["scope"] as Scope;
  if (typeof raw["whole_identifier"] === "boolean") spec.whole_identifier = raw["whole_identifier"];
  return spec;
}

function regionOf(path: string, text: string, spec: ChangeSpec): Region {
  const element = spec.target === undefined ? null : resolveTarget(path, text, spec.target);
  let from = element?.start ?? 0;
  let to = element?.end ?? text.length;
  if (spec.in_lines !== undefined) {
    const starts = lineStarts(text);
    from = Math.max(from, starts[spec.in_lines[0] - 1] ?? text.length);
    to = Math.min(to, starts[spec.in_lines[1]] ?? text.length);
  }
  return { from, to: Math.max(from, to), element };
}

function regexCandidates(text: string, pattern: string, region: Region, starts: readonly number[]): TextMatch[] {
  let compiled: RegExp;
  try {
    compiled = new RegExp(pattern, "gmu");
  } catch (failure) {
    throw new ToolError("invalid_argument", "Niepoprawne wyrażenie regularne: " + (failure as Error).message + ".");
  }
  const found: TextMatch[] = [];
  for (const match of text.slice(region.from, region.to).matchAll(compiled)) {
    if (match[0] === "") continue;
    const start = region.from + match.index;
    found.push({ start, end: start + match[0].length, text: match[0], mode: "exact", line: lineAt(starts, start), wholeLines: false });
  }
  return found;
}

/** Dopasowania fragmentu w granicach celu, w najściślejszym trybie dopuszczonym przez `whitespace`. */
function candidates(text: string, spec: ChangeSpec, region: Region): TextMatch[] {
  const starts = lineStarts(text);
  const needle = spec.old_string ?? "";
  if (spec.regex) return regexCandidates(text, needle, region, starts);
  const found = locate(text.slice(region.from, region.to), needle).map((match) => ({ ...match, start: match.start + region.from, end: match.end + region.from, line: lineAt(starts, match.start + region.from) }));
  const loosest = MODE_ORDER.indexOf(TOLERANCE[spec.whitespace]);
  return found.filter((match) => MODE_ORDER.indexOf(match.mode) <= loosest);
}

function isIdentifierRename(spec: ChangeSpec): boolean {
  return spec.replace_all && !spec.regex && IDENTIFIER.test(spec.old_string ?? "");
}

function partOfLongerName(text: string, match: TextMatch): boolean {
  const first = text.charAt(match.start);
  const last = text.charAt(match.end - 1);
  const before = match.start > 0 ? text.charAt(match.start - 1) : "";
  const after = text.charAt(match.end);
  return (IDENTIFIER_PART.test(first) && before !== "" && IDENTIFIER_PART.test(before)) || (IDENTIFIER_PART.test(last) && after !== "" && IDENTIFIER_PART.test(after));
}

/** Filtr świadomy składni: odrzuca dopasowania w strefach wyłączonych i części dłuższych identyfikatorów. */
function filterAware(path: string, text: string, spec: ChangeSpec, matches: TextMatch[]): { kept: TextMatch[]; regions: number; partial: number } {
  const rename = isIdentifierRename(spec);
  const language = languageOf(path);
  const scope = spec.scope ?? (rename && CODE_LANGUAGES.includes(language) ? "code" : "all");
  const whole = spec.whole_identifier ?? rename;
  if (scope === "all" && !whole) return { kept: matches, regions: 0, partial: 0 };
  const zones = scope === "all" ? [] : scanRegions(text, language);
  const kept: TextMatch[] = [];
  let regions = 0;
  let partial = 0;
  for (const match of matches) {
    if (whole && partOfLongerName(text, match)) partial += 1;
    else if (scope !== "all" && !SCOPES[scope].includes(regionAt(zones, match.start))) regions += 1;
    else kept.push(match);
  }
  return { kept, regions, partial };
}

/** Najbliższy wiersz pliku do pierwszego wiersza szukanego fragmentu, według liczby wspólnych wyrazów. */
function nearestFragment(text: string, needle: string): string {
  const wanted = new Set((needle.split("\n").find((line) => line.trim() !== "") ?? "").split(/\W+/u).filter((word) => word.length > 1));
  if (wanted.size === 0) return "";
  let best = { score: 0, line: 0, content: "" };
  text.split("\n").forEach((content, index) => {
    const score = content.split(/\W+/u).filter((word) => wanted.has(word)).length;
    if (score > best.score) best = { score, line: index + 1, content };
  });
  return best.score * 2 < wanted.size ? "" : " Najbliższy fragment w. " + String(best.line) + ": " + best.content.trim().slice(0, 100);
}

function candidateLines(path: string, text: string, matches: readonly TextMatch[]): string {
  const elements = cachedOutline(path, text);
  const rows = matches.slice(0, CANDIDATES_SHOWN).map((match) => {
    const owner = deepestContaining(elements, match.start, match.end);
    const lineStart = text.lastIndexOf("\n", match.start - 1) + 1;
    const context = text.slice(lineStart, lineStart + 200).split("\n")[0]?.trim().slice(0, CONTEXT_CHARS) ?? "";
    return "  w. " + String(match.line) + (owner === undefined ? "" : " [" + owner.kind + " " + owner.path + "]") + ": " + context;
  });
  return rows.join("\n");
}

function missing(text: string, spec: ChangeSpec, found: number, filtered: { regions: number; partial: number }): ToolError {
  if (found > 0) {
    const why = [filtered.regions > 0 ? String(filtered.regions) + " w strefach poza scope" : "", filtered.partial > 0 ? String(filtered.partial) + " jako część dłuższego identyfikatora" : ""].filter((part) => part !== "");
    return new ToolError("no_match", "Wszystkie dopasowania zostały pominięte: " + why.join(", ") + ".", "Podaj scope=all albo whole_identifier=false, jeżeli zmiana ma je objąć.");
  }
  const where = spec.target !== undefined || spec.in_lines !== undefined ? " w granicach wskazanego celu" : "";
  return new ToolError("no_match", "Nie znaleziono fragmentu" + where + " (tolerancja: " + spec.whitespace + ")." + nearestFragment(text, spec.old_string ?? ""), "Odczytaj aktualną treść i podaj fragment ponownie.");
}

/** Wybór dopasowań do zamiany; niejednoznaczność jest odmową z wykazem kandydatów. */
function choose(path: string, text: string, spec: ChangeSpec, matches: TextMatch[]): TextMatch[] {
  if (spec.expected_count !== undefined && matches.length !== spec.expected_count)
    throw new ToolError("count_mismatch", "Dopasowań jest " + String(matches.length) + ", oczekiwano " + String(spec.expected_count) + ".\n" + candidateLines(path, text, matches));
  if (spec.replace_all) return matches;
  if (spec.occurrence !== undefined) {
    const chosen = matches[spec.occurrence - 1];
    if (chosen === undefined) throw new ToolError("no_match", "Dopasowań jest " + String(matches.length) + ", brak dopasowania numer " + String(spec.occurrence) + ".");
    return [chosen];
  }
  if (matches.length > 1 && spec.expected_count === undefined)
    throw new ToolError("ambiguous_match", "Fragment występuje " + String(matches.length) + " razy:\n" + candidateLines(path, text, matches), "Wskaż occurrence, target albo in_lines, rozszerz fragment albo podaj replace_all=true.");
  return matches;
}

function expandGroups(template: string, match: RegExpExecArray): string {
  return template.replace(/\$(\d+|&|\$)|\\(\d+)/g, (_whole, dollar: string | undefined, slash: string | undefined) => {
    if (dollar === "$") return "$";
    if (dollar === "&") return match[0];
    return match[Number(dollar ?? slash)] ?? "";
  });
}

function replacementFor(text: string, spec: ChangeSpec, match: TextMatch): string {
  if (!spec.regex) return adaptReplacement(spec.new_string, spec.old_string ?? "", match, text);
  const groups = new RegExp(spec.old_string ?? "", "mu").exec(match.text);
  const expanded = groups === null ? spec.new_string : expandGroups(spec.new_string, groups);
  return toEol(expanded, text.includes("\n") ? detectEol(text) : "\n");
}

/**
 * Elementy objęte dopasowaniem w całości, bez zagnieżdżonych w innym objętym: to one są celem, a nie element
 * nadrzędny, więc usunięcie metody albo klucza razem z pustym wierszem czy przecinkiem nadal wymaga potwierdzenia.
 */
function swallowed(elements: readonly Element[], start: number, end: number): Element[] {
  const inside = elements.filter((element) => element.end > element.start && start <= element.start && element.end <= end);
  const top = Math.min(...inside.map((element) => element.depth));
  return inside.filter((element) => element.depth === top);
}

/** Cel kroku: element wskazany przez agenta albo elementy obejmujące dopasowania; dopasowanie przez granicę elementów nie wyznacza celu. */
function targetsOf(path: string, text: string, region: Region, ranges: readonly (readonly [number, number])[]): string[] {
  if (region.element !== null) return [region.element.path];
  const elements = cachedOutline(path, text);
  if (elements.length === 0) return [];
  const targets = new Set<string>();
  for (const [start, end] of ranges) {
    const owner = deepestContaining(elements, start, end);
    const whole = swallowed(elements, start, end).filter((element) => owner === undefined || element.depth > owner.depth);
    if (whole.length > 0) for (const element of whole) targets.add(element.path);
    else if (owner !== undefined) targets.add(owner.path);
    else if (elementsInRange(elements, start, Math.max(end, start + 1)).length === 0) targets.add(OUTSIDE_ELEMENTS);
  }
  return [...targets];
}

function emptyOutcome(text: string): StepOutcome {
  return { text, replaced: 0, targets: [], skippedRegions: 0, skippedPartial: 0, rename: null, removed: [], mode: "skip" };
}

function replaceStep(path: string, text: string, spec: ChangeSpec, options: StepOptions): StepOutcome {
  const region = regionOf(path, text, spec);
  const found = candidates(text, spec, region);
  const filtered = filterAware(path, text, spec, found);
  if (filtered.kept.length === 0) {
    if (spec.on_missing === "skip") return emptyOutcome(text);
    throw missing(text, spec, found.length, filtered);
  }
  const chosen = choose(path, text, spec, filtered.kept);
  const parts: string[] = [];
  let cursor = 0;
  for (const match of chosen) {
    parts.push(text.slice(cursor, match.start), replacementFor(text, spec, match));
    cursor = match.end;
  }
  parts.push(text.slice(cursor));
  const rename = isIdentifierRename(spec) && IDENTIFIER.test(spec.new_string) ? { from: spec.old_string ?? "", to: spec.new_string } : null;
  const located = targetsOf(path, text, region, chosen.map((match) => [match.start, match.end] as const));
  const targets = options.massElements !== undefined && spec.replace_all && region.element === null && located.length > options.massElements ? [] : located;
  return { text: parts.join(""), replaced: chosen.length, targets, skippedRegions: filtered.regions, skippedPartial: filtered.partial, rename, removed: [], mode: spec.regex ? "regex" : (chosen[0] as TextMatch).mode };
}

/** Tekst wstawiany jako pełne wiersze w stylu końców wierszy pliku. */
function asLines(text: string, insert: string): string {
  if (insert === "") return "";
  const eol = text.includes("\n") ? detectEol(text) : "\n";
  const shaped = toEol(insert, eol);
  return shaped.endsWith(eol) ? shaped : shaped + eol;
}

function splice(text: string, start: number, end: number, insert: string): string {
  return text.slice(0, start) + insert + text.slice(end);
}

function rangeStep(path: string, text: string, spec: ChangeSpec): StepOutcome {
  const [from, to] = spec.line_range as [number, number];
  const lines = keepLines(text);
  if (to > lines.length) throw new ToolError("out_of_range", "line_range [" + String(from) + ", " + String(to) + "] wykracza poza plik (wierszy: " + String(lines.length) + ").");
  const starts = lineStarts(text);
  const start = starts[from - 1] ?? text.length;
  const end = starts[to] ?? text.length;
  const region = regionOf(path, text, spec);
  let insert = asLines(text, spec.new_string);
  if (end === text.length && !text.endsWith("\n")) insert = insert.replace(/\r?\n$/, "");
  return { ...emptyOutcome(splice(text, start, end, insert)), replaced: 1, targets: targetsOf(path, text, region, [[start, end]]), mode: "lines" };
}

function anchorRows(text: string, anchor: string): number[] {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const exact = lines.flatMap((line, index) => (line.trim() === anchor.trim() ? [index + 1] : []));
  return exact.length > 0 ? exact : lines.flatMap((line, index) => (line.includes(anchor) ? [index + 1] : []));
}

function anchorRow(text: string, spec: ChangeSpec, anchor: string): number | null {
  const rows = anchorRows(text, anchor);
  if (rows.length === 0) {
    if (spec.on_missing === "skip") return null;
    throw new ToolError("no_match", "Nie znaleziono wiersza kotwicy." + nearestFragment(text, anchor));
  }
  if (spec.at_line !== undefined) {
    const wanted = spec.at_line;
    return rows.reduce((best, row) => (Math.abs(row - wanted) < Math.abs(best - wanted) ? row : best));
  }
  if (rows.length > 1) throw new ToolError("ambiguous_match", "Wiersz kotwicy występuje " + String(rows.length) + " razy (wiersze: " + rows.slice(0, 10).join(", ") + ").", "Podaj at_line, aby wskazać właściwy wiersz.");
  return rows[0] as number;
}

const INDEXED_KINDS: readonly string[] = ["key", "item", "table"];

/** Element istniejący przed zmianą, który po wstawieniu obejmuje wstawiony zakres (wiersz przylegający do początku elementu). */
function adoptingElement(path: string, before: readonly Element[], after: string, start: number, end: number): Element | undefined {
  let elements: Element[];
  try {
    elements = cachedOutline(path, after);
  } catch {
    return undefined;
  }
  const known = new Set(before.map((element) => element.path));
  return deepestContaining(elements.filter((element) => known.has(element.path) && !INDEXED_KINDS.includes(element.kind)), start, end);
}

/** Cel wstawienia: element obejmujący pozycję albo głębszy element, do którego wstawiony wiersz przylega; w pozostałych przypadkach treść poza elementami. */
function insertOwner(path: string, text: string, after: string, offset: number, length: number): string {
  const before = cachedOutline(path, text);
  const inside = before.filter((element) => element.start < offset && offset < element.end);
  const owner = inside.reduce<Element | undefined>((best, element) => (best === undefined || element.depth >= best.depth ? element : best), undefined);
  const adopted = adoptingElement(path, before, after, offset, offset + length);
  if (adopted !== undefined && (owner === undefined || adopted.depth > owner.depth)) return adopted.path;
  return owner?.path ?? OUTSIDE_ELEMENTS;
}

/** Wstawienie pełnych wierszy na pozycji znaku; plik bez końcowego znaku nowego wiersza pozostaje bez niego. */
function insertAt(path: string, text: string, offset: number, spec: ChangeSpec): StepOutcome {
  const open = offset === text.length && text !== "" && !text.endsWith("\n");
  const lines = asLines(text, spec.new_string);
  const insert = open ? (text.includes("\r\n") ? "\r\n" : "\n") + lines.replace(/\r?\n$/, "") : lines;
  const after = splice(text, offset, offset, insert);
  const region = regionOf(path, text, spec);
  const targets = region.element !== null ? [region.element.path] : [insertOwner(path, text, after, offset, insert.length)];
  return { ...emptyOutcome(after), replaced: 1, targets, mode: "insert" };
}

function anchorStep(path: string, text: string, spec: ChangeSpec): StepOutcome {
  const after = spec.insert_after !== undefined;
  const row = anchorRow(text, spec, (after ? spec.insert_after : spec.insert_before) as string);
  if (row === null) return emptyOutcome(text);
  const starts = lineStarts(text);
  return insertAt(path, text, starts[after ? row : row - 1] ?? text.length, spec);
}

function lineStep(path: string, text: string, spec: ChangeSpec): StepOutcome {
  const starts = lineStarts(text);
  const count = keepLines(text).length;
  const row = spec.at_line as number;
  if (row > count + 1) throw new ToolError("out_of_range", "at_line " + String(row) + " wykracza poza plik (wierszy: " + String(count) + ").");
  return insertAt(path, text, row > count ? text.length : (starts[row - 1] ?? text.length), spec);
}

/** Zamiennik całego symbolu we wcięciu elementu; element zaczynający się w środku wiersza przyjmuje zamiennik dosłownie. */
function symbolText(text: string, start: number, end: number, insert: string): string {
  const before = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
  if (before.trim() !== "") return insert;
  const shaped = adaptBlock(insert, before + indentOf(text.slice(start, end)), text);
  return shaped.startsWith(before) ? shaped.slice(before.length) : shaped;
}

/** Pozycja pierwszego znaku za odstępami i komentarzami w zakresie tekstu. */
function skipComments(text: string, from: number, to: number, language: string): number {
  const zones = scanRegions(text, language);
  let at = from;
  for (;;) {
    while (at < to && /\s/.test(text.charAt(at))) at += 1;
    const position = at;
    const zone = zones.find((candidate) => candidate.start <= position && position < candidate.end);
    if (at >= to || zone === undefined || zone.kind !== "comment") return at;
    at = zone.end;
  }
}

/** Początek zamiany symbolu: komentarz wiodący elementu pozostaje w pliku, gdy zamiennik nie zaczyna się komentarzem. */
function symbolStart(path: string, text: string, element: Element, insert: string): number {
  const language = languageOf(path);
  if (skipComments(insert, 0, insert.length, language) > insert.length - insert.trimStart().length) return element.start;
  const code = skipComments(text, element.start, element.end, language);
  if (code >= element.end) return element.start;
  const lineStart = text.lastIndexOf("\n", code - 1) + 1;
  if (lineStart <= element.start) return element.start;
  return text.slice(lineStart, code).trim() === "" ? lineStart : code;
}

/** Zamiennik całego elementu: wcięcie symbolu z pliku oraz końcowe puste wiersze elementu zastępowanego. */
function wholeText(text: string, start: number, end: number, insert: string, symbol: boolean, eol: "\n" | "\r\n"): string {
  const body = symbol ? symbolText(text, start, end, insert) : insert;
  return toEol(body.trimEnd(), eol) + (/\s*$/.exec(text.slice(start, end))?.[0] ?? "");
}

/** Wielowierszowa wartość klucza JSON we wcięciu wiersza klucza; pozostałe formaty przyjmują wartość dosłownie. */
function jsonValueText(path: string, text: string, element: Element, insert: string): string {
  if (structureFormat(path) !== "json" || !insert.includes("\n")) return insert;
  const base = indentOf(text.slice(text.lastIndexOf("\n", element.start - 1) + 1, element.start));
  const shaped = adaptBlock(insert, base, text);
  return shaped.startsWith(base) ? shaped.slice(base.length) : shaped;
}

/** Zamiana całego elementu wskazanego celem; dla klucza zamieniana jest wartość, pusty new_string usuwa element. */
function elementStep(path: string, text: string, spec: ChangeSpec, options: StepOptions): StepOutcome {
  const element = resolveTarget(path, text, spec.target as TargetSpec);
  if (spec.new_string === "") {
    if (!options.allowRemoval) throw new ToolError("two_step_required", "Usunięcie elementu " + element.path + " wymaga dwóch kroków.", "Wywołaj action=plan z tą zmianą w edits, a potem action=apply z plan_id.");
    const [start, end] = removalRange(path, text, element);
    return { ...emptyOutcome(splice(text, start, end, "")), replaced: 1, targets: [element.path], removed: [element.name], mode: "element" };
  }
  const [from, end] = valueRange(path, text, element);
  const whole = from === element.start && end === element.end;
  const symbol = whole && (spec.target as TargetSpec).symbol !== undefined;
  const start = symbol ? symbolStart(path, text, element, spec.new_string) : from;
  const eol = text.includes("\n") ? detectEol(text) : "\n";
  const shaped = whole ? wholeText(text, start, end, spec.new_string, symbol, eol) : toEol(jsonValueText(path, text, element, spec.new_string), eol);
  return { ...emptyOutcome(splice(text, start, end, shaped)), replaced: 1, targets: [element.path], mode: "element" };
}

/** Wykonuje jedną zmianę na treści pliku i wyznacza jej cel; treść poza zmienianym zakresem pozostaje nietknięta. */
function runStep(path: string, text: string, spec: ChangeSpec, options: StepOptions): StepOutcome {
  if (spec.line_range !== undefined) return rangeStep(path, text, spec);
  if (spec.insert_after !== undefined || spec.insert_before !== undefined) return anchorStep(path, text, spec);
  if (spec.old_string !== undefined && spec.old_string !== "") return replaceStep(path, text, spec, options);
  if (spec.at_line !== undefined) return lineStep(path, text, spec);
  if (spec.target !== undefined) return elementStep(path, text, spec, options);
  throw new ToolError("invalid_argument", "Podaj sposób zmiany: old_string, line_range, insert_after, insert_before, at_line albo target.");
}

/** Wykonuje serię zmian kolejno na jednej treści; błąd dowolnej zmiany przerywa serię z numerem pozycji. */
function runSteps(path: string, text: string, specs: readonly ChangeSpec[], options: StepOptions, stepper: Stepper = runStep): StepOutcome {
  const total = emptyOutcome(text);
  const targets = new Set<string>();
  let defaulted = false;
  specs.forEach((spec, index) => {
    let step: StepOutcome;
    try {
      step = stepper(path, total.text, spec, options);
    } catch (failure) {
      if (failure instanceof ToolError && specs.length > 1) throw new ToolError(failure.code, "edits[" + String(index) + "]: " + failure.message, failure.hint);
      throw failure;
    }
    if (step.replaced > 0 && step.targets.length === 0) defaulted = true;
    step.targets.forEach((target) => targets.add(target));
    total.text = step.text;
    total.replaced += step.replaced;
    total.skippedRegions += step.skippedRegions;
    total.skippedPartial += step.skippedPartial;
    total.rename = total.rename ?? step.rename;
    total.removed.push(...step.removed);
    if (step.mode !== "skip") total.mode = step.mode;
  });
  total.targets = defaulted ? [] : [...targets];
  return total;
}

export { CHANGE_PROPERTIES, parseSpec, runStep, runSteps };
export type { ChangeSpec, StepOptions, StepOutcome, Stepper };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
