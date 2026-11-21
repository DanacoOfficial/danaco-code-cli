// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/install.
// Odpowiedzialność: sprawdza obecność, rozmiar i sumę SHA-256 każdego pliku komponentu w katalogu komponentów
//   oraz przywraca brakujące albo uszkodzone pliki z zawartości osadzonej w pliku wykonywalnym. Zapis jest
//   atomowy: zawartość trafia do pliku tymczasowego, jej suma jest porównywana z manifestem, a dopiero
//   potem plik tymczasowy zastępuje plik docelowy. Moduł nie korzysta z sieci.
// Zależności: components/manifest, components/target oraz moduły node:fs, node:crypto i node:path.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { filesForTarget } from "./manifest.ts";
import type { ComponentManifest, TargetFile } from "./manifest.ts";
import type { ComponentTarget } from "./target.ts";

/** Typ opisuje przyczynę, dla której plik komponentu wymaga przywrócenia. */
type ComponentIssueReason = "missing" | "size" | "digest";

/** Interfejs opisuje plik komponentu, który wymaga przywrócenia, wraz z przyczyną. */
interface ComponentIssue {
  readonly item: TargetFile;
  readonly reason: ComponentIssueReason;
}

/** Interfejs opisuje wynik instalacji: liczbę sprawdzonych i przywróconych plików oraz ich łączny rozmiar. */
interface InstallReport {
  readonly checked: number;
  readonly restored: number;
  readonly restoredBytes: number;
}

/** Typ przypisuje ścieżce pliku w katalogu komponentów ścieżkę osadzonego pliku, z którego moduł odczytuje zawartość. */
type EmbeddedSources = Readonly<Record<string, string>>;

/** Interfejs opisuje opcje instalacji komponentów. */
interface InstallOptions {
  readonly manifest: ComponentManifest;
  readonly target: ComponentTarget;
  readonly directory: string;
  readonly sources: EmbeddedSources;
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

/** Stała określa, ile plików moduł sprawdza równolegle. */
const CHECK_CONCURRENCY = 8;

/** Stała określa rozmiar bloku, którym moduł czyta plik przy liczeniu sumy kontrolnej. */
const READ_BLOCK_BYTES = 4 * 1024 * 1024;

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

async function inspectFile(directory: string, item: TargetFile): Promise<ComponentIssue | undefined> {
  const path = join(directory, item.file.path);
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    return { item, reason: "missing" };
  }
  if (size !== item.file.size) return { item, reason: "size" };
  return (await fileSha256(path)) === item.file.sha256 ? undefined : { item, reason: "digest" };
}

/**
 * Sprawdza wszystkie pliki komponentów celu w katalogu komponentów.
 *
 * @param manifest Manifest komponentów.
 * @param target Cel komponentów.
 * @param directory Katalog komponentów produktu.
 * @returns Lista plików brakujących albo niezgodnych z manifestem; pusta lista oznacza komplet.
 */
async function inspectComponents(manifest: ComponentManifest, target: ComponentTarget, directory: string): Promise<ComponentIssue[]> {
  const items = filesForTarget(manifest, target);
  const issues: ComponentIssue[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++];
      if (item === undefined) return;
      const issue = await inspectFile(directory, item);
      if (issue !== undefined) issues.push(issue);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CHECK_CONCURRENCY, items.length) }, worker));
  return issues.sort((left, right) => left.item.file.path.localeCompare(right.item.file.path));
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

/**
 * Zapewnia komplet plików komponentów celu w katalogu komponentów: sprawdza pliki i przywraca brakujące
 * albo uszkodzone z zawartości osadzonej w pliku wykonywalnym.
 *
 * @param options Opcje instalacji.
 * @returns Raport z liczbą sprawdzonych i przywróconych plików.
 * @throws ComponentInstallError Gdy plik nie ma osadzonego źródła, zapis się nie powiedzie albo zawartość jest niezgodna z manifestem.
 */
async function ensureComponents(options: InstallOptions): Promise<InstallReport> {
  const { manifest, target, directory, sources } = options;
  const checked = filesForTarget(manifest, target).length;
  const issues = await inspectComponents(manifest, target, directory);
  if (issues.length === 0) return { checked, restored: 0, restoredBytes: 0 };
  const total = issues.reduce((sum, issue) => sum + issue.item.file.size, 0);
  options.log?.(`instalacja komponentów: ${issues.length} z ${checked} plików (${Math.ceil(total / 1_048_576)} MB) do katalogu ${directory}`);
  for (const issue of issues) {
    const source = sources[issue.item.file.path];
    if (source === undefined) {
      throw new ComponentInstallError(issue.item.component.name, issue.item.file.path, "plik wykonywalny nie zawiera osadzonej zawartości tego pliku");
    }
    await restoreFile(directory, issue.item, source);
  }
  options.log?.("instalacja komponentów zakończona");
  return { checked, restored: issues.length, restoredBytes: total };
}

export { ComponentInstallError, ensureComponents, fileSha256, inspectComponents };
export type { ComponentIssue, ComponentIssueReason, EmbeddedSources, InstallOptions, InstallReport };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
