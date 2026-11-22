// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: checks (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przeprowadza kontrole spójności katalogu narzędzi natywnych. Weryfikuje
//   obecność wymaganego nagłówka w plikach kodu pluginów, zgodność plików licencji i manifestów z
//   zestawem narzędzi oraz odnajduje narzędzia eksportowane przez pliki wejściowe programów, a także
//   zapisuje pliki licencji katalogów narzędzi.
// Zależności: moduły środowiska uruchomieniowego `node:fs` i `node:path`, typ definicji narzędzia z
//   modułu kontraktu oraz kontrola nazw z modułu nazewnictwa.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import type { ToolDefinition } from "./contract.ts";
import { checkNames } from "./naming.ts";

/** Wymagany nagłówek plików kodu pluginów w postaci wierszy; cały nagłówek składa stała `HEADER`. */
const HEADER_LINES: readonly string[] = ["// (c) 2026 Danaco Official. All rights reserved.", "// Danaco Code", "// Version: 1.1.0"];
/** Wymagany nagłówek plików kodu pluginów jako pojedynczy napis zakończony znakiem nowego wiersza. */
const HEADER = HEADER_LINES.join("\n") + "\n";

/** Rozszerzenia plików kodu, w których nagłówek jest poprawnym komentarzem. */
const CODE_EXTENSIONS: readonly string[] = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

/** Rozszerzenia kodu, w których nagłówek `//` nie jest komentarzem; takich plików `native/` nie zawiera. */
const UNSUPPORTED_EXTENSIONS: readonly string[] = [".py", ".sh", ".bash", ".zsh", ".ps1", ".rb", ".pl", ".lua", ".go", ".rs"];

const SKIPPED_DIRECTORIES: readonly string[] = ["node_modules", "coverage", ".git"];
/** Nazwa eksportu pliku wejściowego programu zawierającego tablicę definicji narzędzi. */
const TOOLS_EXPORT = "tools";
const LICENSE_FILE = "LICENSE";
const MANIFEST_FILE = "PROGRAM.md";
/** Początek pierwszego wiersza pliku licencji katalogu narzędzi, po którym następują nazwy objętych narzędzi. */
const LICENSE_HEADING = "Narzędzia objęte tym plikiem licencji: ";

/** Odnalezione narzędzie wraz z jego programem i katalogiem definicji. */
interface LocatedTool {
  program: string;
  directory: string;
  tool: ToolDefinition;
}

/** Wynik odnajdywania narzędzi: lista odnalezionych narzędzi oraz wykryte problemy. */
interface Discovery {
  located: LocatedTool[];
  problems: string[];
}

function walk(root: string, visit: (path: string, isDirectory: boolean) => void): void {
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.isSymbolicLink() || SKIPPED_DIRECTORIES.includes(entry.name)) continue;
    const path = join(root, entry.name);
    visit(path, entry.isDirectory());
    if (entry.isDirectory()) walk(path, visit);
  }
}

function isCodeFile(path: string, text: string): boolean {
  const name = basename(path);
  return CODE_EXTENSIONS.includes(extname(name)) || /^tsconfig.*\.json$/.test(name) || text.startsWith("#!");
}

/** Naruszenie nagłówka jednego pliku albo `null`; wiersz interpretera może poprzedzać nagłówek. */
function headerProblem(path: string, text: string): string | null {
  if (UNSUPPORTED_EXTENSIONS.includes(extname(path))) return path + ": plik kodu w języku bez komentarza // nie może nosić wymaganego nagłówka";
  if (!isCodeFile(path, text)) return null;
  const body = text.startsWith("#!") ? text.slice(text.indexOf("\n") + 1) : text;
  return body.startsWith(HEADER) ? null : path + ": plik nie zaczyna się wymaganym nagłówkiem";
}

/** Naruszenia nagłówków wszystkich plików kodu pod `root`. */
function checkHeaders(root: string): string[] {
  const problems: string[] = [];
  walk(root, (path, isDirectory) => {
    if (isDirectory) return;
    const interesting = CODE_EXTENSIONS.includes(extname(path)) || UNSUPPORTED_EXTENSIONS.includes(extname(path)) || extname(path) === "" || basename(path).startsWith("tsconfig");
    if (!interesting) return;
    const problem = headerProblem(relative(root, path), readFileSync(path, "utf8"));
    if (problem !== null) problems.push(problem);
  });
  return problems;
}

/** Treść pliku LICENSE katalogu narzędzi: wiersz z nazwami narzędzi i treść licencji głównej. */
function licenseText(base: string, tools: readonly string[]): string {
  return LICENSE_HEADING + [...tools].sort().join(", ") + "\n" + base;
}

function listedTools(license: string): string[] {
  const first = license.split("\n", 1)[0] ?? "";
  if (!first.startsWith(LICENSE_HEADING)) return [];
  return first
    .slice(LICENSE_HEADING.length)
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function directoryLicenseProblems(root: string, directory: string, names: string[], base: string): string[] {
  const shown = relative(root, directory) || ".";
  const licensePath = join(directory, LICENSE_FILE);
  const manifestPath = join(directory, MANIFEST_FILE);
  const problems: string[] = [];
  if (!existsSync(licensePath)) problems.push(shown + ": brak pliku LICENSE dla narzędzi " + names.join(", "));
  else {
    const license = readFileSync(licensePath, "utf8");
    const listed = listedTools(license);
    for (const name of names) if (!listed.includes(name)) problems.push(shown + "/LICENSE: pierwszy wiersz nie wymienia narzędzia " + name);
    const body = license.slice(license.indexOf("\n") + 1).replace(/^\n/, "");
    if (body !== base) problems.push(shown + "/LICENSE: treść po pierwszym wierszu różni się od LICENSE katalogu głównego");
  }
  if (!existsSync(manifestPath)) return [...problems, shown + ": brak manifestu PROGRAM.md"];
  const manifest = readFileSync(manifestPath, "utf8");
  for (const name of names) if (!manifest.includes("`" + name + "`")) problems.push(shown + "/PROGRAM.md: brak narzędzia " + name);
  if (!manifest.includes(LICENSE_FILE)) problems.push(shown + "/PROGRAM.md: brak wskazania pliku licencji");
  return problems;
}

function groupByDirectory(located: readonly LocatedTool[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const item of located) groups.set(item.directory, [...(groups.get(item.directory) ?? []), item.tool.name]);
  return groups;
}

/** Naruszenia licencji: każde narzędzie ma LICENSE i PROGRAM.md w katalogu swojej definicji. */
function checkLicenses(root: string, located: readonly LocatedTool[]): string[] {
  const basePath = join(root, LICENSE_FILE);
  if (!existsSync(basePath)) return ["LICENSE: brak pliku licencji katalogu głównego"];
  const base = readFileSync(basePath, "utf8");
  return [...groupByDirectory(located).entries()].flatMap(([directory, names]) => directoryLicenseProblems(root, directory, names, base));
}

/** Zapisuje pliki LICENSE katalogów narzędzi; zwraca zapisane ścieżki. */
function writeLicenses(root: string, located: readonly LocatedTool[]): string[] {
  const base = readFileSync(join(root, LICENSE_FILE), "utf8");
  return [...groupByDirectory(located).entries()].map(([directory, names]) => {
    const path = join(directory, LICENSE_FILE);
    writeFileSync(path, licenseText(base, names));
    return path;
  });
}

/** Czy wartość eksportu jest definicją narzędzia; rozpoznaje narzędzie wyeksportowane poza tablicą `tools`. */
function isToolDefinition(value: unknown): value is ToolDefinition {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row["name"] === "string" && typeof row["description"] === "string" && typeof row["inputSchema"] === "object" && typeof row["run"] === "function";
}

async function exportedTools(indexPath: string): Promise<ToolDefinition[] | string | null> {
  try {
    const module = (await import(indexPath)) as Record<string, unknown>;
    const exported = module[TOOLS_EXPORT];
    const single = Object.values(module).filter(isToolDefinition);
    if (exported === undefined) return single.length === 0 ? null : single;
    if (!Array.isArray(exported)) return "eksport tools nie jest tablicą definicji";
    return [...new Set([...(exported as ToolDefinition[]), ...single])];
  } catch (failure) {
    return "nie udało się wczytać: " + (failure instanceof Error ? failure.message : String(failure));
  }
}

/**
 * Odnajduje narzędzia: każdy katalog pod `root` (poza `core`), którego `index.ts` eksportuje
 * tablicę `tools` albo pojedynczą definicję narzędzia. Narzędzie wyeksportowane ponownie przez
 * katalog nadrzędny należy do katalogu najgłębszego.
 */
async function discoverTools(root: string): Promise<Discovery> {
  const indexes: string[] = [];
  walk(root, (path, isDirectory) => {
    const inner = relative(root, path).split(sep);
    if (!isDirectory && basename(path) === "index.ts" && inner.length > 1 && inner[0] !== "core" && !inner.includes("tests")) indexes.push(path);
  });
  const problems: string[] = [];
  const placed = new Map<ToolDefinition, LocatedTool>();
  for (const indexPath of indexes.sort((left, right) => left.split(sep).length - right.split(sep).length)) {
    const directory = join(indexPath, "..");
    const tools = await exportedTools(indexPath);
    if (typeof tools === "string") problems.push(relative(root, indexPath) + ": " + tools);
    if (tools === null || typeof tools === "string") continue;
    for (const tool of tools) placed.set(tool, { program: relative(root, directory).split(sep)[0] ?? "", directory, tool });
  }
  return { located: [...placed.values()], problems };
}

/** Grupuje odnalezione narzędzia według programu, do którego należą. */
function namesByProgram(located: readonly LocatedTool[]): Record<string, ToolDefinition[]> {
  const groups: Record<string, ToolDefinition[]> = {};
  for (const item of located) (groups[item.program] ??= []).push(item.tool);
  return groups;
}

/** Komplet kontroli katalogu `native/`: nazwy, nagłówki i licencje. */
async function checkAll(root: string): Promise<{ names: string[]; headers: string[]; licenses: string[]; discovery: Discovery }> {
  const discovery = await discoverTools(root);
  return {
    names: [...discovery.problems, ...checkNames(namesByProgram(discovery.located))],
    headers: checkHeaders(root),
    licenses: checkLicenses(root, discovery.located),
    discovery,
  };
}

export { HEADER, HEADER_LINES, LICENSE_HEADING, TOOLS_EXPORT, headerProblem, checkHeaders, licenseText, checkLicenses, writeLicenses, discoverTools, namesByProgram, checkAll };
export type { LocatedTool, Discovery };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
