// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: resources (sektor core Danaco Code).
// Odpowiedzialność: moduł udostępnia jeden loader zasobów tekstowych i binarnych Code CLI, takich
//   jak prompty, skille, przewodniki, wykazy i dane katalogów. Zasób jest identyfikowany ścieżką
//   logiczną niezależną od położenia plików na dysku. Loader sprawdza najpierw zmianę operatora
//   w katalogu konfiguracji właściwym dla systemu operacyjnego, a następnie kopię wbudowaną
//   w plik wykonywalny, dzięki czemu Code CLI działa na hoście bez repozytorium źródłowego.
// Zależności: moduł `platform` z sektora konfiguracji, moduł `node:fs` oraz wygenerowany moduł
//   `embedded-resources` zawierający kopie wbudowane.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { configHome } from "../config/platform.ts";
import type { PlatformInput } from "../config/platform.ts";
import { EMBEDDED_BINARY_RESOURCES, EMBEDDED_TEXT_RESOURCES } from "../generated/embedded-resources.ts";

/** Nazwa podkatalogu katalogu konfiguracji, w którym operator umieszcza zmiany zasobów. */
const OVERRIDE_DIRECTORY = "resources";

/** Źródło, z którego loader odczytał zasób: zmiana operatora albo kopia wbudowana. */
type ResourceSource = "operator" | "embedded";

/** Opcje wyboru katalogu konfiguracji używanego do odnalezienia zmian operatora. */
type ResourceOptions = PlatformInput;

/** Wynik odczytu zasobu tekstowego wraz ze wskazaniem źródła. */
interface TextResource {
  readonly text: string;
  readonly source: ResourceSource;
}

/** Wynik odczytu zasobu binarnego wraz ze wskazaniem źródła. */
interface BinaryResource {
  readonly bytes: Uint8Array;
  readonly source: ResourceSource;
}

/**
 * Błąd loadera zasobów. Pole `logicalPath` zawiera ścieżkę logiczną, której dotyczy błąd,
 * a pole `reason` rozróżnia nieprawidłową ścieżkę od zasobu, którego nie znaleziono.
 */
class ResourceError extends Error {
  readonly logicalPath: string;
  readonly reason: "invalid-path" | "not-found";

  constructor(reason: "invalid-path" | "not-found", logicalPath: string) {
    super(
      reason === "invalid-path"
        ? `Nieprawidłowa ścieżka logiczna zasobu: ${logicalPath}.`
        : `Nie znaleziono zasobu: ${logicalPath}.`,
    );
    this.name = "ResourceError";
    this.logicalPath = logicalPath;
    this.reason = reason;
  }
}

/**
 * Sprawdza ścieżkę logiczną i rozbija ją na segmenty. Ścieżka logiczna składa się z niepustych
 * segmentów rozdzielonych ukośnikiem, nie jest bezwzględna i nie zawiera segmentów `.` ani `..`.
 *
 * @param logicalPath Ścieżka logiczna zasobu.
 * @returns Segmenty ścieżki logicznej.
 * @throws ResourceError, gdy ścieżka narusza powyższe reguły.
 */
function segmentsOf(logicalPath: string): string[] {
  const segments = logicalPath.split("/");
  const valid =
    logicalPath !== "" &&
    !logicalPath.includes("\\") &&
    !logicalPath.includes("\0") &&
    segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
  if (!valid) throw new ResourceError("invalid-path", logicalPath);
  return segments;
}

/**
 * Wyznacza katalog, w którym operator umieszcza zmiany zasobów, w katalogu konfiguracji właściwym
 * dla systemu operacyjnego.
 *
 * @param options Opcje wyboru platformy, środowiska i katalogu domowego.
 * @returns Bezwzględna ścieżka katalogu zmian operatora.
 */
function resourceOverrideDirectory(options: ResourceOptions = {}): string {
  return join(configHome(options), OVERRIDE_DIRECTORY);
}

/**
 * Odczytuje bajty zmiany operatora dla podanych segmentów albo zwraca wartość pustą, gdy plik
 * zmiany nie istnieje lub nie jest czytelny.
 */
function readOverride(segments: readonly string[], options: ResourceOptions): Buffer | null {
  try {
    return readFileSync(join(resourceOverrideDirectory(options), ...segments));
  } catch {
    return null;
  }
}

/** Dekoduje zasób binarny zapisany w kopii wbudowanej w postaci base64. */
function decodeBase64(content: string): Uint8Array {
  return new Uint8Array(Buffer.from(content, "base64"));
}

/**
 * Odczytuje zasób tekstowy z zachowaniem kolejności źródeł: zmiana operatora, kopia wbudowana.
 *
 * @param logicalPath Ścieżka logiczna zasobu.
 * @param options Opcje wyboru katalogu konfiguracji.
 * @returns Treść zasobu wraz ze źródłem albo wartość pusta, gdy zasobu brak w obu źródłach.
 * @throws ResourceError, gdy ścieżka logiczna jest nieprawidłowa.
 */
function findTextResource(logicalPath: string, options: ResourceOptions = {}): TextResource | null {
  const segments = segmentsOf(logicalPath);
  const override = readOverride(segments, options);
  if (override !== null) return { text: override.toString("utf8"), source: "operator" };
  const embedded = EMBEDDED_TEXT_RESOURCES[logicalPath];
  if (embedded !== undefined) return { text: embedded, source: "embedded" };
  const binary = EMBEDDED_BINARY_RESOURCES[logicalPath];
  if (binary !== undefined) return { text: Buffer.from(binary, "base64").toString("utf8"), source: "embedded" };
  return null;
}

/**
 * Odczytuje zasób binarny z zachowaniem kolejności źródeł: zmiana operatora, kopia wbudowana.
 *
 * @param logicalPath Ścieżka logiczna zasobu.
 * @param options Opcje wyboru katalogu konfiguracji.
 * @returns Bajty zasobu wraz ze źródłem albo wartość pusta, gdy zasobu brak w obu źródłach.
 * @throws ResourceError, gdy ścieżka logiczna jest nieprawidłowa.
 */
function findBinaryResource(logicalPath: string, options: ResourceOptions = {}): BinaryResource | null {
  const segments = segmentsOf(logicalPath);
  const override = readOverride(segments, options);
  if (override !== null) return { bytes: new Uint8Array(override), source: "operator" };
  const binary = EMBEDDED_BINARY_RESOURCES[logicalPath];
  if (binary !== undefined) return { bytes: decodeBase64(binary), source: "embedded" };
  const text = EMBEDDED_TEXT_RESOURCES[logicalPath];
  if (text !== undefined) return { bytes: new TextEncoder().encode(text), source: "embedded" };
  return null;
}

/**
 * Odczytuje zasób tekstowy według ścieżki logicznej. Zmiana operatora ma pierwszeństwo przed
 * kopią wbudowaną.
 *
 * @param logicalPath Ścieżka logiczna zasobu, względna wobec katalogu źródeł Code CLI.
 * @param options Opcje wyboru katalogu konfiguracji.
 * @returns Treść zasobu zakodowana w UTF-8.
 * @throws ResourceError, gdy ścieżka jest nieprawidłowa albo zasobu nie znaleziono.
 */
function readResource(logicalPath: string, options: ResourceOptions = {}): string {
  const found = findTextResource(logicalPath, options);
  if (found === null) throw new ResourceError("not-found", logicalPath);
  return found.text;
}

/**
 * Odczytuje zasób tekstowy według ścieżki logicznej i zwraca wartość pustą, gdy zasobu nie ma.
 *
 * @param logicalPath Ścieżka logiczna zasobu.
 * @param options Opcje wyboru katalogu konfiguracji.
 * @returns Treść zasobu albo wartość pusta.
 * @throws ResourceError, gdy ścieżka logiczna jest nieprawidłowa.
 */
function tryReadResource(logicalPath: string, options: ResourceOptions = {}): string | null {
  return findTextResource(logicalPath, options)?.text ?? null;
}

/**
 * Odczytuje zasób binarny według ścieżki logicznej. Zmiana operatora ma pierwszeństwo przed
 * kopią wbudowaną.
 *
 * @param logicalPath Ścieżka logiczna zasobu.
 * @param options Opcje wyboru katalogu konfiguracji.
 * @returns Bajty zasobu.
 * @throws ResourceError, gdy ścieżka jest nieprawidłowa albo zasobu nie znaleziono.
 */
function readResourceBytes(logicalPath: string, options: ResourceOptions = {}): Uint8Array {
  const found = findBinaryResource(logicalPath, options);
  if (found === null) throw new ResourceError("not-found", logicalPath);
  return found.bytes;
}

/**
 * Wskazuje źródło, z którego zostałby odczytany zasób.
 *
 * @param logicalPath Ścieżka logiczna zasobu.
 * @param options Opcje wyboru katalogu konfiguracji.
 * @returns Źródło zasobu albo wartość pusta, gdy zasobu brak w obu źródłach.
 * @throws ResourceError, gdy ścieżka logiczna jest nieprawidłowa.
 */
function resourceSource(logicalPath: string, options: ResourceOptions = {}): ResourceSource | null {
  return findTextResource(logicalPath, options)?.source ?? null;
}

/**
 * Sprawdza, czy zasób istnieje w zmianach operatora albo w kopii wbudowanej.
 *
 * @param logicalPath Ścieżka logiczna zasobu.
 * @param options Opcje wyboru katalogu konfiguracji.
 * @returns Wartość logiczna „prawda”, gdy zasób można odczytać.
 * @throws ResourceError, gdy ścieżka logiczna jest nieprawidłowa.
 */
function hasResource(logicalPath: string, options: ResourceOptions = {}): boolean {
  return resourceSource(logicalPath, options) !== null;
}

/**
 * Wylicza ścieżki logiczne zasobów wbudowanych zawartych w podanym przedrostku katalogowym.
 * Wynik jest posortowany leksykograficznie. Zmiany operatora nie powiększają wykazu, gdyż
 * zmieniają treść zasobów już istniejących.
 *
 * @param prefix Przedrostek katalogowy zakończony ukośnikiem albo pusty, aby wyliczyć wszystkie zasoby.
 * @returns Posortowana lista ścieżek logicznych.
 */
function listResources(prefix = ""): string[] {
  const all = [...Object.keys(EMBEDDED_TEXT_RESOURCES), ...Object.keys(EMBEDDED_BINARY_RESOURCES)];
  return all.filter((path) => path.startsWith(prefix)).sort();
}

export {
  OVERRIDE_DIRECTORY,
  ResourceError,
  findBinaryResource,
  findTextResource,
  hasResource,
  listResources,
  readResource,
  readResourceBytes,
  resourceOverrideDirectory,
  resourceSource,
  tryReadResource,
};
export type { BinaryResource, ResourceOptions, ResourceSource, TextResource };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
