// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/code/profile-manifests (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł odczytuje manifesty projektu i wyprowadza z nich polecenia budowania, testów,
//   kontroli i uruchomienia oraz punkty wejścia, zachowując pochodzenie każdej pozycji. Moduł obsługuje
//   manifesty menedżerów pakietów i języków, pliki celów, pliki konfiguracji integracji ciągłej oraz
//   konwencje nazw plików, a następnie scala wyniki, usuwa powtórzenia i porządkuje je według rodzaju.
// Zależności: funkcje ścieżek środowiska wykonawczego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { basename, dirname, posix } from "node:path";

/** Typ dotyczy: rodzaj polecenia projektu: budowanie, test, kontrola stylu, kontrola typów, kontrola zbiorcza, formatowanie albo uruchomienie. */
type CommandKind = "build" | "test" | "lint" | "typecheck" | "check" | "format" | "run";

/** Polecenie projektu z pochodzeniem: plik i klucz albo wiersz, z którego je odczytano. */
interface ProfileCommand {
  kind: CommandKind;
  command: string;
  /** Katalog uruchomienia względem korzenia projektu (`.` oznacza korzeń). */
  cwd: string;
  source: string;
}

/** Punkt wejścia projektu: ścieżka albo opis punktu oraz pochodzenie, z którego go odczytano. */
interface ProfileEntry {
  path: string;
  source: string;
}

/** Typ dotyczy: zbiór informacji wyprowadzonych z manifestu: polecenia projektu oraz punkty wejścia. */
interface ManifestFacts {
  commands: ProfileCommand[];
  entryPoints: ProfileEntry[];
}

/** Dostęp do plików projektu przez ścieżki względne; `read` zwraca `null` dla pliku niedostępnego. */
interface ProjectReader {
  has(relative: string): boolean;
  read(relative: string): string | null;
}

type Dictionary = Record<string, unknown>;

/** Stała dotyczy: kolejność prezentacji rodzajów poleceń projektu w profilu. */
const KIND_ORDER: readonly CommandKind[] = ["build", "test", "typecheck", "lint", "check", "format", "run"];
const KIND_PATTERNS: readonly (readonly [CommandKind, RegExp])[] = [
  ["test", /^(?:test|tests|unit|e2e|spec|coverage)(?:[:_.-]|$)/],
  ["build", /^(?:build|compile|bundle|dist|package)(?:[:_.-]|$)/],
  ["typecheck", /^(?:typecheck|type-check|tsc|types|mypy|pyright)(?:[:_.-]|$)/],
  ["lint", /^(?:lint|eslint|ruff|clippy|vet)(?:[:_.-]|$)/],
  ["check", /^(?:check|verify|ci|all)(?:[:_.-]|$)/],
  ["format", /^(?:fmt|format|prettier)(?:[:_.-]|$)/],
  ["run", /^(?:dev|start|serve|run)(?:[:_.-]|$)/],
];
const LOCKFILES: readonly (readonly [string, string])[] = [["bun.lock", "bun"], ["bun.lockb", "bun"], ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["package-lock.json", "npm"]];
const CI_KEYWORDS: readonly (readonly [CommandKind, RegExp])[] = [
  ["test", /\b(?:test|pytest|vitest|jest)\b/],
  ["build", /\bbuild\b/],
  ["lint", /\b(?:lint|ruff|eslint|clippy)\b/],
  ["typecheck", /\b(?:tsc|typecheck|mypy|pyright)\b/],
];
const CONVENTION_ENTRIES = new Set(["__main__.py", "main.py", "manage.py", "main.go", "main.rs", "main.ts", "main.js", "cli.ts", "cli.js", "cli.py", "server.ts", "server.js", "app.py", "index.ts", "index.js", "Program.cs", "Main.java"]);
const CONVENTION_DEPTH_MAX = 3;
const COMMAND_TEXT_MAX = 120;

function kindOfName(name: string): CommandKind | null {
  return KIND_PATTERNS.find(([, pattern]) => pattern.test(name.toLowerCase()))?.[0] ?? null;
}

function isDictionary(value: unknown): value is Dictionary {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dictionaryAt(value: unknown, ...keys: string[]): Dictionary | null {
  let current: unknown = value;
  for (const key of keys) {
    if (!isDictionary(current)) return null;
    current = current[key];
  }
  return isDictionary(current) ? current : null;
}

function parsed(text: string | null, parse: (text: string) => unknown): Dictionary | null {
  if (text === null) return null;
  try {
    const value = parse(text);
    return isDictionary(value) ? value : null;
  } catch {
    return null;
  }
}

function inDirectory(directory: string, name: string): string {
  return directory === "." ? name : posix.join(directory, name);
}

/** Funkcja dotyczy: menedżer pakietów wyznaczony z pliku blokady w katalogu manifestu albo w katalogach nadrzędnych. */
function packageManager(reader: ProjectReader, directory: string): string {
  let current = directory;
  for (;;) {
    const found = LOCKFILES.find(([lockfile]) => reader.has(inDirectory(current, lockfile)));
    if (found !== undefined) return found[1];
    if (current === ".") return "npm";
    current = dirname(current);
  }
}

function packageEntries(manifest: Dictionary, path: string, directory: string): ProfileEntry[] {
  const entries: ProfileEntry[] = [];
  const add = (value: unknown, key: string): void => {
    if (typeof value === "string" && value !== "") entries.push({ path: posix.normalize(inDirectory(directory, value)), source: path + ":" + key });
  };
  add(manifest["main"], "main");
  add(manifest["module"], "module");
  add(manifest["bin"], "bin");
  for (const [name, value] of Object.entries(dictionaryAt(manifest, "bin") ?? {})) add(value, "bin." + name);
  add(manifest["exports"], "exports");
  add(dictionaryAt(manifest, "exports")?.["."], "exports");
  return entries;
}

function packageFacts(reader: ProjectReader, path: string): ManifestFacts {
  const manifest = parsed(reader.read(path), JSON.parse);
  if (manifest === null) return { commands: [], entryPoints: [] };
  const directory = dirname(path);
  const manager = packageManager(reader, directory);
  const commands: ProfileCommand[] = [];
  for (const name of Object.keys(dictionaryAt(manifest, "scripts") ?? {})) {
    const kind = kindOfName(name);
    if (kind !== null) commands.push({ kind, command: manager + " run " + name, cwd: directory, source: path + ":scripts." + name });
  }
  return { commands, entryPoints: packageEntries(manifest, path, directory) };
}

function pyprojectFacts(reader: ProjectReader, path: string): ManifestFacts {
  const manifest = parsed(reader.read(path), (text) => Bun.TOML.parse(text));
  if (manifest === null) return { commands: [], entryPoints: [] };
  const cwd = dirname(path);
  const commands: ProfileCommand[] = [];
  const tool = (key: string, kind: CommandKind, command: string): void => {
    if (dictionaryAt(manifest, "tool", key) !== null) commands.push({ kind, command, cwd, source: path + ":tool." + key });
  };
  tool("pytest", "test", "pytest");
  tool("ruff", "lint", "ruff check .");
  tool("mypy", "typecheck", "mypy .");
  tool("pyright", "typecheck", "pyright");
  if (dictionaryAt(manifest, "build-system") !== null) commands.push({ kind: "build", command: "python -m build", cwd, source: path + ":build-system" });
  const scripts = dictionaryAt(manifest, "project", "scripts") ?? {};
  const entryPoints = Object.entries(scripts).filter(([, value]) => typeof value === "string").map(([name, value]) => ({ path: name + " → " + String(value), source: path + ":project.scripts." + name }));
  return { commands, entryPoints };
}

function cargoFacts(reader: ProjectReader, path: string): ManifestFacts {
  const manifest = parsed(reader.read(path), (text) => Bun.TOML.parse(text));
  const cwd = dirname(path);
  const commands: ProfileCommand[] = [{ kind: "build", command: "cargo build", cwd, source: path }, { kind: "test", command: "cargo test", cwd, source: path }];
  const bins = manifest !== null && Array.isArray(manifest["bin"]) ? manifest["bin"] : [];
  const entryPoints = bins.filter(isDictionary).filter((bin) => typeof bin["path"] === "string").map((bin) => ({ path: inDirectory(cwd, String(bin["path"])), source: path + ":bin" }));
  return { commands, entryPoints };
}

function fixedFacts(path: string, commands: readonly (readonly [CommandKind, string])[]): ManifestFacts {
  return { commands: commands.map(([kind, command]) => ({ kind, command, cwd: dirname(path), source: path })), entryPoints: [] };
}

/** Funkcja dotyczy: cele plików `Makefile` i `justfile` o nazwach odpowiadających budowaniu, testom i kontroli. */
function targetFacts(reader: ProjectReader, path: string, program: string): ManifestFacts {
  const commands: ProfileCommand[] = [];
  const lines = (reader.read(path) ?? "").split("\n");
  lines.forEach((line, index) => {
    const name = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*(?:[A-Za-z0-9_ ]*)?:(?!=)/.exec(line)?.[1];
    const kind = name === undefined ? null : kindOfName(name);
    if (kind !== null) commands.push({ kind, command: program + " " + String(name), cwd: dirname(path), source: path + ":" + String(index + 1) });
  });
  return { commands, entryPoints: [] };
}

/** Funkcja dotyczy: polecenia z kroków `run:` i wpisów skryptów plików CI; najwyżej jedno polecenie każdego rodzaju na plik. */
function ciFacts(reader: ProjectReader, path: string): ManifestFacts {
  const commands: ProfileCommand[] = [];
  const lines = (reader.read(path) ?? "").split("\n");
  lines.forEach((line, index) => {
    const command = /^\s*(?:-\s+)?(?:run:\s*|-\s+)([^|>#\s].*)$/.exec(line)?.[1]?.trim().replace(/^["']|["']$/g, "");
    if (command === undefined || command.length > COMMAND_TEXT_MAX || /^(?:name|uses|with|if|env)\s*:/.test(command)) return;
    const kind = CI_KEYWORDS.find(([, pattern]) => pattern.test(command))?.[0];
    if (kind !== undefined && !commands.some((item) => item.kind === kind)) commands.push({ kind, command, cwd: ".", source: path + ":" + String(index + 1) });
  });
  return { commands, entryPoints: [] };
}

function isCiFile(path: string): boolean {
  return /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) || path === ".gitlab-ci.yml";
}

function factsOf(reader: ProjectReader, path: string): ManifestFacts | null {
  const name = basename(path);
  if (name === "package.json") return packageFacts(reader, path);
  if (name === "pyproject.toml") return pyprojectFacts(reader, path);
  if (name === "Cargo.toml") return cargoFacts(reader, path);
  if (name === "go.mod") return fixedFacts(path, [["build", "go build ./..."], ["test", "go test ./..."], ["lint", "go vet ./..."]]);
  if (name === "tsconfig.json") return fixedFacts(path, [["typecheck", "tsc --noEmit -p tsconfig.json"]]);
  if (name === "pytest.ini" || name === "tox.ini") return fixedFacts(path, [["test", name === "tox.ini" ? "tox" : "pytest"]]);
  if (name === "Makefile" || name === "makefile" || name === "GNUmakefile") return targetFacts(reader, path, "make");
  if (name === "justfile" || name === "Justfile") return targetFacts(reader, path, "just");
  return isCiFile(path) ? ciFacts(reader, path) : null;
}

function conventionEntries(files: readonly string[]): ProfileEntry[] {
  return files.filter((path) => CONVENTION_ENTRIES.has(basename(path)) && path.split("/").length <= CONVENTION_DEPTH_MAX).map((path) => ({ path, source: "konwencja nazwy" }));
}

/** Zbiera polecenia i punkty wejścia z manifestów projektu; każda pozycja niesie pochodzenie. */
function collectManifestFacts(reader: ProjectReader, files: readonly string[], depthMax: number): ManifestFacts & { manifests: string[] } {
  const commands: ProfileCommand[] = [];
  const entryPoints: ProfileEntry[] = [];
  const manifests: string[] = [];
  for (const path of files) {
    if (path.split("/").length > depthMax && !isCiFile(path)) continue;
    const facts = factsOf(reader, path);
    if (facts === null) continue;
    manifests.push(path);
    commands.push(...facts.commands);
    entryPoints.push(...facts.entryPoints);
  }
  const declared = new Set(entryPoints.map((entry) => entry.path));
  entryPoints.push(...conventionEntries(files).filter((entry) => !declared.has(entry.path)));
  const seen = new Set<string>();
  const unique = commands.filter((command) => {
    const key = command.kind + "\n" + command.command + "\n" + command.cwd;
    return seen.has(key) ? false : (seen.add(key), true);
  });
  unique.sort((left, right) => KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind) || left.cwd.split("/").length - right.cwd.split("/").length || left.source.localeCompare(right.source));
  entryPoints.sort((left, right) => Number(left.source === "konwencja nazwy") - Number(right.source === "konwencja nazwy") || left.path.split("/").length - right.path.split("/").length || left.path.localeCompare(right.path));
  return { commands: unique, entryPoints, manifests };
}

export { collectManifestFacts, KIND_ORDER };
export type { CommandKind, ProfileCommand, ProfileEntry, ProjectReader, ManifestFacts };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
