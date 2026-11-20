// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/delete/targets (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wyznacza pozycje przeznaczone do usunięcia: rozwija wzorce nazw,
//   rozwiązuje ścieżki z zachowaniem dowiązań symbolicznych, sprawdza kontrolę dostępu oraz
//   przyczyny odmowy usunięcia, mierzy liczbę plików i bajtów, a także egzekwuje limity
//   ustalone przez Operatora. Odczytuje również te limity ze zmiennych środowiskowych.
// Zależności: moduły `node:fs` i `node:path`, klasa błędu oraz typ kontekstu z sektora rdzenia
//   narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { lstatSync, readdirSync, realpathSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, dirname, join, parse, resolve, sep } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";

/** Rodzaj pozycji do usunięcia: plik zwykły, katalog, dowiązanie symboliczne albo wpis innego rodzaju. */
type TargetKind = "file" | "directory" | "link" | "other";

/** Pozycja przeznaczona do usunięcia wraz z rozmiarem wyznaczonym w podglądzie. */
interface Target {
  path: string;
  kind: TargetKind;
  /** Liczba plików pozycji (katalog: wszystkie pliki w drzewie). */
  files: number;
  bytes: number;
}

/** Limity Operatora dla jednego planu usunięcia. */
interface DeleteLimits {
  maxEntries: number;
  maxBytes: number;
  /** Katalogi, w których usuwanie jest dozwolone; pusta lista oznacza brak ograniczenia. */
  roots: string[];
  references: boolean;
  referenceTargets: number;
}

interface SelectionOptions {
  recursive: boolean;
  skipMissing: boolean;
  limits: DeleteLimits;
}

/** Wynik wyznaczenia pozycji do usunięcia: zmierzone pozycje oraz wskazania ścieżek nieistniejących. */
interface Selection {
  targets: Target[];
  missing: string[];
}

const PREFIX = "DANACO_TOOLS_FILES_DELETE_";
const GLOB_CHARS = /[*?[\]{}]/;
const MAX_ENTRIES = 5000;
const MAX_BYTES = 1024 * 1024 * 1024;
const REFERENCE_TARGETS = 20;

/**
 * Odczytuje metadane wpisu bez podążania za dowiązaniem symbolicznym.
 *
 * @param path Ścieżka wpisu.
 * @returns Metadane wpisu albo wartość `null`, gdy wpis nie istnieje lub jest niedostępny.
 */
function entry(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

function positive(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return raw !== undefined && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

/** Odczytuje limity Operatora ze zmiennych `DANACO_TOOLS_FILES_DELETE_*`. */
function readLimits(context: ToolContext): DeleteLimits {
  const env = context.env;
  const roots = (env[PREFIX + "ROOTS"] ?? "").split(":").filter((item) => item !== "").map((item) => resolve(item));
  return {
    maxEntries: positive(env[PREFIX + "MAX_ENTRIES"], MAX_ENTRIES),
    maxBytes: positive(env[PREFIX + "MAX_BYTES"], MAX_BYTES),
    roots,
    references: !["0", "false", "off"].includes((env[PREFIX + "REFERENCES"] ?? "").toLowerCase()),
    referenceTargets: positive(env[PREFIX + "REFERENCE_TARGETS"], REFERENCE_TARGETS),
  };
}

/**
 * Rozstrzyga, czy jedna ścieżka jest równa drugiej albo leży w obrębie wskazanego katalogu nadrzędnego.
 *
 * @param parent Ścieżka katalogu nadrzędnego.
 * @param child Ścieżka sprawdzana.
 * @returns Prawda, gdy ścieżka sprawdzana jest równa katalogowi nadrzędnemu albo w nim zawarta.
 */
function contains(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** Rozwija wzorzec nazw do istniejących ścieżek; ścieżka bez znaków wzorca albo istniejąca dosłownie pozostaje bez zmian. */
function expandPattern(pattern: string, cwd: string): string[] {
  const absolute = resolve(cwd, pattern);
  if (entry(absolute) !== null || !GLOB_CHARS.test(pattern)) return [absolute];
  const segments = absolute.split(sep);
  const first = segments.findIndex((segment) => GLOB_CHARS.test(segment));
  const base = segments.slice(0, first).join(sep) || sep;
  if (entry(base) === null) return [];
  const glob = new Bun.Glob(segments.slice(first).join(sep));
  return [...glob.scanSync({ cwd: base, onlyFiles: false, dot: true, absolute: true, followSymlinks: false })].sort();
}

/** Ścieżka z rozwiązanym katalogiem nadrzędnym i zachowaną nazwą: dowiązanie jest usuwane jako dowiązanie, nie jako jego cel. */
function anchor(path: string): string {
  try {
    return join(realpathSync(dirname(path)), basename(path));
  } catch {
    return path;
  }
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isMountPoint(path: string): boolean {
  const own = entry(path);
  const parent = entry(dirname(path));
  return own !== null && parent !== null && own.isDirectory() && own.dev !== parent.dev;
}

/** Przyczyna odmowy usunięcia ścieżki albo `null`, gdy ścieżka może zostać usunięta. */
function refusal(path: string, context: ToolContext, limits: DeleteLimits): string | null {
  const home = context.env["HOME"];
  const session = realOrSelf(context.session.dir);
  if (path === parse(path).root) return "korzeń systemu plików";
  if (home !== undefined && home !== "" && contains(path, realOrSelf(home))) return "katalog domowy albo jego katalog nadrzędny";
  if (contains(path, realOrSelf(context.cwd))) return "katalog roboczy albo jego katalog nadrzędny";
  if (contains(path, session) || contains(session, path)) return "katalog sesji";
  if (basename(path) === ".git") return "dane repozytorium git";
  if (isMountPoint(path)) return "punkt montowania";
  if (limits.roots.length > 0 && !limits.roots.some((root) => contains(realOrSelf(root), path) && path !== realOrSelf(root))) return "ścieżka poza katalogami dozwolonymi przez Operatora";
  return null;
}

function kindOf(stat: Stats): TargetKind {
  if (stat.isSymbolicLink()) return "link";
  if (stat.isDirectory()) return "directory";
  return stat.isFile() ? "file" : "other";
}

/** Mierzy pozycję: liczba plików i bajtów w drzewie; ścieżka chroniona wewnątrz katalogu albo przekroczenie limitu przerywa podgląd. */
function measure(path: string, context: ToolContext, limits: DeleteLimits): Target {
  const stat = entry(path) as Stats;
  const target: Target = { path, kind: kindOf(stat), files: stat.isDirectory() ? 0 : 1, bytes: stat.isDirectory() ? 0 : stat.size };
  if (target.kind !== "directory") return target;
  const pending = [path];
  let protectedCount = 0;
  while (pending.length > 0) {
    const directory = pending.pop() as string;
    for (const name of readdirSync(directory)) {
      const child = join(directory, name);
      const childStat = entry(child);
      if (childStat === null) continue;
      if (context.guard.isProtected(child)) protectedCount += 1;
      if (childStat.isDirectory()) pending.push(child);
      else {
        target.files += 1;
        target.bytes += childStat.size;
      }
    }
    if (target.files > limits.maxEntries) throw new ToolError("too_large", "Katalog " + path + " zawiera ponad " + String(limits.maxEntries) + " plików.", "Usuń mniejsze części albo zwróć się do Operatora o zmianę limitu DANACO_TOOLS_FILES_DELETE_MAX_ENTRIES.");
  }
  if (protectedCount > 0) throw new ToolError("protected_path", "Katalog " + path + " zawiera ścieżki chronione (" + String(protectedCount) + "); usunięcie całego katalogu jest niedozwolone.", "Wskaż pozycje katalogu pojedynczo, z pominięciem chronionych.");
  return target;
}

function isEmptyDirectory(target: Target): boolean {
  return target.kind === "directory" && readdirSync(target.path).length === 0;
}

/** Usuwa powtórzenia i pozycje leżące wewnątrz innej wskazanej pozycji. */
function withoutNested(paths: readonly string[]): string[] {
  const sorted = [...new Set(paths)].sort((left, right) => left.length - right.length || left.localeCompare(right));
  const kept: string[] = [];
  for (const path of sorted) if (!kept.some((parent) => contains(parent, path))) kept.push(path);
  return kept.sort();
}

function resolveInputs(inputs: readonly string[], context: ToolContext, limits: DeleteLimits): { paths: string[]; missing: string[] } {
  const paths: string[] = [];
  const missing: string[] = [];
  for (const input of inputs) {
    const expanded = expandPattern(input, context.cwd).filter((path) => entry(path) !== null);
    if (expanded.length === 0) missing.push(input);
    for (const candidate of expanded) {
      const path = anchor(candidate);
      context.guard.check("delete", path, context.cwd);
      const reason = refusal(path, context, limits);
      if (reason !== null) throw new ToolError("refused_path", "Odmowa usunięcia " + path + ": " + reason + ".");
      paths.push(path);
    }
  }
  return { paths, missing };
}

/** Wyznacza pozycje do usunięcia: rozwija wzorce, sprawdza strażnicę i odmowy, mierzy rozmiar i pilnuje limitów Operatora. */
function selectTargets(inputs: readonly string[], context: ToolContext, options: SelectionOptions): Selection {
  const { paths, missing } = resolveInputs(inputs, context, options.limits);
  if (missing.length > 0 && !options.skipMissing) throw new ToolError("not_found", "Brak ścieżek: " + missing.join(", ") + ".", "Popraw ścieżki albo użyj on_missing=skip.");
  const targets = withoutNested(paths).map((path) => measure(path, context, options.limits));
  const full = targets.filter((target) => target.kind === "directory" && !isEmptyDirectory(target));
  if (full.length > 0 && !options.recursive) throw new ToolError("recursive_required", "Katalog niepusty wymaga recursive=true: " + full.map((target) => target.path + " (plików " + String(target.files) + ")").join(", ") + ".");
  const files = targets.reduce((sum, target) => sum + target.files, 0);
  const bytes = targets.reduce((sum, target) => sum + target.bytes, 0);
  if (files > options.limits.maxEntries) throw new ToolError("too_large", "Plan obejmuje " + String(files) + " plików, limit wynosi " + String(options.limits.maxEntries) + ".", "Podziel usunięcie na mniejsze części.");
  if (bytes > options.limits.maxBytes) throw new ToolError("too_large", "Plan obejmuje " + String(bytes) + " bajtów, limit wynosi " + String(options.limits.maxBytes) + ".", "Podziel usunięcie na mniejsze części.");
  return { targets, missing };
}

/** Rozmiar w zapisie zwięzłym (B, kB, MB, GB). */
function formatBytes(bytes: number): string {
  const units = ["B", "kB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return (unit === 0 ? String(value) : value.toFixed(1)) + " " + units[unit];
}

export { readLimits, selectTargets, anchor, contains, formatBytes, entry };
export type { Target, TargetKind, DeleteLimits, Selection };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
