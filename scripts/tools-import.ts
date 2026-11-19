// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Przenosi narzędzia natywne ze źródła `native/` do wpiętej kopii w katalogu narzędzi Code CLI bez zmiany treści
// plików: kopiuje kod, pluginy i licencje, usuwa pliki nieobecne w źródle, generuje manifesty pluginów
// w formacie Code CLI, uzgadnia zależności wykonawcze i zapisuje wykaz `IMPORT.json`. Tryb `--check`
// wykrywa ręczną zmianę kopii oraz rozjazd kopii ze źródłem.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const DEFAULT_SOURCE = "/danaco-nexus/danaco-projects/danaco-code-mcp-worktrees/integration/native";
const SOURCE_VARIABLE = "DANACO_TOOLS_IMPORT_SOURCE";
const REPOSITORY = resolve(import.meta.dir, "..");
const IMPORT_FILE = "IMPORT.json";
const MANIFEST_DIRECTORY = ".danaco-plugin";
const MANIFEST_FILE = "plugin.json";
const SKILLS_DIRECTORY = "tools";

/** Katalogi pomijane na każdej głębokości: testy źródła, dokumenty robocze, pomiar, zależności. */
const SKIPPED_DIRECTORIES: readonly string[] = ["node_modules", "tests", "bench", "docs", "coverage", ".git", MANIFEST_DIRECTORY];
/** Ścieżki pomijane względem katalogu źródła: skrypty budowy źródła i pobrane zasoby modeli. */
const SKIPPED_PATHS: readonly string[] = ["core/scripts", "media/assets/store"];
/** Pliki konfiguracji pakietu źródła; kopia korzysta z konfiguracji Code CLI. */
const SKIPPED_ROOT_FILES: readonly string[] = ["package.json", "bun.lock", "bunfig.toml", "tsconfig.json", IMPORT_FILE];
const SKIPPED_NAMES: readonly string[] = ["README.md", "plugin.source.json", ".gitignore"];

const EXIT_OK = 0;
const EXIT_CHANGED = 1;
const EXIT_DRIFT = 2;
const EXIT_USAGE = 64;

interface Options {
  source: string;
  target: string;
  packageFile: string;
  check: boolean;
  checkSource: boolean;
}

interface FileEntry {
  path: string;
  sha256: string;
  bytes: number;
}

interface ToolEntry {
  name: string;
  plugin: string;
  program: string;
  operator: boolean;
}

interface PluginEntry {
  name: string;
  title: string;
  tools: string[];
}

interface SourceState {
  path: string;
  revision: string | null;
  branch: string | null;
  uncommitted: number | null;
}

interface ImportRecord {
  source: SourceState;
  importedAt: string;
  counts: { files: number; generated: number; plugins: number; programs: number; tools: number };
  dependencies: Record<string, string>;
  plugins: PluginEntry[];
  tools: ToolEntry[];
  files: FileEntry[];
  generated: FileEntry[];
}

interface Planned {
  files: Map<string, Buffer>;
  generated: Map<string, Buffer>;
  plugins: PluginEntry[];
  tools: ToolEntry[];
  dependencies: Record<string, string>;
}

class UsageError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sha256(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function entryOf(path: string, content: Buffer): FileEntry {
  return { path, sha256: sha256(content), bytes: content.length };
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

/** Wartość opcji `--nazwa wartość` albo `--nazwa=wartość`. */
function optionValue(argv: readonly string[], name: string): string | undefined {
  const inline = argv.find((item) => item.startsWith(name + "="));
  if (inline !== undefined) return inline.slice(name.length + 1);
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new UsageError("Opcja " + name + " wymaga wartości.");
  return value;
}

/** Źródło: opcja `--source`, zmienna `DANACO_TOOLS_IMPORT_SOURCE`, na końcu ścieżka domyślna. */
function parseOptions(argv: readonly string[], env: Record<string, string | undefined>): Options {
  const known = ["--source", "--target", "--package", "--check", "--no-source"];
  const unknown = argv.filter((item) => item.startsWith("--") && !known.includes(item.split("=")[0] ?? ""));
  if (unknown.length > 0) throw new UsageError("Nieznana opcja: " + unknown.join(", ") + ".");
  const fromEnv = (env[SOURCE_VARIABLE] ?? "").trim();
  return {
    source: resolve(optionValue(argv, "--source") ?? (fromEnv === "" ? DEFAULT_SOURCE : fromEnv)),
    target: resolve(optionValue(argv, "--target") ?? join(REPOSITORY, "src", "tools", "native")),
    packageFile: resolve(optionValue(argv, "--package") ?? join(REPOSITORY, "package.json")),
    check: argv.includes("--check"),
    checkSource: !argv.includes("--no-source"),
  };
}

function isSkipped(relativePath: string, name: string, directory: boolean): boolean {
  if (SKIPPED_PATHS.includes(relativePath)) return true;
  if (directory) return SKIPPED_DIRECTORIES.includes(name);
  if (name.endsWith(".test.ts") || SKIPPED_NAMES.includes(name)) return true;
  return !relativePath.includes("/") && SKIPPED_ROOT_FILES.includes(name);
}

/** Ścieżki plików drzewa względem korzenia, posortowane; `skip` wyłącza reguły pomijania. */
function listFiles(root: string, skip: boolean): string[] {
  const found: string[] = [];
  const pending: string[] = [""];
  while (pending.length > 0) {
    const current = pending.pop() ?? "";
    for (const item of readdirSync(join(root, current), { withFileTypes: true })) {
      const path = current === "" ? item.name : current + "/" + item.name;
      if (skip && isSkipped(path, item.name, item.isDirectory())) continue;
      if (item.isDirectory()) pending.push(path);
      else if (item.isFile()) found.push(path);
    }
  }
  return found.sort();
}

function textField(record: Record<string, unknown>, name: string): string {
  const value = record[name];
  return typeof value === "string" ? value : "";
}

/** Manifest w formacie mechanizmu pluginów Code CLI; katalogi skilli to katalogi narzędzi pluginu. */
function codeCliManifest(plugin: Record<string, unknown>, name: string, tools: readonly string[]): Buffer {
  const manifest: Record<string, unknown> = { name };
  const version = textField(plugin, "version");
  const description = textField(plugin, "description");
  const title = textField(plugin, "title");
  if (version !== "") manifest["version"] = version;
  if (description !== "") manifest["description"] = description;
  if (title !== "") manifest["displayName"] = title;
  manifest["author"] = { name: "Danaco Official" };
  manifest["keywords"] = [...tools];
  manifest["skills"] = SKILLS_DIRECTORY;
  return Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8");
}

function toolEntry(content: Buffer, fallbackName: string, plugin: string): ToolEntry {
  const data = JSON.parse(content.toString("utf8")) as unknown;
  const record = isRecord(data) ? data : {};
  const program = isRecord(record["program"]) ? textField(record["program"], "key") : "";
  return { name: textField(record, "name") || fallbackName, plugin, program, operator: record["operator"] === true };
}

/** Pluginy i narzędzia odczytane z plików `plugin.json` i `tool.json` wybranych do kopii. */
function describePlugins(files: Map<string, Buffer>): { plugins: PluginEntry[]; tools: ToolEntry[]; generated: Map<string, Buffer> } {
  const plugins: PluginEntry[] = [];
  const tools: ToolEntry[] = [];
  const generated = new Map<string, Buffer>();
  for (const [path, content] of files) {
    const match = /^plugins\/([^/]+)\/plugin\.json$/.exec(path);
    if (match === null) continue;
    const name = match[1] ?? "";
    const prefix = "plugins/" + name + "/" + SKILLS_DIRECTORY + "/";
    const own = [...files.keys()].filter((item) => item.startsWith(prefix) && item.endsWith("/tool.json"));
    const entries = own.map((item) => toolEntry(files.get(item) ?? Buffer.from("{}"), item.slice(prefix.length).split("/")[0] ?? "", name));
    const data = JSON.parse(content.toString("utf8")) as unknown;
    const record = isRecord(data) ? data : {};
    const names = entries.map((entry) => entry.name);
    plugins.push({ name, title: textField(record, "title"), tools: names });
    tools.push(...entries);
    generated.set("plugins/" + name + "/" + MANIFEST_DIRECTORY + "/" + MANIFEST_FILE, codeCliManifest(record, name, names));
  }
  return { plugins, tools: tools.sort((left, right) => left.name.localeCompare(right.name)), generated };
}

/** Zależności wykonawcze pakietu źródła (program media). */
function sourceDependencies(source: string): Record<string, string> {
  const path = join(source, "package.json");
  if (!existsSync(path)) return {};
  const data = readJson(path);
  const raw = isRecord(data) && isRecord(data["dependencies"]) ? data["dependencies"] : {};
  const result: Record<string, string> = {};
  for (const name of Object.keys(raw).sort()) if (typeof raw[name] === "string") result[name] = raw[name];
  return result;
}

function plan(source: string): Planned {
  if (!existsSync(source) || !statSync(source).isDirectory()) throw new UsageError("Katalog źródła nie istnieje: " + source + ".");
  const files = new Map<string, Buffer>();
  for (const path of listFiles(source, true)) files.set(path, readFileSync(join(source, path)));
  const described = describePlugins(files);
  return { files, generated: described.generated, plugins: described.plugins, tools: described.tools, dependencies: sourceDependencies(source) };
}

function git(source: string, args: readonly string[]): string | null {
  try {
    return execFileSync("git", ["-C", source, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function sourceState(source: string): SourceState {
  const status = git(source, ["status", "--porcelain", "--", "."]);
  return {
    path: source,
    revision: git(source, ["rev-parse", "HEAD"]),
    branch: git(source, ["rev-parse", "--abbrev-ref", "HEAD"]),
    uncommitted: status === null ? null : status.split("\n").filter((line) => line !== "").length,
  };
}

function entries(files: Map<string, Buffer>): FileEntry[] {
  return [...files].map(([path, content]) => entryOf(path, content)).sort((left, right) => left.path.localeCompare(right.path));
}

function buildRecord(planned: Planned, state: SourceState, importedAt: string): ImportRecord {
  const programs = new Set(planned.tools.map((tool) => tool.program).filter((name) => name !== ""));
  return {
    source: state,
    importedAt,
    counts: { files: planned.files.size, generated: planned.generated.size, plugins: planned.plugins.length, programs: programs.size, tools: planned.tools.length },
    dependencies: planned.dependencies,
    plugins: planned.plugins,
    tools: planned.tools,
    files: entries(planned.files),
    generated: entries(planned.generated),
  };
}

function readRecord(target: string): ImportRecord | null {
  const path = join(target, IMPORT_FILE);
  if (!existsSync(path)) return null;
  const data = readJson(path);
  return isRecord(data) && Array.isArray(data["files"]) && Array.isArray(data["generated"]) ? (data as unknown as ImportRecord) : null;
}

function sameEntries(left: readonly FileEntry[], right: readonly FileEntry[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry.path === right[index]?.path && entry.sha256 === right[index]?.sha256);
}

/** Blok `dependencies` pliku `package.json` z zależnościami źródła nałożonymi na istniejące. */
function withDependencies(text: string, wanted: Record<string, string>): string {
  const data = JSON.parse(text) as unknown;
  const current = isRecord(data) && isRecord(data["dependencies"]) ? data["dependencies"] : {};
  const merged: Record<string, unknown> = { ...current, ...wanted };
  const names = Object.keys(merged).sort();
  if (names.length === 0) return text;
  const block = '"dependencies": {\n' + names.map((name) => "    " + JSON.stringify(name) + ": " + JSON.stringify(merged[name])).join(",\n") + "\n  }";
  if (/"dependencies"\s*:\s*\{[^}]*\}/.test(text)) return text.replace(/"dependencies"\s*:\s*\{[^}]*\}/, block);
  if (!text.includes('"devDependencies"')) throw new UsageError("Plik package.json nie ma pola devDependencies ani dependencies.");
  return text.replace('"devDependencies"', block + ',\n  "devDependencies"');
}

/** Zależności źródła nieobecne w `package.json` Code CLI albo w innej wersji. */
function dependencyProblems(packageFile: string, wanted: Record<string, string>): string[] {
  const data = existsSync(packageFile) ? readJson(packageFile) : {};
  const current = isRecord(data) && isRecord(data["dependencies"]) ? data["dependencies"] : {};
  return Object.keys(wanted)
    .filter((name) => current[name] !== wanted[name])
    .map((name) => "zależność " + name + "@" + String(wanted[name]) + " (w package.json: " + String(current[name] ?? "brak") + ")");
}

function writeFile(path: string, content: Buffer): boolean {
  if (existsSync(path) && readFileSync(path).equals(content)) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return true;
}

/** Usuwa z kopii pliki spoza wykazu oraz katalogi, które po tym zostały puste. */
function removeForeign(target: string, keep: ReadonlySet<string>): string[] {
  if (!existsSync(target)) return [];
  const removed = listFiles(target, false).filter((path) => !keep.has(path));
  for (const path of removed) rmSync(join(target, path));
  const directories = new Set<string>();
  for (const path of removed) for (let parent = dirname(path); parent !== "."; parent = dirname(parent)) directories.add(parent);
  for (const directory of [...directories].sort((left, right) => right.length - left.length)) {
    const absolute = join(target, directory);
    if (existsSync(absolute) && readdirSync(absolute).length === 0) rmSync(absolute, { recursive: true });
  }
  return removed;
}

function runImport(options: Options, now: () => Date): number {
  const planned = plan(options.source);
  const previous = readRecord(options.target);
  const state = sourceState(options.source);
  const draft = buildRecord(planned, state, now().toISOString());
  const unchanged = previous !== null && previous.source.revision === state.revision && sameEntries(previous.files, draft.files) && sameEntries(previous.generated, draft.generated);
  const record = unchanged ? { ...draft, importedAt: previous.importedAt } : draft;
  let written = 0;
  for (const [path, content] of [...planned.files, ...planned.generated]) if (writeFile(join(options.target, path), content)) written += 1;
  const removed = removeForeign(options.target, new Set([...planned.files.keys(), ...planned.generated.keys(), IMPORT_FILE]));
  writeFile(join(options.target, IMPORT_FILE), Buffer.from(JSON.stringify(record, null, 2) + "\n", "utf8"));
  const packageText = readFileSync(options.packageFile, "utf8");
  const packageNext = withDependencies(packageText, planned.dependencies);
  if (packageNext !== packageText) writeFileSync(options.packageFile, packageNext);
  const counts = record.counts;
  console.log(
    "przeniesiono: plików " + counts.files + ", manifestów Code CLI " + counts.generated + ", pluginów " + counts.plugins + ", programów " + counts.programs + ", narzędzi " + counts.tools,
  );
  console.log("zapisano: " + written + ", usunięto: " + removed.length + ", package.json: " + (packageNext === packageText ? "bez zmian" : "uzupełniono zależności"));
  console.log("źródło: " + state.path + " @ " + (state.revision ?? "brak rewizji") + " (niezatwierdzone: " + String(state.uncommitted ?? "nieznane") + ")");
  return EXIT_OK;
}

/** Różnice między wykazem a stanem faktycznym: zmienione, brakujące i nadmiarowe pliki. */
function differences(expected: readonly FileEntry[], actual: Map<string, Buffer>, label: string): string[] {
  const problems: string[] = [];
  const known = new Set(expected.map((entry) => entry.path));
  for (const entry of expected) {
    const content = actual.get(entry.path);
    if (content === undefined) problems.push(label + ": brak pliku " + entry.path);
    else if (sha256(content) !== entry.sha256) problems.push(label + ": zmieniony plik " + entry.path);
  }
  for (const path of actual.keys()) if (!known.has(path)) problems.push(label + ": plik spoza wykazu " + path);
  return problems;
}

function copyProblems(options: Options, record: ImportRecord): string[] {
  const actual = new Map<string, Buffer>();
  for (const path of listFiles(options.target, false)) if (path !== IMPORT_FILE) actual.set(path, readFileSync(join(options.target, path)));
  return [...differences([...record.files, ...record.generated], actual, "kopia"), ...dependencyProblems(options.packageFile, record.dependencies).map((item) => "kopia: " + item)];
}

function sourceProblems(options: Options, record: ImportRecord): string[] {
  const planned = plan(options.source);
  return [...differences(record.files, planned.files, "źródło"), ...differences(record.generated, planned.generated, "źródło")];
}

function report(problems: readonly string[]): void {
  const limit = 40;
  for (const problem of problems.slice(0, limit)) console.error(problem);
  if (problems.length > limit) console.error("… oraz " + (problems.length - limit) + " dalszych");
}

function runCheck(options: Options): number {
  const record = readRecord(options.target);
  if (record === null) {
    console.error("Brak pliku " + join(options.target, IMPORT_FILE) + "; kopia nie pochodzi z przeniesienia.");
    return EXIT_CHANGED;
  }
  const changed = copyProblems(options, record);
  report(changed);
  if (changed.length > 0) {
    console.error("kontrola: kopia zmieniona poza przeniesieniem (" + changed.length + ")");
    return EXIT_CHANGED;
  }
  const drift = options.checkSource ? sourceProblems(options, record) : [];
  report(drift);
  if (drift.length > 0) {
    console.error("kontrola: kopia odbiega od źródła (" + drift.length + "); wykonaj bun scripts/tools-import.ts");
    return EXIT_DRIFT;
  }
  console.log("kontrola: kopia zgodna z wykazem" + (options.checkSource ? " i ze źródłem" : "") + " (plików " + record.counts.files + ", narzędzi " + record.counts.tools + ")");
  return EXIT_OK;
}

function main(argv: readonly string[], env: Record<string, string | undefined>, now: () => Date = () => new Date()): number {
  try {
    const options = parseOptions(argv, env);
    return options.check ? runCheck(options) : runImport(options, now);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(error.message);
    return EXIT_USAGE;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2), process.env));

export { DEFAULT_SOURCE, EXIT_CHANGED, EXIT_DRIFT, EXIT_OK, EXIT_USAGE, IMPORT_FILE, SOURCE_VARIABLE, codeCliManifest, listFiles, main, parseOptions, withDependencies };
export type { FileEntry, ImportRecord, Options, PluginEntry, ToolEntry };
