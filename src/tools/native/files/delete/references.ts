// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/delete/references (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi kontrolę kompletności usunięcia: wyszukuje odwołania do
//   usuwanych plików i katalogów pozostające w plikach nieobjętych usunięciem, rozpoznaje
//   wiersze importu wskazujące usuwany moduł lub katalog, obejmuje kontrolą pliki modułów
//   wewnątrz usuwanych katalogów oraz składa grupy alarmu i zwięzły wykaz pozostawionych odwołań.
// Zależności: moduły `node:fs` i `node:path`, typ kontekstu oraz funkcje i typy analizy odwołań
//   z sektora rdzenia narzędzi i programu bezpieczeństwa oraz moduł `targets` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readdirSync } from "node:fs";
import type { Dirent } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import type { ToolContext } from "../../core/index.ts";
import { candidateFiles, contextRunner, findReferences, formatReferences, unconfirmedItems } from "../../safety/index.ts";
import type { AlarmGroup, ImpactItem, Reference, ReferenceCategory, ReferenceReport } from "../../safety/index.ts";
import { contains } from "./targets.ts";
import type { Target } from "./targets.ts";

/** Pozostawione odwołania do jednej usuwanej pozycji. */
interface Leftover {
  target: string;
  report: ReferenceReport;
}

/** Podsumowanie kontroli kompletności: pozostawione odwołania oraz liczba pozycji pominiętych po przekroczeniu limitu. */
interface LeftoverSummary {
  leftovers: Leftover[];
  /** Liczba pozycji pominiętych w kontroli po przekroczeniu limitu Operatora. */
  unchecked: number;
}

const MODULE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".py", ".pyi", ".go", ".rs", ".rb", ".php", ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp", ".cs", ".scala", ".dart", ".sh"]);
const GENERIC_STEMS = new Set(["index", "main", "mod", "init", "__init__", "lib", "app", "test", "utils", "types"]);
const IMPORT_WORDS = /\b(?:import|from|require|include|use|source|load|mod)\b/;
const STEM_LENGTH_MIN = 3;
const ROOT_LEVELS_MAX = 16;
const INNER_SCAN_MAX = 5000;
const INNER_SKIPPED = new Set(["node_modules", ".git", ".venv", "__pycache__", "dist", "build", "target"]);
const EMPTY_COUNTS: Readonly<Record<ReferenceCategory, number>> = { code: 0, import: 0, config: 0, docs: 0, test: 0, filename: 0 };

const INDEX_STEMS = new Set(["index", "__init__", "mod"]);

/** Nazwa wyszukiwana dla pozycji i tryb oceny trafień: `strict` wymaga wiersza importu wskazującego dokładnie tę pozycję. */
interface Lookup {
  name: string;
  strict: boolean;
}

/**
 * Nazwy wyszukiwane dla pozycji: nazwa modułu bez rozszerzenia dla plików kodu, w pozostałych przypadkach pełna nazwa.
 * Moduł o nazwie pospolitej albo krótszej niż trzy znaki jest dodatkowo wyszukiwany nazwą modułu w trybie ścisłym,
 * a plik wejściowy katalogu (`index`, `__init__`, `mod`) także nazwą katalogu, bo import zwykle nie zawiera rozszerzenia.
 */
function lookups(target: Target): Lookup[] {
  const name = basename(target.path);
  const stem = basename(name, extname(name));
  const module = target.kind !== "directory" && MODULE_EXTENSIONS.has(extname(name).toLowerCase());
  if (module && stem.length >= STEM_LENGTH_MIN && !GENERIC_STEMS.has(stem.toLowerCase())) return [{ name: stem, strict: false }];
  if (!module || stem === "") return [{ name, strict: false }];
  const parent = basename(dirname(target.path));
  return [{ name, strict: false }, { name: stem, strict: true }, ...(INDEX_STEMS.has(stem.toLowerCase()) && parent !== "" ? [{ name: parent, strict: true }] : [])];
}

/** Pierwsza nazwa wyszukiwana dla pozycji. */
function searchName(target: Target): string {
  return lookups(target)[0]?.name ?? basename(target.path);
}

const SPECIFIER = /['"`]([^'"`\s]+)['"`]/g;

/** Czy ścieżka z wiersza importu wskazuje usuwany moduł albo katalog, którego jest plikiem wejściowym. */
function specifierHits(specifier: string, from: string, target: Target, stem: string): boolean {
  const base = target.path.slice(0, target.path.length - extname(target.path).length);
  const directory = dirname(target.path);
  const entry = INDEX_STEMS.has(stem.toLowerCase());
  if (specifier.startsWith(".")) {
    const pointed = resolve(dirname(from), specifier);
    const bare = MODULE_EXTENSIONS.has(extname(pointed).toLowerCase()) ? pointed.slice(0, pointed.length - extname(pointed).length) : pointed;
    return bare === base || pointed === target.path || (entry && pointed === directory);
  }
  const parent = basename(directory);
  const plain = specifier.replace(/\.[a-z]+$/i, "");
  return plain.endsWith(parent + "/" + stem) || (entry && (plain === parent || plain.endsWith("/" + parent)));
}

/** Import zapisany nazwami członów bez cudzysłowów (`from pkg import io`, `import pkg.io`, `from . import io`, `mod io;`). */
function dottedHits(text: string, from: string, target: Target, stem: string): boolean {
  const directory = dirname(target.path);
  const parent = escaped(basename(directory));
  const name = escaped(stem);
  const entry = INDEX_STEMS.has(stem.toLowerCase());
  if (new RegExp("\\b" + parent + "(?:\\.|::)" + name + "\\b").test(text)) return true;
  if (new RegExp("\\bfrom\\s+\\.*[\\w.]*\\b" + parent + "\\s+import\\s+[^#]*\\b" + name + "\\b").test(text)) return true;
  if (entry && new RegExp("\\b(?:import|from|use)\\s+\\.*[\\w.:]*\\b" + parent + "\\b").test(text)) return true;
  if (dirname(from) !== directory) return false;
  return new RegExp("\\bfrom\\s+\\.+" + name + "\\b|\\bfrom\\s+\\.+\\s+import\\s+[^#]*\\b" + name + "\\b|^\\s*(?:import|mod|use)\\s+" + name + "\\b").test(text);
}

/** Ocena ścisła: wiersz importu, którego ścieżka albo nazwy członów prowadzą do usuwanej pozycji. */
function importsTarget(reference: Reference, target: Target): boolean {
  if (reference.line === 0 || !IMPORT_WORDS.test(reference.text)) return false;
  const name = basename(target.path);
  const stem = basename(name, extname(name));
  for (const match of reference.text.matchAll(SPECIFIER)) if (specifierHits(match[1] ?? "", reference.path, target, stem)) return true;
  return dottedHits(reference.text, reference.path, target, stem);
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Czy wiersz odwołuje się do pozycji jako do ścieżki albo modułu, a nie do przypadkowego słowa o tej samej nazwie. Zbieżność samej nazwy pliku liczy się wyłącznie dla usuwanego pliku (na przykład test modułu), nie dla katalogu. */
function pointsAtTarget(reference: Reference, target: Target, name: string): boolean {
  if (reference.line === 0) return target.kind !== "directory";
  const full = basename(target.path);
  if (full !== name && reference.text.includes(full)) return true;
  const pathLike = new RegExp("(?:[/'\"`]" + escaped(name) + "(?:[/'\"`.]|$))|(?:" + escaped(name) + "/)");
  if (pathLike.test(reference.text)) return true;
  return target.kind !== "directory" && full !== name && IMPORT_WORDS.test(reference.text);
}

function filtered(report: ReferenceReport, references: Reference[], label: string): ReferenceReport {
  const counts = { ...EMPTY_COUNTS };
  for (const reference of references) counts[reference.category] += 1;
  return { name: label, references, counts, total: references.length, truncated: report.truncated, filesScanned: report.filesScanned };
}

/** Najbliższy katalog nadrzędny z repozytorium git; bez repozytorium katalog roboczy. */
function projectRoot(start: string, fallback: string): string {
  let current = start;
  for (let level = 0; level < ROOT_LEVELS_MAX; level += 1) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return fallback;
}

function entriesOf(directory: string): Dirent[] {
  try {
    return readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Pliki modułów wewnątrz usuwanego katalogu (bez katalogów zależności i danych repozytorium), najwyżej `INNER_SCAN_MAX` wpisów. */
function innerModules(directory: string): Target[] {
  const found: Target[] = [];
  const pending = [directory];
  let scanned = 0;
  while (pending.length > 0 && scanned < INNER_SCAN_MAX) {
    const current = pending.pop() as string;
    for (const entry of entriesOf(current)) {
      scanned += 1;
      const path = join(current, entry.name);
      if (entry.isDirectory() && !INNER_SKIPPED.has(entry.name)) pending.push(path);
      else if (entry.isFile() && MODULE_EXTENSIONS.has(extname(entry.name).toLowerCase())) found.push({ path, kind: "file", files: 1, bytes: 0 });
    }
  }
  return found.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Pozycje objęte kontrolą: pozycje planu, a po nich pliki modułów z usuwanych katalogów; razem najwyżej limit Operatora. */
function checkedTargets(targets: readonly Target[], limit: number): { checked: Target[]; unchecked: number } {
  const inner = targets.filter((target) => target.kind === "directory").flatMap((target) => innerModules(target.path));
  const all = [...targets, ...inner.filter((item) => !targets.some((target) => target.path === item.path))];
  return { checked: all.slice(0, limit), unchecked: Math.max(0, all.length - limit) };
}

/** Wyszukuje odwołania do usuwanych pozycji pozostające w plikach, które nie są usuwane; katalog jest sprawdzany razem z plikami modułów w jego wnętrzu. */
async function leftoverReferences(context: ToolContext, targets: readonly Target[], root: string, limit: number): Promise<LeftoverSummary> {
  const runner = contextRunner(context);
  const leftovers: Leftover[] = [];
  const { checked, unchecked } = checkedTargets(targets, limit);
  for (const target of checked) {
    if (context.signal.aborted) break;
    const kept = new Map<string, Reference>();
    let last: ReferenceReport | null = null;
    for (const lookup of lookups(target)) {
      const candidates = await candidateFiles(lookup.name, [root], runner);
      const request = { name: lookup.name, roots: [root], guard: context.guard };
      const report = findReferences(candidates === null ? request : { ...request, candidates });
      last = report;
      for (const reference of report.references) {
        if (targets.some((item) => contains(item.path, reference.path))) continue;
        if (lookup.strict ? importsTarget(reference, target) : pointsAtTarget(reference, target, lookup.name)) kept.set(reference.path + ":" + String(reference.line), reference);
      }
    }
    if (kept.size > 0 && last !== null) leftovers.push({ target: target.path, report: filtered(last, [...kept.values()], basename(target.path)) });
  }
  return { leftovers, unchecked };
}

/** Grupy alarmu: dla każdej usuwanej pozycji pliki, w których zostają odwołania; nazwą potwierdzenia jest ścieżka pliku względem korzenia. */
function referenceGroups(leftovers: readonly Leftover[], root: string, intended: readonly string[]): AlarmGroup[] {
  const groups: AlarmGroup[] = [];
  for (const leftover of leftovers) {
    const byFile = new Map<string, ImpactItem>();
    for (const reference of leftover.report.references) {
      const path = relative(root, reference.path) || reference.path;
      const item = byFile.get(path);
      if (item === undefined) byFile.set(path, { path, kind: "odwołanie w", line: reference.line, endLine: reference.line, effect: "reference", weight: 1 });
      else item.weight += 1;
    }
    const items = unconfirmedItems(leftover.target, [...byFile.values()], intended);
    if (items.length > 0) groups.push({ file: leftover.target, items });
  }
  return groups;
}

/** Zwięzły wykaz pozostawionych odwołań do wyniku i podglądu. */
function describeLeftovers(summary: LeftoverSummary, checked: boolean, perTarget: number): string[] {
  if (!checked) return ["Kontrola kompletności: wyłączona."];
  const lines = summary.leftovers.length === 0 ? ["Kontrola kompletności: brak pozostałych odwołań do usuwanych pozycji."] : summary.leftovers.map((leftover) => formatReferences(leftover.report, perTarget));
  if (summary.unchecked > 0) lines.push("Kontrola kompletności nie objęła " + String(summary.unchecked) + " pozycji (limit Operatora).");
  return lines;
}

export { leftoverReferences, referenceGroups, describeLeftovers, projectRoot, searchName };
export type { Leftover, LeftoverSummary };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
