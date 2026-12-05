// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/components/install.ts
// Responsibility:   sprawdza obecność, rozmiar i sumę SHA-256 każdego pliku komponentu w katalogu komponentów i przywraca brakujące albo uszkodzone pliki. Komponenty osadzone w pliku wykonywalnym są odtwarzane z jego zawartości. Komponenty pobierane są dociągane w paczkach z punktu dystrybucji: moduł pobiera podpisany wykaz, pobiera wyłącznie paczki potrzebne dla bieżącego celu, rozpakowuje je do katalogu tymczasowego, sprawdza każdy plik z manifestem i dopiero wtedy zastępuje pliki docelowe, każdy jedną operacją zmiany nazwy. Plik niekompletny nigdy nie trafia do katalogu komponentów.
// Dependencies:     components/archive, components/distribution, components/manifest, components/transfer oraz moduły node:crypto, node:fs, node:fs/promises i node:path.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { extractArchive } from "./archive.ts";
import { resolveUserCredential } from "../auth/user-credential.ts";
import { readSectorKeys } from "@danaco-code-cli/sdk/keys.ts";
import { DistributionError, DistributionUnconfiguredError, PRODUCT_VERSION, fetchCatalog, packageUrl, resolveDistribution } from "./distribution.ts";
import type { Catalog, FetchFunction } from "./distribution.ts";
import { downloadUnits, filesForTarget } from "./manifest.ts";
import type { ArchiveUnit, ComponentManifest, TargetFile } from "./manifest.ts";
import type { ComponentTarget } from "./target.ts";
import { downloadArchive } from "./transfer.ts";
import type { TransferProgress } from "./transfer.ts";

/** Typ opisuje przyczynę, dla której plik komponentu wymaga przywrócenia. */
type ComponentIssueReason = "missing" | "size" | "digest";

/** Interfejs opisuje plik komponentu, który wymaga przywrócenia, wraz z przyczyną. */
interface ComponentIssue {
  readonly item: TargetFile;
  readonly reason: ComponentIssueReason;
}

/** Interfejs opisuje wynik instalacji: liczbę sprawdzonych plików, odtworzonych z pliku wykonywalnego i pobranych w paczkach. */
interface InstallReport {
  readonly checked: number;
  readonly restored: number;
  readonly restoredBytes: number;
  readonly downloadedArchives: number;
  readonly downloadedBytes: number;
}

/** Typ przypisuje ścieżce pliku w katalogu komponentów ścieżkę osadzonego pliku, z którego moduł odczytuje zawartość. */
type EmbeddedSources = Readonly<Record<string, string>>;

/** Interfejs opisuje opcje instalacji komponentów. */
interface InstallOptions {
  readonly manifest: ComponentManifest;
  readonly target: ComponentTarget;
  readonly directory: string;
  readonly sources: EmbeddedSources;
  readonly env?: EnvSource;
  readonly publicKey?: string;
  readonly token?: string;
  readonly fetcher?: FetchFunction;
  readonly retries?: number;
  readonly retryDelayMs?: number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly log?: (line: string) => void;
}

/** Klasa zgłasza błąd instalacji z nazwą komponentu, ścieżką pliku i przyczyną. */
class ComponentInstallError extends Error {
  readonly component: string;
  readonly path: string;
  readonly reason: string;

  constructor(component: string, path: string, reason: string, options?: ErrorOptions) {
    super(`komponent „${component}”, plik ${path}: ${reason}`, options);
    this.name = "ComponentInstallError";
    this.component = component;
    this.path = path;
    this.reason = reason;
  }
}

/** Klasa zgłasza brak kompletu komponentów, których nie dało się dociągnąć, wraz z ich listą i przyczyną. */
class ComponentsUnavailableError extends Error {
  readonly components: readonly string[];
  readonly reason: string;

  constructor(components: readonly string[], reason: string, options?: ErrorOptions) {
    super(`${reason}; brakujące komponenty: ${components.join(", ")}`, options);
    this.name = "ComponentsUnavailableError";
    this.components = components;
    this.reason = reason;
  }
}

/** Stała określa, ile plików moduł sprawdza równolegle. */
const CHECK_CONCURRENCY = 8;

/** Stała określa rozmiar bloku, którym moduł czyta plik przy liczeniu sumy kontrolnej. */
const READ_BLOCK_BYTES = 4 * 1024 * 1024;

/** Stała zawiera nazwę katalogu tymczasowego rozpakowywania paczek w katalogu komponentów. */
const STAGING_DIRECTORY = ".staging";

/** Stała zawiera nazwę katalogu pobranych archiwów w katalogu komponentów. */
const DOWNLOAD_DIRECTORY = ".downloads";

/** Stała zawiera nazwę pliku z zapisem plików, których sumy zostały już sprawdzone w całości. */
const VERIFIED_FILE = ".verified.json";

/** Interfejs opisuje zapis sprawdzonego pliku: rozmiar i czas ostatniej zmiany. */
interface VerifiedStamp {
  readonly size: number;
  readonly mtimeMs: number;
}

type VerifiedMap = Readonly<Record<string, VerifiedStamp>>;

/**
 * Oblicza sumę SHA-256 pliku, czytając go strumieniowo.
 *
 * @param path Bezwzględna ścieżka pliku.
 * @returns Suma SHA-256 w zapisie szesnastkowym.
 */
async function fileSha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { highWaterMark: READ_BLOCK_BYTES })) hash.update(chunk as Uint8Array);
  return hash.digest("hex");
}

async function readVerified(directory: string): Promise<VerifiedMap> {
  try {
    const parsed = JSON.parse(await readFile(join(directory, VERIFIED_FILE), "utf8")) as { files?: VerifiedMap };
    return parsed.files ?? {};
  } catch {
    return {};
  }
}

async function inspectFile(directory: string, item: TargetFile, verified: VerifiedMap): Promise<ComponentIssue | undefined> {
  const path = join(directory, item.file.path);
  let info;
  try {
    info = await stat(path);
  } catch {
    return { item, reason: "missing" };
  }
  if (info.size !== item.file.size) return { item, reason: "size" };
  const known = verified[item.file.path];
  if (known !== undefined && known.size === info.size && known.mtimeMs === info.mtimeMs) return undefined;
  return (await fileSha256(path)) === item.file.sha256 ? undefined : { item, reason: "digest" };
}

/**
 * Sprawdza wszystkie pliki komponentów celu w katalogu komponentów. Plik, którego rozmiar i czas zmiany zgadzają się
 * z zapisem poprzedniego pełnego sprawdzenia, nie jest liczony ponownie; każda zmiana pliku wymusza liczenie sumy.
 *
 * @param manifest Manifest komponentów.
 * @param target Cel komponentów.
 * @param directory Katalog komponentów produktu.
 * @returns Lista plików brakujących albo niezgodnych z manifestem; pusta lista oznacza komplet.
 */
async function inspectComponents(manifest: ComponentManifest, target: ComponentTarget, directory: string): Promise<ComponentIssue[]> {
  const items = filesForTarget(manifest, target);
  const verified = await readVerified(directory);
  const issues: ComponentIssue[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++];
      if (item === undefined) return;
      const issue = await inspectFile(directory, item, verified);
      if (issue !== undefined) issues.push(issue);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CHECK_CONCURRENCY, items.length) }, worker));
  return issues.sort((left, right) => left.item.file.path.localeCompare(right.item.file.path));
}

async function writeVerified(manifest: ComponentManifest, target: ComponentTarget, directory: string): Promise<void> {
  const files: Record<string, VerifiedStamp> = {};
  for (const item of filesForTarget(manifest, target)) {
    const info = await stat(join(directory, item.file.path));
    files[item.file.path] = { size: info.size, mtimeMs: info.mtimeMs };
  }
  const temporary = join(directory, `${VERIFIED_FILE}.${randomUUID()}.part`);
  await writeFile(temporary, JSON.stringify({ files }));
  await rename(temporary, join(directory, VERIFIED_FILE));
}

/**
 * Zapisuje jeden plik komponentu z zawartości osadzonej, atomowo i z kontrolą sumy SHA-256.
 *
 * @param directory Katalog komponentów produktu.
 * @param item Plik komponentu z manifestu.
 * @param source Ścieżka osadzonego pliku, z którego pochodzi zawartość.
 * @throws ComponentInstallError Gdy zapis się nie powiedzie albo suma zapisanej zawartości różni się od manifestu.
 */
async function restoreFile(directory: string, item: TargetFile, source: string): Promise<void> {
  const destination = join(directory, item.file.path);
  const temporary = `${destination}.${randomUUID()}.part`;
  const fail = (reason: string, cause?: unknown): ComponentInstallError =>
    new ComponentInstallError(item.component.name, item.file.path, reason, cause === undefined ? undefined : { cause });
  try {
    await mkdir(dirname(destination), { recursive: true });
    const hash = createHash("sha256");
    let written = 0;
    const writer = Bun.file(temporary).writer();
    for await (const chunk of Bun.file(source).stream()) {
      hash.update(chunk);
      written += chunk.byteLength;
      writer.write(chunk);
    }
    await writer.end();
    if (written !== item.file.size) throw fail(`osadzona zawartość ma rozmiar ${written} zamiast ${item.file.size}`);
    if (hash.digest("hex") !== item.file.sha256) throw fail("suma SHA-256 osadzonej zawartości różni się od manifestu");
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    if (error instanceof ComponentInstallError) throw error;
    throw fail(`zapis nie powiódł się: ${error instanceof Error ? error.message : String(error)}`, error);
  }
}

function unitsWithIssues(manifest: ComponentManifest, target: ComponentTarget, issues: readonly ComponentIssue[]): ArchiveUnit[] {
  const broken = new Set(issues.map((issue) => issue.item.file.path));
  return downloadUnits(manifest, target).filter((unit) => unit.files.some((file) => broken.has(file.path)));
}

function progressLine(progress: TransferProgress): string {
  const percent = progress.total === 0 ? 100 : Math.floor((progress.received * 100) / progress.total);
  return `pobieranie ${progress.name}: ${Math.ceil(progress.received / 1_048_576)} z ${Math.ceil(progress.total / 1_048_576)} MB (${percent}%)`;
}

/**
 * Instaluje jedną paczkę: rozpakowuje ją do katalogu tymczasowego, sprawdza pliki z manifestem i zastępuje pliki
 * docelowe jedną operacją zmiany nazwy na plik.
 */
async function installUnit(unit: ArchiveUnit, archive: string, directory: string): Promise<void> {
  const staging = join(directory, STAGING_DIRECTORY, `${unit.component.id}-${randomUUID()}`);
  try {
    await extractArchive(archive, unit.files, staging);
    for (const file of unit.files) {
      const destination = join(directory, file.path);
      await mkdir(dirname(destination), { recursive: true });
      await rename(join(staging, file.path), destination);
    }
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Wyznacza klucz dostępu konta Danaco, którym Code CLI uwierzytelnia się wobec punktu dystrybucji: klucz podany
 * w opcjach albo klucz z istniejących źródeł (zmienna DANACO_CODE_CLI_ACCESS_KEY, plik, magazyn kluczy).
 */
async function accessToken(options: InstallOptions): Promise<string | undefined> {
  if (options.token !== undefined) return options.token;
  const env = options.env ?? processEnvironment();
  const credential = await resolveUserCredential(env).catch(() => null);
  return credential === null ? undefined : credential.getToken();
}

async function catalogFor(options: InstallOptions, components: readonly string[]): Promise<{ catalog: Catalog; base: string; token: string }> {
  const config = resolveDistribution(options.env, options.publicKey);
  if (config.url === undefined || config.publicKey === undefined) throw new ComponentsUnavailableError(components, new DistributionUnconfiguredError(config.missing).message);
  const token = await accessToken(options);
  if (token === undefined) throw new ComponentsUnavailableError(components, "brak klucza dostępu konta Danaco, którego wymaga punkt dystrybucji komponentów; należy zalogować się albo ustawić zmienną DANACO_CODE_CLI_ACCESS_KEY");
  try {
    return { catalog: await fetchCatalog(config.url, options.target, PRODUCT_VERSION, token, config.publicKey, options.fetcher), base: config.url, token };
  } catch (error) {
    if (error instanceof DistributionError) throw new ComponentsUnavailableError(components, error.message, { cause: error });
    throw error;
  }
}

/**
 * Dociąga paczki komponentów pobieranych: pobiera i sprawdza wykaz, a następnie każdą potrzebną paczkę.
 *
 * @returns Liczba pobranych paczek i ich łączny rozmiar w bajtach.
 */
async function installDownloads(options: InstallOptions, units: readonly ArchiveUnit[]): Promise<{ archives: number; bytes: number }> {
  const names = [...new Set(units.map((unit) => unit.component.id))];
  const { catalog, base, token } = await catalogFor(options, names);
  const downloads = join(options.directory, DOWNLOAD_DIRECTORY);
  let bytes = 0;
  for (const unit of units) {
    const entry = catalog.packages.find((item) => item.id === unit.archive.replace(/\.tar\.gz$/, "") && item.component === unit.component.id && item.scope === unit.scope && item.version === unit.component.version);
    if (entry === undefined) throw new ComponentsUnavailableError([unit.component.id], `wykaz punktu dystrybucji nie zawiera paczki ${unit.archive}`);
    const archive = join(downloads, unit.archive);
    options.log?.(`instalacja komponentu ${unit.component.id} (${unit.component.purpose}): paczka ${unit.archive}, ${Math.ceil(entry.size / 1_048_576)} MB`);
    try {
      await downloadArchive({
        url: packageUrl(base, entry),
        destination: archive,
        name: unit.archive,
        size: entry.size,
        sha256: entry.sha256,
        headers: { Authorization: `Bearer ${token}` },
        ...(options.fetcher === undefined ? {} : { fetcher: options.fetcher }),
        ...(options.retries === undefined ? {} : { retries: options.retries }),
        ...(options.retryDelayMs === undefined ? {} : { retryDelayMs: options.retryDelayMs }),
        ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
        onProgress: (progress) => options.log?.(progressLine(progress)),
      });
      await installUnit(unit, archive, options.directory);
    } catch (error) {
      if (error instanceof ComponentsUnavailableError) throw error;
      throw new ComponentsUnavailableError([unit.component.id], `instalacja paczki ${unit.archive} nie powiodła się: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    await rm(archive, { force: true }).catch(() => undefined);
    bytes += entry.size;
  }
  return { archives: units.length, bytes };
}

/**
 * Zapewnia komplet plików komponentów celu w katalogu komponentów: sprawdza pliki, odtwarza brakujące albo uszkodzone
 * komponenty osadzone z zawartości pliku wykonywalnego i dociąga brakujące albo uszkodzone komponenty pobierane.
 *
 * @param options Opcje instalacji.
 * @returns Raport z liczbą sprawdzonych, odtworzonych i pobranych plików.
 * @throws ComponentInstallError Gdy plik komponentu osadzonego nie ma źródła albo zapis się nie powiedzie.
 * @throws ComponentsUnavailableError Gdy komponentów pobieranych nie da się dociągnąć.
 */
async function ensureComponents(options: InstallOptions): Promise<InstallReport> {
  const { manifest, target, directory, sources } = options;
  const checked = filesForTarget(manifest, target).length;
  await rm(join(directory, STAGING_DIRECTORY), { recursive: true, force: true }).catch(() => undefined);
  const issues = await inspectComponents(manifest, target, directory);
  if (issues.length === 0) return { checked, restored: 0, restoredBytes: 0, downloadedArchives: 0, downloadedBytes: 0 };
  const embedded = issues.filter((issue) => issue.item.component.delivery === "embedded");
  const restoredBytes = embedded.reduce((sum, issue) => sum + issue.item.file.size, 0);
  if (embedded.length > 0) {
    options.log?.(`instalacja komponentów osadzonych: ${embedded.length} z ${checked} plików (${Math.ceil(restoredBytes / 1_048_576)} MB) do katalogu ${directory}`);
    for (const issue of embedded) {
      const source = sources[issue.item.file.path];
      if (source === undefined) throw new ComponentInstallError(issue.item.component.name, issue.item.file.path, "plik wykonywalny nie zawiera osadzonej zawartości tego pliku");
      await restoreFile(directory, issue.item, source);
    }
  }
  const units = unitsWithIssues(manifest, target, issues);
  const downloaded = units.length > 0 ? await installDownloads(options, units) : { archives: 0, bytes: 0 };
  await rm(join(directory, STAGING_DIRECTORY), { recursive: true, force: true }).catch(() => undefined);
  const remaining = await inspectComponents(manifest, target, directory);
  if (remaining.length > 0) {
    const names = [...new Set(remaining.map((issue) => issue.item.component.id))];
    throw new ComponentsUnavailableError(names, `po instalacji brakuje plików komponentów (na przykład ${remaining[0]?.item.file.path ?? ""})`);
  }
  await writeVerified(manifest, target, directory);
  options.log?.("instalacja komponentów zakończona");
  return { checked, restored: embedded.length, restoredBytes, downloadedArchives: downloaded.archives, downloadedBytes: downloaded.bytes };
}

export { ComponentInstallError, ComponentsUnavailableError, DOWNLOAD_DIRECTORY, STAGING_DIRECTORY, VERIFIED_FILE, ensureComponents, fileSha256, inspectComponents };
export type { ComponentIssue, ComponentIssueReason, EmbeddedSources, InstallOptions, InstallReport };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
