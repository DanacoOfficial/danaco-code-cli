// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: directory-scope (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł utrzymuje zbiór katalogów roboczych sesji z oznaczeniem źródła oraz
//   rozstrzyga zakres ścieżki osobno dla odczytu i zapisu, z blokadami poza katalogami roboczymi oraz
//   wyjątkami odczytu.
// Zależności: moduł korzysta z funkcji err i ok oraz z typu Result sektora współdzielonego, z funkcji
//   isWithin modułu path-resolve oraz z typów katalogów, zakresu i systemu plików modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { isWithin } from "./path-resolve.ts";
import type {
  DirectoryError,
  DirectoryErrorCode,
  DirectoryScope,
  DirectorySet,
  DirectorySource,
  FileSystemPort,
  PathAccess,
  PathResolver,
  PathScopeCheck,
  ScopeOrigin,
  ScopePolicy,
  ScopeVerdict,
  WorkingDirectory,
} from "./types.ts";

/**
 * Dane wejściowe budowy zbioru katalogów roboczych. Pole `cwd` zawiera katalog roboczy, pole
 * `resolver` funkcję rozwiązywania ścieżek, pole `fs` port systemu plików, a pole `asGiven` listę
 * katalogów zachowywanych w zapisie bez rozwiązywania dowiązań.
 */
interface DirectorySetInput {
  cwd: string;
  resolver: PathResolver;
  fs: FileSystemPort;
  asGiven: readonly string[];
}

/**
 * Dane wejściowe budowy rozstrzygania zakresu ścieżki. Pole `directories` zawiera zbiór katalogów
 * roboczych, pole `policy` politykę blokad i wyjątków, a pole `resolver` funkcję rozwiązywania
 * ścieżek.
 */
interface DirectoryScopeInput {
  directories: DirectorySet;
  policy: ScopePolicy;
  resolver: PathResolver;
}

interface PlacedDirectory {
  path: string;
  asGiven: boolean;
}

interface ScopeQuery {
  path: string;
  access: PathAccess;
  origin: ScopeOrigin;
}

/** Źródła, których wpisów nie usuwa się w trakcie sesji. */
const FIXED_SOURCES: ReadonlySet<DirectorySource> = new Set<DirectorySource>(["cwd", "managed"]);

/** Znaki, które powłoka rozwija przed otwarciem ścieżki: zmienne, podstawienia, wzorce i nawiasy klamrowe. */
const SHELL_EXPANSION = /^=|[$`*?[{]/;

const ROOT = "/";
const NULL_BYTE = "\0";

const OUTSIDE = "path is outside the working directories";
const EXEMPT = "path is outside the working directories and listed in permissions.blockReadsExemptPaths";
const READS_BLOCKED = "reads outside the working directories are blocked (permissions.blockReadsOutsideWorkingDirectories)";
const WRITES_BLOCKED = "writes outside the working directories are blocked (permissions.blockWritesOutsideWorkingDirectories)";
const EXPANSION = "shell expansion syntax hides the target";

function directoryError(code: DirectoryErrorCode, path: string, message: string): Result<never, DirectoryError> {
  return err({ code, path, message });
}

/** Katalog z listy asGiven zachowuje zapis bez rozwiązywania dowiązań; pozostałe dostają postać kanoniczną. */
function placeDirectory(path: string, input: DirectorySetInput): Result<PlacedDirectory, DirectoryError> {
  if (path.length === 0 || path.includes(NULL_BYTE)) return directoryError("invalid", path, "directory path is empty or contains a NUL byte");
  const written = input.resolver.normalize(path);
  if (input.asGiven.includes(written) || input.asGiven.includes(path)) return ok({ path: written, asGiven: true });
  const canonical = input.resolver.canonicalize(path);
  return canonical.ok ? ok({ path: canonical.value, asGiven: false }) : directoryError("invalid", path, canonical.error.message);
}

function requireDirectory(path: string, fs: FileSystemPort): Result<void, DirectoryError> {
  const kind = fs.entryKind(path);
  if (kind.ok) return kind.value === "directory" ? ok(undefined) : directoryError("not-directory", path, "path is not a directory");
  if (kind.error.code === "not-found") return directoryError("not-found", path, "directory does not exist");
  return directoryError("invalid", path, `directory cannot be inspected: ${kind.error.message}`);
}

function matchesEntry(entry: WorkingDirectory, path: string, resolver: PathResolver): boolean {
  if (entry.given === path || entry.path === resolver.normalize(path)) return true;
  const canonical = resolver.canonicalize(path);
  return canonical.ok && canonical.value === entry.path;
}

/**
 * Tworzy zbiór katalogów roboczych sesji. Katalog trafia do zbioru tylko wtedy, gdy istnieje i daje
 * się ustalić; w przeciwnym razie odpowiednia operacja zwraca błąd. Katalog roboczy jest dodawany od
 * razu, a katalogi źródeł stałych nie podlegają usunięciu.
 *
 * @param input Dane wejściowe obejmujące katalog roboczy, funkcję rozwiązywania ścieżek, port systemu
 *   plików oraz listę katalogów zachowywanych w zapisie.
 * @returns Zbiór katalogów roboczych udostępniający odczyt listy, dodawanie i usuwanie wpisów.
 */
function createDirectorySet(input: DirectorySetInput): DirectorySet {
  const entries: WorkingDirectory[] = [];
  const add = (path: string, source: DirectorySource): Result<WorkingDirectory, DirectoryError> => {
    const placed = placeDirectory(path, input);
    if (!placed.ok) return placed;
    const existing = entries.find((entry) => entry.path === placed.value.path);
    if (existing !== undefined) return ok(existing);
    const checked = requireDirectory(placed.value.path, input.fs);
    if (!checked.ok) return checked;
    const entry = Object.freeze({ path: placed.value.path, given: path, source, asGiven: placed.value.asGiven });
    entries.push(entry);
    return ok(entry);
  };
  const remove = (path: string, source: DirectorySource): Result<boolean, DirectoryError> => {
    if (FIXED_SOURCES.has(source)) return directoryError("read-only", path, `directories of source ${source} cannot be removed`);
    if (path.length === 0) return directoryError("invalid", path, "directory path is empty");
    const index = entries.findIndex((entry) => entry.source === source && matchesEntry(entry, path, input.resolver));
    if (index < 0) return ok(false);
    entries.splice(index, 1);
    return ok(true);
  };
  add(input.cwd, "cwd");
  return { list: () => [...entries], add, remove };
}

function isBlocked(policy: ScopePolicy, access: PathAccess): boolean {
  return access === "read" ? policy.blockReads : policy.blockWrites;
}

/** Wynik twardy dla celu, którego nie da się ustalić: odmowa narzędziu przy blokadzie, inaczej pytanie. */
function undetermined(query: ScopeQuery, policy: ScopePolicy, why: string): ScopeVerdict {
  const outcome = query.origin === "tool" && isBlocked(policy, query.access) ? "deny" : "ask";
  return { outcome, firm: true, path: query.path, access: query.access, reason: `path cannot be resolved: ${why}` };
}

/** Wpis wyjątku działa tylko jako znormalizowana ścieżka bezwzględna inna niż korzeń. */
function usableExemptPaths(entries: readonly string[]): string[] {
  return entries.filter((entry) => entry === entry.trim() && isWithin(entry, ROOT) && !isWithin(ROOT, entry));
}

/** Wyjątek obejmuje ścieżkę, gdy mieści się w nim zarówno jej zapis, jak i postać kanoniczna; wpis nie jest rozwiązywany. */
function isExempt(query: ScopeQuery, canonical: string, input: DirectoryScopeInput): boolean {
  const exempt = usableExemptPaths(input.policy.exemptReadPaths);
  const directories = input.directories.list();
  const covered = (spelling: string): boolean =>
    exempt.some((entry) => isWithin(spelling, entry)) ||
    directories.some((entry) => isWithin(spelling, entry.path) || isWithin(spelling, input.resolver.normalize(entry.given)));
  return covered(canonical) && covered(input.resolver.normalize(query.path));
}

function outsideVerdict(query: ScopeQuery, canonical: string, input: DirectoryScopeInput): ScopeVerdict {
  const base = { path: canonical, access: query.access };
  const soft: ScopeVerdict = { ...base, outcome: "ask", firm: false, reason: OUTSIDE };
  if (!isBlocked(input.policy, query.access)) return soft;
  if (query.access === "write") {
    return query.origin === "tool" ? { ...base, outcome: "deny", firm: true, reason: WRITES_BLOCKED } : soft;
  }
  if (isExempt(query, canonical, input)) return { ...soft, reason: EXEMPT };
  return { ...base, outcome: query.origin === "tool" ? "deny" : "ask", firm: true, reason: READS_BLOCKED };
}

function checkPath(query: ScopeQuery, input: DirectoryScopeInput): ScopeVerdict {
  if (query.origin === "shell" && SHELL_EXPANSION.test(query.path)) return undetermined(query, input.policy, EXPANSION);
  const canonical = input.resolver.canonicalize(query.path);
  if (!canonical.ok) return undetermined(query, input.policy, canonical.error.message);
  const inside = input.directories.list().some((entry) => isWithin(canonical.value, entry.path));
  if (inside) return { outcome: "inside", firm: false, path: canonical.value, access: query.access };
  return outsideVerdict(query, canonical.value, input);
}

/**
 * Tworzy funkcję rozstrzygania zakresu ścieżki. O wyniku „inside” decyduje wyłącznie postać
 * kanoniczna ścieżki, dlatego dowiązanie ani człon „..” go nie powodują.
 *
 * @param input Dane wejściowe obejmujące zbiór katalogów, politykę oraz funkcję rozwiązywania ścieżek.
 * @returns Funkcja rozstrzygania zakresu ścieżki.
 */
function createDirectoryScope(input: DirectoryScopeInput): DirectoryScope {
  return { check: (path, access, origin = "tool") => checkPath({ path, access, origin }, input) };
}

/**
 * Tworzy funkcję kontroli zakresu ścieżki wiążącą rozstrzyganie zakresu ze stałym pochodzeniem
 * żądania i zwracającą samo rozstrzygnięcie zakresu.
 *
 * @param scope Funkcja rozstrzygania zakresu ścieżki.
 * @param origin Pochodzenie żądania stosowane przy rozstrzyganiu.
 * @returns Funkcja kontroli zakresu ścieżki.
 */
function toPathScopeCheck(scope: DirectoryScope, origin: ScopeOrigin): PathScopeCheck {
  return (path, access) => scope.check(path, access, origin).outcome;
}

export { createDirectorySet, createDirectoryScope, toPathScopeCheck };
export type { DirectorySetInput, DirectoryScopeInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
