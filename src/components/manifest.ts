// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/manifest.
// Odpowiedzialność: opisuje manifest komponentów Code CLI, czyli wykaz bibliotek natywnych i plików danych
//   wymaganych do pełnego działania produktu, wraz z rozmiarem i sumą SHA-256 każdego pliku dla każdego celu.
//   Moduł waliduje strukturę manifestu i wybiera pliki przypisane do jednego celu.
// Zależności: components/target.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { isAbsolute, normalize } from "node:path";
import { isComponentTarget } from "./target.ts";
import type { ComponentTarget } from "./target.ts";

/** Interfejs opisuje jeden plik komponentu: ścieżkę względną w katalogu komponentów, rozmiar i sumę SHA-256. */
interface ComponentFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

/** Interfejs opisuje pakiet biblioteki, z którego pochodzą pliki komponentu. */
interface ComponentPackage {
  readonly name: string;
  readonly version: string;
}

/** Interfejs opisuje komponent: nazwę, wersję, rodzaj, pakiety źródłowe i pliki przypisane do każdego celu. */
interface ComponentEntry {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly kind: "package" | "data";
  readonly packages: readonly ComponentPackage[];
  readonly targets: Readonly<Partial<Record<ComponentTarget, readonly ComponentFile[]>>>;
}

/** Interfejs opisuje cały manifest komponentów. */
interface ComponentManifest {
  readonly format: 1;
  readonly components: readonly ComponentEntry[];
}

/** Interfejs opisuje plik komponentu przypisany do celu wraz z komponentem, do którego należy. */
interface TargetFile {
  readonly component: ComponentEntry;
  readonly file: ComponentFile;
}

/** Klasa zgłasza błąd budowy manifestu komponentów. */
class ComponentManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComponentManifestError";
  }
}

function record(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ComponentManifestError(`pole ${context} musi być obiektem`);
  }
  return value as Record<string, unknown>;
}

function text(source: Record<string, unknown>, key: string, context: string): string {
  const value = source[key];
  if (typeof value !== "string" || value === "") {
    throw new ComponentManifestError(`pole ${key} w ${context} musi być niepustym napisem`);
  }
  return value;
}

/**
 * Sprawdza, czy ścieżka pliku komponentu jest względna i nie wychodzi poza katalog komponentów.
 *
 * @param path Sprawdzana ścieżka z separatorami ukośnikowymi.
 * @returns Prawda, gdy ścieżka wskazuje położenie wewnątrz katalogu komponentów.
 */
function isSafeComponentPath(path: string): boolean {
  if (path === "" || isAbsolute(path) || path.includes("\\") || path.includes("\u0000") || /^[A-Za-z]:/.test(path)) return false;
  const normalized = normalize(path);
  return normalized === path && normalized !== ".." && !normalized.startsWith("../");
}

function parseFile(value: unknown, context: string): ComponentFile {
  const source = record(value, context);
  const path = text(source, "path", context);
  if (!isSafeComponentPath(path)) throw new ComponentManifestError(`ścieżka ${path} w ${context} jest niedozwolona`);
  const size = source["size"];
  if (typeof size !== "number" || !Number.isInteger(size) || size < 0) {
    throw new ComponentManifestError(`pole size w ${context} musi być nieujemną liczbą całkowitą`);
  }
  const sha256 = text(source, "sha256", context);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new ComponentManifestError(`pole sha256 w ${context} musi być sumą szesnastkową o długości 64 znaków`);
  return { path, size, sha256 };
}

function parsePackage(value: unknown, context: string): ComponentPackage {
  const source = record(value, context);
  return { name: text(source, "name", context), version: text(source, "version", context) };
}

function parseEntry(value: unknown, index: number): ComponentEntry {
  const context = `components[${index}]`;
  const source = record(value, context);
  const kind = text(source, "kind", context);
  if (kind !== "package" && kind !== "data") throw new ComponentManifestError(`pole kind w ${context} musi mieć wartość package albo data`);
  const packages = source["packages"];
  if (!Array.isArray(packages)) throw new ComponentManifestError(`pole packages w ${context} musi być tablicą`);
  const targets: Partial<Record<ComponentTarget, readonly ComponentFile[]>> = {};
  for (const [target, files] of Object.entries(record(source["targets"], `${context}.targets`))) {
    if (!isComponentTarget(target)) throw new ComponentManifestError(`cel ${target} w ${context} nie jest obsługiwany`);
    if (!Array.isArray(files) || files.length === 0) throw new ComponentManifestError(`lista plików celu ${target} w ${context} musi być niepustą tablicą`);
    targets[target] = files.map((file, position) => parseFile(file, `${context}.targets.${target}[${position}]`));
  }
  return {
    id: text(source, "id", context),
    name: text(source, "name", context),
    version: text(source, "version", context),
    kind,
    packages: packages.map((item, position) => parsePackage(item, `${context}.packages[${position}]`)),
    targets,
  };
}

/**
 * Waliduje nieznaną strukturę i zwraca ją jako manifest komponentów.
 *
 * @param value Zdeserializowana struktura manifestu.
 * @returns Zweryfikowany manifest.
 * @throws ComponentManifestError Gdy struktura narusza format manifestu albo identyfikator komponentu się powtarza.
 */
function parseComponentManifest(value: unknown): ComponentManifest {
  const source = record(value, "manifest");
  if (source["format"] !== 1) throw new ComponentManifestError("pole format manifestu musi mieć wartość 1");
  const entries = source["components"];
  if (!Array.isArray(entries) || entries.length === 0) throw new ComponentManifestError("manifest musi zawierać niepustą listę components");
  const components = entries.map((entry, index) => parseEntry(entry, index));
  const seen = new Set<string>();
  for (const component of components) {
    if (seen.has(component.id)) throw new ComponentManifestError(`identyfikator komponentu ${component.id} się powtarza`);
    seen.add(component.id);
  }
  return { format: 1, components };
}

/**
 * Wybiera z manifestu pliki przypisane do celu.
 *
 * @param manifest Manifest komponentów.
 * @param target Cel komponentów.
 * @returns Lista plików celu wraz z komponentami, do których należą; komponent bez plików celu jest pomijany.
 */
function filesForTarget(manifest: ComponentManifest, target: ComponentTarget): TargetFile[] {
  const result: TargetFile[] = [];
  for (const component of manifest.components) {
    for (const file of component.targets[target] ?? []) result.push({ component, file });
  }
  return result;
}

export { ComponentManifestError, filesForTarget, isSafeComponentPath, parseComponentManifest };
export type { ComponentEntry, ComponentFile, ComponentManifest, ComponentPackage, TargetFile };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
