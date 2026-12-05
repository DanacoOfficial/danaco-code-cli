// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tools/build/build-components.ts
// Responsibility:   skrypt ustala wykaz komponentów potrzebnych do pełnego działania Code CLI i wylicza rozmiar oraz sumę SHA-256 każdego pliku dla każdego celu. Komponenty małe i wspólne dla wszystkich systemów, czyli odczyt PDF i dane Tesseract.js, są osadzane w pliku wykonywalnym. Komponenty duże albo zależne od systemu, czyli biblioteki natywne, program ripgrep i modele, trafiają do paczek pobieranych z punktu dystrybucji. Wynik skrypt zapisuje jako manifest komponentów w repozytorium. Dla celu kompilacji skrypt generuje także punkt wejścia, który osadza pliki komponentów osadzonych i uruchamia wymuszanie komponentów przed właściwym punktem wejścia. Pakiety binarne celów innych niż cel hosta skrypt pobiera z rejestru pakietów i sprawdza ich sumę kontrolną według pliku bun.lock.
// Dependencies:     moduły node:crypto, node:fs, node:path i node:zlib, skrypt przygotowania zasobów mediów oraz moduły components/manifest i components/target.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { COMPONENT_TARGETS } from "@danaco-code-cli/engine/components/target.ts";
import type { ComponentTarget } from "@danaco-code-cli/engine/components/target.ts";
import { parseComponentManifest } from "@danaco-code-cli/engine/components/manifest.ts";
import type { ComponentEntry, ComponentFile, ComponentManifest, ComponentPackage } from "@danaco-code-cli/engine/components/manifest.ts";
import { bundledManifest } from "@danaco-code-cli/engine/tools/native/media/assets.ts";
import type { AssetEntry } from "@danaco-code-cli/engine/tools/native/media/assets.ts";
import { prepare } from "@danaco-code-cli/engine/tools/native/media/assets/prepare.ts";

const REPOSITORY = resolve(import.meta.dir, "..", "..");
const MODULES_DIRECTORY = join(REPOSITORY, "node_modules");
const REGISTRY = "https://registry.npmjs.org";

/** Obiekt przechowuje ścieżki plików i katalogów, w których skrypt zapisuje swoje wyniki. */
const paths = {
  manifest: join(REPOSITORY, "packages", "engine", "src", "components", "manifest.json"),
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
  readonly keep?: (target: ComponentTarget) => (path: string) => boolean;
}

/** Interfejs opisuje źródło programu ripgrep dla jednego celu: archiwum z wydania, jego sumę i nazwę pliku wykonywalnego. */
interface ToolSource {
  readonly url: string;
  readonly sha256: string;
  readonly binary: string;
}

/** Stała zawiera wersję programu ripgrep dołączanego do komponentów. */
const RIPGREP_VERSION = "15.2.0";

/** Stała zawiera źródła programu ripgrep dla każdego celu wraz z sumami SHA-256 archiwów z oficjalnego wydania. */
const RIPGREP_SOURCES: Readonly<Record<ComponentTarget, ToolSource>> = {
  "linux-x64": { url: `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/ripgrep-${RIPGREP_VERSION}-x86_64-unknown-linux-musl.tar.gz`, sha256: "33e15bcf1624b25cdd2a55813a47a2f95dbe126268203e76aa6a585d1e7b149c", binary: "rg" },
  "linux-arm64": { url: `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/ripgrep-${RIPGREP_VERSION}-aarch64-unknown-linux-musl.tar.gz`, sha256: "800b1e7206afe799dfb5a6901f23147cfaabe0e52210538100f61e86e1740915", binary: "rg" },
  "darwin-x64": { url: `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/ripgrep-${RIPGREP_VERSION}-x86_64-apple-darwin.tar.gz`, sha256: "af7825fcc69a2afc7a7aea55fc9af90e26421d8f20fe59df32e233c0b8a231c1", binary: "rg" },
  "darwin-arm64": { url: `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/ripgrep-${RIPGREP_VERSION}-aarch64-apple-darwin.tar.gz`, sha256: "3750b2e93f37e0c692657da574d7019a101c0084da05a790c83fd335bad973e4", binary: "rg" },
  "windows-x64": { url: `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/ripgrep-${RIPGREP_VERSION}-x86_64-pc-windows-msvc.zip`, sha256: "71b2fef860abe467217a538ff31de02f5258807c0129f771846f87bd029aafc5", binary: "rg.exe" },
};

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

/** Funkcja wybiera z pakietu ONNX Runtime pliki jednego celu: kod biblioteki oraz katalog binariów systemu i architektury celu. */
function onnxTargetFiles(target: ComponentTarget): (path: string) => boolean {
  const [system = "", arch = ""] = target.split("-");
  const directory = `bin/napi-v6/${system === "windows" ? "win32" : system}/${arch}/`;
  return (path) => !path.startsWith("bin/") || path.startsWith(directory);
}

/** Stała zawiera pakiety osadzane w pliku wykonywalnym: pliki wspólne dla wszystkich celów. */
const EMBEDDED_SPECS: ReadonlyArray<{ id: string; purpose: string; spec: PackageSpec }> = [
  { id: "pdfium", purpose: "odczyt dokumentów PDF (PDFium w WebAssembly)", spec: { name: "@hyzyla/pdfium", closure: false, only: ["package.json", "LICENSE.md", "dist/pdfium.wasm"] } },
  { id: "tesseract.js", purpose: "uzupełniające rozpoznawanie tekstu (Tesseract w WebAssembly)", spec: { name: "tesseract.js", closure: true, exclude: [/^dist\//] } },
];

/** Stała zawiera biblioteki natywne pobierane w paczce właściwej dla systemu i architektury. */
const NATIVE_SPECS: readonly PackageSpec[] = [
  { name: "sherpa-onnx-node", closure: false, platform: sherpaPackage },
  { name: "node-av-lgpl", closure: false, platform: nodeAvPackage },
  { name: "onnxruntime-node", closure: false, exclude: [/^script\//, /^lib\//], keep: onnxTargetFiles },
  { name: "onnxruntime-common", closure: false },
];

/** Interfejs opisuje komponent danych: identyfikator, przeznaczenie i grupy zasobów mediów, z których powstaje. */
interface DataSpec {
  readonly id: string;
  readonly purpose: string;
  readonly groups: readonly string[];
  readonly select?: (asset: AssetEntry) => boolean;
}

/** Stała zawiera komponenty danych: modele rozpoznawania tekstu i poprawy obrazu, rozpoznawania mowy i syntezy mowy. */
const DATA_SPECS: readonly DataSpec[] = [
  { id: "models-vision", purpose: "modele rozpoznawania tekstu (PP-OCR, Tesseract) i poprawy obrazu (Real-ESRGAN)", groups: ["ocr", "ppocr", "image"] },
  { id: "models-speech", purpose: "model rozpoznawania mowy Parakeet TDT 0.6B v3 (25 języków europejskich)", groups: ["speech"] },
  { id: "models-voice", purpose: "polskie głosy syntezy mowy Piper", groups: ["voice"] },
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
  const keep = spec.keep?.(target) ?? (() => true);
  for (const name of names) {
    const only = name === spec.name ? spec.only : undefined;
    const excludes = [...COMMON_EXCLUDES, ...(name === spec.name ? (spec.exclude ?? []) : [])];
    const include = (path: string): boolean => (only !== undefined ? only.includes(path) : !excludes.some((pattern) => pattern.test(path))) && (name !== spec.name || keep(path));
    files.push(...stageDirectory(`node_modules/${name}`, installedPackage(name).directory, include));
  }
  const platform = spec.platform?.(target);
  if (platform !== undefined) {
    const version = installedPackage(spec.name).optionalDependencies[platform] ?? "";
    files.push(...stageDirectory(`node_modules/${platform}`, await packageDirectory(platform, version), () => true));
  }
  return files;
}

/**
 * Odczytuje jeden plik z archiwum zip metodą z katalogu centralnego. Funkcja obsługuje wpisy bez kompresji
 * i skompresowane algorytmem deflate, które wystarczają dla archiwum z wydania programu ripgrep.
 *
 * @param bytes Zawartość archiwum zip.
 * @param suffix Zakończenie nazwy szukanego pliku w archiwum.
 * @returns Zawartość pliku.
 */
function readZipEntry(bytes: Uint8Array, suffix: string): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("archiwum zip nie ma katalogu centralnego");
  let position = view.getUint32(end + 16, true);
  const count = view.getUint16(end + 10, true);
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(position, true) !== 0x02014b50) throw new Error("katalog centralny archiwum zip jest uszkodzony");
    const method = view.getUint16(position + 10, true);
    const compressed = view.getUint32(position + 20, true);
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    const offset = view.getUint32(position + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(position + 46, position + 46 + nameLength));
    position += 46 + nameLength + extraLength + commentLength;
    if (!name.endsWith(suffix)) continue;
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    const body = bytes.subarray(start, start + compressed);
    return method === 0 ? body : new Uint8Array(inflateRawSync(body));
  }
  throw new Error(`archiwum zip nie zawiera pliku ${suffix}`);
}

async function ripgrepFiles(target: ComponentTarget): Promise<StagedFile[]> {
  const source = RIPGREP_SOURCES[target];
  const directory = join(paths.cache, `ripgrep-${RIPGREP_VERSION}-${target}`);
  const binary = join(directory, source.binary);
  if (!existsSync(binary)) {
    const response = await fetch(source.url, { redirect: "follow" });
    if (!response.ok) throw new Error(`pobranie programu ripgrep dla celu ${target} zakończyło się odpowiedzią ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") !== source.sha256) throw new Error(`suma SHA-256 archiwum programu ripgrep dla celu ${target} różni się od sumy z wydania`);
    mkdirSync(directory, { recursive: true });
    if (source.url.endsWith(".zip")) {
      writeFileSync(binary, readZipEntry(bytes, `/${source.binary}`));
    } else {
      const extracted = `${directory}.extract`;
      rmSync(extracted, { recursive: true, force: true });
      mkdirSync(extracted, { recursive: true });
      await new Bun.Archive(bytes).extract(extracted);
      const found = listFiles(extracted).find((path) => path.endsWith(`/${source.binary}`));
      if (found === undefined) throw new Error(`archiwum programu ripgrep dla celu ${target} nie zawiera pliku ${source.binary}`);
      writeFileSync(binary, readFileSync(join(extracted, found)));
      rmSync(extracted, { recursive: true, force: true });
    }
    chmodSync(binary, 0o755);
  }
  return [{ path: `bin/${source.binary}`, size: statSync(binary).size, sha256: sha256File(binary), source: binary }];
}

function stageData(spec: DataSpec): StagedFile[] {
  return bundledManifest()
    .assets.filter((asset) => spec.groups.includes(asset.group))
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
    manifestPath: join(REPOSITORY, "packages", "engine", "src", "tools", "native", "media", "assets", "manifest.json"),
    out: (line) => void lines.push(line),
  });
  if (failed > 0) throw new Error(`zasoby mediów są niezgodne z wykazem:\n${lines.join("\n")}`);
}

/** Interfejs opisuje komponent po zebraniu plików: wpis manifestu i pliki źródłowe wspólne oraz każdego celu. */
interface StagedComponent {
  readonly entry: ComponentEntry;
  readonly shared: readonly StagedFile[];
  readonly byTarget: ReadonlyMap<ComponentTarget, readonly StagedFile[]>;
}

/** Interfejs opisuje komponenty wybranych celów: wpisy manifestu i pliki źródłowe do osadzenia albo spakowania. */
interface StagedComponents {
  readonly manifest: ComponentManifest;
  readonly components: readonly StagedComponent[];
}

function previousManifest(): ComponentManifest | undefined {
  if (!existsSync(paths.manifest)) return undefined;
  try {
    return parseComponentManifest(JSON.parse(readFileSync(paths.manifest, "utf8")));
  } catch {
    return undefined;
  }
}

function productVersion(): string {
  return (JSON.parse(readFileSync(join(REPOSITORY, "package.json"), "utf8")) as { version: string }).version;
}

/** Funkcja wylicza wersję komponentu pobieranego: wersję produktu i skrót listy wszystkich jego plików, więc zmiana zawartości zmienia nazwę paczki. */
function contentVersion(shared: readonly ComponentFile[], targets: Readonly<Partial<Record<ComponentTarget, readonly ComponentFile[]>>>): string {
  const hash = createHash("sha256");
  for (const file of shared) hash.update(`shared ${file.path} ${file.size} ${file.sha256}\n`);
  for (const target of COMPONENT_TARGETS) for (const file of targets[target] ?? []) hash.update(`${target} ${file.path} ${file.size} ${file.sha256}\n`);
  return `${productVersion()}-${hash.digest("hex").slice(0, 8)}`;
}

function strip(files: readonly StagedFile[]): ComponentFile[] {
  return files.map(({ path, size, sha256 }) => ({ path, size, sha256 }));
}

/**
 * Buduje manifest komponentów dla wybranych celów. Wpisy celów, których nie dotyczy wywołanie, pozostają
 * takie, jakie zapisano w manifeście w repozytorium.
 *
 * @param targets Cele, dla których pliki są zbierane i liczone.
 * @returns Manifest oraz pliki źródłowe komponentów wybranych celów.
 */
async function stageComponents(targets: readonly ComponentTarget[]): Promise<StagedComponents> {
  await prepareMediaStore();
  const previous = previousManifest();
  const staged: StagedComponent[] = [];
  const keptTargets = (id: string): Partial<Record<ComponentTarget, readonly ComponentFile[]>> => ({ ...(previous?.components.find((entry) => entry.id === id)?.targets ?? {}) });

  for (const { id, purpose, spec } of EMBEDDED_SPECS) {
    const shared = await stagePackage(spec, targets[0] ?? "linux-x64");
    const version = installedPackage(spec.name).version;
    staged.push({ entry: { id, name: spec.name, version, kind: "package", delivery: "embedded", purpose, packages: packagesOf(spec), shared: strip(shared), targets: {} }, shared, byTarget: new Map() });
  }

  const natives = new Map<ComponentTarget, StagedFile[]>();
  const nativeTargets = keptTargets("natives");
  for (const target of COMPONENT_TARGETS) {
    if (!targets.includes(target)) continue;
    const files: StagedFile[] = [];
    for (const spec of NATIVE_SPECS) files.push(...(await stagePackage(spec, target)));
    natives.set(target, files);
    nativeTargets[target] = strip(files);
  }
  staged.push({
    entry: {
      id: "natives",
      name: "natives",
      version: contentVersion([], nativeTargets),
      kind: "package",
      delivery: "download",
      purpose: "biblioteki natywne dekodowania mediów (node-av), rozpoznawania mowy (sherpa-onnx) i obliczeń ONNX Runtime",
      packages: NATIVE_SPECS.flatMap((spec) => packagesOf(spec)),
      shared: [],
      targets: nativeTargets,
    },
    shared: [],
    byTarget: natives,
  });

  const tools = new Map<ComponentTarget, StagedFile[]>();
  const toolTargets = keptTargets("ripgrep");
  for (const target of COMPONENT_TARGETS) {
    if (!targets.includes(target)) continue;
    const files = await ripgrepFiles(target);
    tools.set(target, files);
    toolTargets[target] = strip(files);
  }
  staged.push({
    entry: { id: "ripgrep", name: "ripgrep", version: contentVersion([], toolTargets), kind: "package", delivery: "download", purpose: "wyszukiwanie w plikach (program rg)", packages: [{ name: "ripgrep", version: RIPGREP_VERSION }], shared: [], targets: toolTargets },
    shared: [],
    byTarget: tools,
  });

  for (const spec of DATA_SPECS) {
    const shared = stageData(spec);
    staged.push({
      entry: { id: spec.id, name: spec.id, version: contentVersion(strip(shared), {}), kind: "data", delivery: "download", purpose: spec.purpose, packages: [], shared: strip(shared), targets: {} },
      shared,
      byTarget: new Map(),
    });
  }
  return { manifest: { format: 2, components: staged.map((item) => item.entry) }, components: staged };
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
 * Zwraca ścieżki plików źródłowych komponentów osadzanych w pliku wykonywalnym celu.
 *
 * @param staged Zebrane komponenty.
 * @param target Cel komponentów.
 * @returns Mapa ścieżki pliku w katalogu komponentów na ścieżkę pliku źródłowego.
 */
function embeddedSources(staged: StagedComponents, target: ComponentTarget): Map<string, string> {
  const result = new Map<string, string>();
  for (const component of staged.components) {
    if (component.entry.delivery !== "embedded") continue;
    for (const file of [...component.shared, ...(component.byTarget.get(target) ?? [])]) result.set(file.path, file.source);
  }
  return result;
}

/**
 * Generuje punkt wejścia kompilacji, który osadza pliki komponentów osadzonych celu i uruchamia wymuszanie
 * komponentów przed właściwym punktem wejścia.
 *
 * @param target Cel komponentów.
 * @param sources Ścieżki plików źródłowych osadzanych w pliku wykonywalnym, według ścieżek w katalogu komponentów.
 * @param entry Ścieżka właściwego punktu wejścia względem korzenia repozytorium.
 * @param publicKey Klucz publiczny Danaco wpisywany do pliku wykonywalnego albo `undefined`, gdy plik ma używać wartości produktu w kodzie.
 * @returns Bezwzględna ścieżka wygenerowanego punktu wejścia.
 */
function writeEmbeddingEntry(target: ComponentTarget, sources: ReadonlyMap<string, string>, entry: string, publicKey?: string): string {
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
  const start = resolve(REPOSITORY, "packages", "engine", "src", "components", "startup.ts");
  const text = [
    `import { startWithComponents } from ${JSON.stringify(start)};`,
    ...imports,
    "",
    "const sources: Record<string, string> = {",
    ...mapping,
    "};",
    "",
    `await startWithComponents(sources, () => import(${JSON.stringify(resolve(REPOSITORY, entry))})${publicKey === undefined ? "" : `, ${JSON.stringify(publicKey)}`});`,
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
  const files = targets.map((target) => `${target}: ${staged.components.reduce((sum, item) => sum + (item.byTarget.get(target)?.length ?? 0) + item.shared.length, 0)} plików`);
  process.stdout.write(`manifest komponentów zapisano (${files.join("; ")})\n`);
  return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));

export { configurePaths, embeddedSources, manifestText, stageComponents, writeEmbeddingEntry, writeManifest };
export type { StagedComponent, StagedComponents, StagedFile };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
