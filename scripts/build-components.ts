// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0
// Moduł: build-components (skrypt budowy komponentów Code CLI).
// Odpowiedzialność: skrypt ustala wykaz komponentów potrzebnych do pełnego działania Code CLI, czyli bibliotek
//   natywnych z ich zależnościami oraz plików danych narzędzi mediów, i wylicza rozmiar oraz sumę SHA-256
//   każdego pliku dla każdego celu. Wynik zapisuje jako manifest komponentów w repozytorium. Dla celu
//   kompilacji skrypt generuje także punkt wejścia, który osadza pliki komponentów w pliku wykonywalnym
//   i uruchamia wymuszanie komponentów przed właściwym punktem wejścia. Pakiety binarne celów innych niż
//   cel hosta skrypt pobiera z rejestru pakietów i sprawdza ich sumę kontrolną według pliku bun.lock.
// Zależności: moduły node:crypto, node:fs i node:path, skrypt przygotowania zasobów mediów oraz moduły
//   components/manifest i components/target.
// Autor: Danaco Official — Danaco Agent.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { COMPONENT_TARGETS } from "../src/components/target.ts";
import type { ComponentTarget } from "../src/components/target.ts";
import { parseComponentManifest } from "../src/components/manifest.ts";
import type { ComponentEntry, ComponentFile, ComponentManifest, ComponentPackage } from "../src/components/manifest.ts";
import { bundledManifest } from "../src/tools/native/media/assets.ts";
import type { AssetEntry } from "../src/tools/native/media/assets.ts";
import { prepare } from "../src/tools/native/media/assets/prepare.ts";

const REPOSITORY = resolve(import.meta.dir, "..");
const MODULES_DIRECTORY = join(REPOSITORY, "node_modules");
const REGISTRY = "https://registry.npmjs.org";

/** Obiekt przechowuje ścieżki plików i katalogów, w których skrypt zapisuje swoje wyniki. */
const paths = {
  manifest: join(REPOSITORY, "src", "components", "manifest.json"),
  cache: join(REPOSITORY, "build", "package-cache"),
  media: join(REPOSITORY, "build", "media-store"),
  entries: join(REPOSITORY, "build", "entries"),
};

/**
 * Ustawia ścieżki wyników skryptu.
 *
 * @param manifest Bezwzględna ścieżka pliku manifestu komponentów.
 * @param buildDirectory Bezwzględna ścieżka katalogu budowy, w którym skrypt trzyma pamięć podręczną pakietów, zasoby mediów i punkty wejścia.
 */
function configurePaths(manifest: string, buildDirectory: string): void {
  paths.manifest = manifest;
  paths.cache = join(buildDirectory, "package-cache");
  paths.media = join(buildDirectory, "media-store");
  paths.entries = join(buildDirectory, "entries");
}

function optionValue(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

/** Interfejs opisuje plik komponentu wraz ze ścieżką pliku źródłowego, z którego pochodzi zawartość. */
interface StagedFile extends ComponentFile {
  readonly source: string;
}

/** Interfejs opisuje komponent biblioteki: pakiet główny, jego domknięcie zależności i pakiety binarne celów. */
interface PackageSpec {
  readonly name: string;
  readonly closure: boolean;
  readonly only?: readonly string[];
  readonly exclude?: readonly RegExp[];
  readonly platform?: (target: ComponentTarget) => string;
}

/** Interfejs opisuje komponent danych: nazwę, wersję i identyfikatory zasobów mediów, z których powstaje. */
interface DataSpec {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly assets: (asset: AssetEntry) => boolean;
}

/** Stała zawiera wzorce plików pomijanych w pakietach głównych, czyli dokumentację, przykłady, deklaracje typów i mapy źródeł. */
const COMMON_EXCLUDES: readonly RegExp[] = [
  /(^|\/)(docs|examples|test|tests|scripts|install|\.github)\//,
  /\.d\.[cm]?ts$/,
  /\.map$/,
  /(^|\/)(README|CHANGELOG|HISTORY)[^/]*$/i,
  /(^|\/)karma\.conf\.js$/,
];

function sherpaPackage(target: ComponentTarget): string {
  const [system = "", arch = ""] = target.split("-");
  return `sherpa-onnx-${system === "windows" ? "win" : system}-${arch}`;
}

function nodeAvPackage(target: ComponentTarget): string {
  const [system = "", arch = ""] = target.split("-");
  return system === "windows" ? `@seydx/node-av-lgpl-win32-${arch}-msvc` : `@seydx/node-av-lgpl-${system}-${arch}`;
}

/** Stała zawiera komponenty będące bibliotekami w kolejności zapisu w manifeście. */
const PACKAGE_SPECS: readonly PackageSpec[] = [
  { name: "@hyzyla/pdfium", closure: false, only: ["package.json", "LICENSE.md", "dist/pdfium.wasm"] },
  { name: "tesseract.js", closure: true, exclude: [/^dist\//] },
  { name: "sherpa-onnx-node", closure: false, platform: sherpaPackage },
  { name: "node-av-lgpl", closure: false, platform: nodeAvPackage },
];

/** Stała zawiera komponenty danych, czyli modele rozpoznawania tekstu, rozpoznawania mowy i syntezy mowy. */
const DATA_SPECS: readonly DataSpec[] = [
  { id: "tessdata", name: "tessdata", version: "5", assets: (asset) => asset.group === "ocr" },
  { id: "parakeet-tdt-0.6b-v3-int8", name: "parakeet-tdt-0.6b-v3-int8", version: "v3-int8", assets: (asset) => asset.group === "speech" },
  ...["gosia", "darkman", "mc_speech"].map((voice) => ({
    id: `piper-pl_PL-${voice}-medium`,
    name: `piper-pl_PL-${voice}-medium`,
    version: "medium",
    assets: (asset: AssetEntry) => asset.group === "voice" && asset.id.startsWith(`voice-${voice}-`),
  })),
];

interface InstalledPackage {
  readonly directory: string;
  readonly version: string;
  readonly dependencies: readonly string[];
  readonly optionalDependencies: Readonly<Record<string, string>>;
}

function readPackageJson(directory: string): InstalledPackage | undefined {
  const file = join(directory, "package.json");
  if (!existsSync(file)) return undefined;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as {
    version?: string;
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };
  return {
    directory,
    version: parsed.version ?? "",
    dependencies: Object.keys(parsed.dependencies ?? {}),
    optionalDependencies: parsed.optionalDependencies ?? {},
  };
}

function installedPackage(name: string): InstalledPackage {
  const found = readPackageJson(join(MODULES_DIRECTORY, name));
  if (found === undefined) throw new Error(`pakiet ${name} nie jest zainstalowany; należy uruchomić bun install`);
  return found;
}

/** Funkcja zwraca nazwy pakietu głównego i wszystkich pakietów jego zależności wymaganych, w kolejności alfabetycznej. */
function dependencyClosure(root: string): string[] {
  const seen = new Set<string>();
  const queue = [root];
  while (queue.length > 0) {
    const name = queue.shift() ?? "";
    if (seen.has(name)) continue;
    seen.add(name);
    queue.push(...installedPackage(name).dependencies);
  }
  return [...seen].sort();
}

function lockIntegrity(name: string, version: string): string {
  const lock = readFileSync(join(REPOSITORY, "bun.lock"), "utf8");
  const escaped = `${name}@${version}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new RegExp(`\\["${escaped}", "[^"]*", \\{[^}]*\\}, "(sha512-[^"]+)"\\]`).exec(lock);
  if (found?.[1] === undefined) throw new Error(`plik bun.lock nie zawiera sumy kontrolnej pakietu ${name}@${version}`);
  return found[1];
}

/**
 * Funkcja zwraca katalog pakietu o podanej wersji: katalog zainstalowany w node_modules albo katalog pobrany
 * z rejestru pakietów do pamięci podręcznej budowy po sprawdzeniu sumy kontrolnej z pliku bun.lock.
 */
async function packageDirectory(name: string, version: string): Promise<string> {
  const installed = readPackageJson(join(MODULES_DIRECTORY, name));
  if (installed !== undefined && installed.version === version) return installed.directory;
  const target = join(paths.cache, `${name.replace(/[@/]/g, "_")}-${version}`);
  if (existsSync(join(target, "package", "package.json"))) return join(target, "package");
  const metadata = (await (await fetch(`${REGISTRY}/${name.replace("/", "%2f")}/${version}`)).json()) as { dist?: { tarball?: string } };
  const tarball = metadata.dist?.tarball;
  if (tarball === undefined) throw new Error(`rejestr nie podał archiwum pakietu ${name}@${version}`);
  const response = await fetch(tarball);
  if (!response.ok) throw new Error(`pobranie pakietu ${name}@${version} zakończyło się odpowiedzią ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  if (integrity !== lockIntegrity(name, version)) throw new Error(`suma kontrolna pobranego pakietu ${name}@${version} różni się od sumy z pliku bun.lock`);
  const partial = `${target}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  await new Bun.Archive(bytes).extract(partial);
  rmSync(target, { recursive: true, force: true });
  renameSync(partial, target);
  return join(target, "package");
}

function listFiles(directory: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    const absolute = join(entry.parentPath, entry.name);
    if (statSync(absolute).isFile()) result.push(relative(directory, absolute).split("\\").join("/"));
  }
  return result.sort();
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function stageDirectory(prefix: string, directory: string, include: (path: string) => boolean): StagedFile[] {
  return listFiles(directory)
    .filter(include)
    .map((path) => {
      const source = join(directory, path);
      return { path: `${prefix}/${path}`, size: statSync(source).size, sha256: sha256File(source), source };
    });
}

/** Funkcja zwraca pakiety, z których pochodzą pliki komponentu biblioteki, wraz z pakietami binarnymi wszystkich celów. */
function packagesOf(spec: PackageSpec): ComponentPackage[] {
  const names = spec.closure ? dependencyClosure(spec.name) : [spec.name];
  const root = installedPackage(spec.name);
  const result: ComponentPackage[] = names.map((name) => ({ name, version: installedPackage(name).version }));
  for (const target of COMPONENT_TARGETS) {
    const platform = spec.platform?.(target);
    if (platform === undefined) continue;
    const version = root.optionalDependencies[platform];
    if (version === undefined) throw new Error(`pakiet ${spec.name} nie ma wariantu ${platform} dla celu ${target}`);
    result.push({ name: platform, version });
  }
  return result;
}

async function stagePackage(spec: PackageSpec, target: ComponentTarget): Promise<StagedFile[]> {
  const files: StagedFile[] = [];
  const names = spec.closure ? dependencyClosure(spec.name) : [spec.name];
  for (const name of names) {
    const only = name === spec.name ? spec.only : undefined;
    const excludes = [...COMMON_EXCLUDES, ...(name === spec.name ? (spec.exclude ?? []) : [])];
    const include = (path: string): boolean => (only !== undefined ? only.includes(path) : !excludes.some((pattern) => pattern.test(path)));
    files.push(...stageDirectory(`node_modules/${name}`, installedPackage(name).directory, include));
  }
  const platform = spec.platform?.(target);
  if (platform !== undefined) {
    const version = installedPackage(spec.name).optionalDependencies[platform] ?? "";
    files.push(...stageDirectory(`node_modules/${platform}`, await packageDirectory(platform, version), () => true));
  }
  return files;
}

function stageData(spec: DataSpec): StagedFile[] {
  return bundledManifest()
    .assets.filter(spec.assets)
    .map((asset) => ({ path: `media/${asset.file}`, size: asset.bytes, sha256: asset.sha256, source: join(paths.media, asset.file) }));
}

/**
 * Przygotowuje katalog plików danych narzędzi mediów i sprawdza ich rozmiar oraz sumę SHA-256 według
 * wykazu zasobów.
 *
 * @throws Error, gdy któryś zasób nie jest zgodny z wykazem.
 */
async function prepareMediaStore(): Promise<void> {
  const lines: string[] = [];
  const failed = await prepare({
    dir: paths.media,
    check: false,
    write: false,
    manifestPath: join(REPOSITORY, "src", "tools", "native", "media", "assets", "manifest.json"),
    out: (line) => void lines.push(line),
  });
  if (failed > 0) throw new Error(`zasoby mediów są niezgodne z wykazem:\n${lines.join("\n")}`);
}

/** Interfejs opisuje komponenty wybranych celów: wpisy manifestu i pliki źródłowe do osadzenia. */
interface StagedComponents {
  readonly manifest: ComponentManifest;
  readonly sources: ReadonlyMap<ComponentTarget, ReadonlyMap<string, string>>;
}

function previousManifest(): ComponentManifest | undefined {
  return existsSync(paths.manifest) ? parseComponentManifest(JSON.parse(readFileSync(paths.manifest, "utf8"))) : undefined;
}

/**
 * Buduje manifest komponentów dla wybranych celów. Wpisy celów, których nie dotyczy wywołanie, pozostają
 * takie, jakie zapisano w manifeście w repozytorium.
 *
 * @param targets Cele, dla których pliki są zbierane i liczone.
 * @returns Manifest oraz ścieżki plików źródłowych osadzanych w plikach wykonywalnych poszczególnych celów.
 */
async function stageComponents(targets: readonly ComponentTarget[]): Promise<StagedComponents> {
  await prepareMediaStore();
  const previous = previousManifest();
  const sources = new Map<ComponentTarget, Map<string, string>>();
  const entries: ComponentEntry[] = [];
  const specs: Array<{ id: string; name: string; version: string; kind: "package" | "data"; packages: ComponentPackage[]; stage: (target: ComponentTarget) => Promise<StagedFile[]> }> = [
    ...PACKAGE_SPECS.map((spec) => ({
      id: spec.name,
      name: spec.name,
      version: installedPackage(spec.name).version,
      kind: "package" as const,
      packages: packagesOf(spec),
      stage: (target: ComponentTarget) => stagePackage(spec, target),
    })),
    ...DATA_SPECS.map((spec) => ({
      id: spec.id,
      name: spec.name,
      version: spec.version,
      kind: "data" as const,
      packages: [],
      stage: async () => stageData(spec),
    })),
  ];
  for (const spec of specs) {
    const kept = previous?.components.find((entry) => entry.id === spec.id)?.targets ?? {};
    const files: Partial<Record<ComponentTarget, readonly ComponentFile[]>> = {};
    for (const target of COMPONENT_TARGETS) {
      if (targets.includes(target)) {
        const staged = await spec.stage(target);
        files[target] = staged.map(({ path, size, sha256 }) => ({ path, size, sha256 }));
        const bucket = sources.get(target) ?? new Map<string, string>();
        for (const file of staged) bucket.set(file.path, file.source);
        sources.set(target, bucket);
      } else if (kept[target] !== undefined) {
        files[target] = kept[target];
      }
    }
    entries.push({ id: spec.id, name: spec.name, version: spec.version, kind: spec.kind, packages: spec.packages, targets: files });
  }
  return { manifest: { format: 1, components: entries }, sources };
}

/** Funkcja zwraca tekst manifestu w postaci stabilnej: stałej kolejności pól i pojedynczego znaku nowego wiersza na końcu. */
function manifestText(manifest: ComponentManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function writeManifest(manifest: ComponentManifest): void {
  mkdirSync(dirname(paths.manifest), { recursive: true });
  const text = manifestText(manifest);
  if (!existsSync(paths.manifest) || readFileSync(paths.manifest, "utf8") !== text) writeFileSync(paths.manifest, text);
}

/**
 * Generuje punkt wejścia kompilacji, który osadza pliki komponentów celu i uruchamia wymuszanie komponentów
 * przed właściwym punktem wejścia.
 *
 * @param target Cel komponentów.
 * @param sources Ścieżki plików źródłowych osadzanych w pliku wykonywalnym, według ścieżek w katalogu komponentów.
 * @param entry Ścieżka właściwego punktu wejścia względem korzenia repozytorium.
 * @returns Bezwzględna ścieżka wygenerowanego punktu wejścia.
 */
function writeEmbeddingEntry(target: ComponentTarget, sources: ReadonlyMap<string, string>, entry: string): string {
  const directory = join(paths.entries, target);
  mkdirSync(directory, { recursive: true });
  const imports: string[] = [];
  const mapping: string[] = [];
  let index = 0;
  for (const [path, source] of [...sources].sort(([left], [right]) => left.localeCompare(right))) {
    imports.push(`import file${index} from ${JSON.stringify(source)} with { type: "file" };`);
    mapping.push(`  ${JSON.stringify(path)}: file${index},`);
    index += 1;
  }
  const start = resolve(REPOSITORY, "src", "components", "startup.ts");
  const text = [
    `import { startWithComponents } from ${JSON.stringify(start)};`,
    ...imports,
    "",
    "const sources: Record<string, string> = {",
    ...mapping,
    "};",
    "",
    `await startWithComponents(sources, () => import(${JSON.stringify(resolve(REPOSITORY, entry))}));`,
    "",
  ].join("\n");
  const file = join(directory, "entry.ts");
  writeFileSync(file, text);
  return file;
}

function parseTargets(argv: readonly string[]): ComponentTarget[] {
  if (argv.includes("--all")) return [...COMPONENT_TARGETS];
  const chosen = argv.filter((word) => (COMPONENT_TARGETS as readonly string[]).includes(word)) as ComponentTarget[];
  if (chosen.length > 0) return chosen;
  const system = process.platform === "win32" ? "windows" : process.platform;
  const host = `${system}-${process.arch}` as ComponentTarget;
  if (!COMPONENT_TARGETS.includes(host)) throw new Error(`cel ${host} nie jest obsługiwany`);
  return [host];
}

async function main(argv: readonly string[]): Promise<number> {
  configurePaths(optionValue(argv, "--manifest") ?? paths.manifest, optionValue(argv, "--build-dir") ?? join(REPOSITORY, "build"));
  const targets = parseTargets(argv);
  const staged = await stageComponents(targets);
  if (argv.includes("--check")) {
    const current = existsSync(paths.manifest) ? readFileSync(paths.manifest, "utf8") : "";
    if (current === manifestText(staged.manifest)) {
      process.stdout.write(`manifest komponentów jest aktualny dla celów: ${targets.join(", ")}\n`);
      return 0;
    }
    process.stderr.write("manifest komponentów nie odpowiada plikom; należy uruchomić bun run build:components\n");
    return 1;
  }
  writeManifest(staged.manifest);
  const files = targets.map((target) => `${target}: ${staged.sources.get(target)?.size ?? 0} plików`);
  process.stdout.write(`manifest komponentów zapisano (${files.join("; ")})\n`);
  return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));

export { configurePaths, stageComponents, writeEmbeddingEntry, writeManifest };
export type { StagedComponents };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
