// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł odczytu pliku ustawień. Odpowiada za wczytanie konfiguracji z katalogu `.danaco`
// (plik `danaco.settings.json`) i złożenie jej ze zmiennymi środowiska tak, aby zmienna
// środowiska miała pierwszeństwo przed wartością z pliku.

import { headName, memberName } from "./group.ts";
import type { EnvSource } from "./env.ts";

// --- Nazwy katalogu i pliku ustawień oraz sposób czytania pliku ---
/** Nazwa katalogu, w którym silnik szuka swoich plików, odpowiednik `.claude` pierwowzoru. */
const SETTINGS_DIRECTORY = ".danaco";

/** Nazwa pliku ustawień wewnątrz katalogu `.danaco`. */
const SETTINGS_FILE = "danaco.settings.json";

/**
 * Funkcja czytająca plik tekstowy. Zwraca treść pliku albo `undefined`, gdy pliku nie ma lub nie
 * da się go odczytać. Wstrzyknięcie czytnika pozwala testować moduł bez dostępu do dysku.
 */
type FileReader = (path: string) => string | undefined;

// --- Rozwijanie zagnieżdżonej mapy ustawień do płaskich nazw zmiennych ---
/** Zamienia wartość skalarną lub listę na tekst w postaci przyjmowanej przez odczyt grup. */
function asText(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return value.map((item) => String(item)).join(",");
  if (typeof value === "object") return undefined;
  return String(value);
}

/**
 * Rozwija jeden wpis mapy ustawień do płaskich nazw zmiennych. Klucz zaczynający się od
 * przedrostka `DANACO_` jest nazwą pełną i trafia bez zmian; obiekt zagnieżdżony jest grupą, a
 * jego pola stają się zmiennymi `DANACO_<GRUPA>_<NAZWA>` wraz z nazwą główną grupy.
 */
function expandEntry(key: string, value: unknown, into: Record<string, string>): void {
  if (key.startsWith("DANACO_")) {
    const text = asText(value);
    if (text !== undefined) into[key] = text;
    return;
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    into[headName(key)] = "1";
    for (const [member, inner] of Object.entries(value as Record<string, unknown>)) {
      const text = asText(inner);
      if (text !== undefined) into[memberName(key, member)] = text;
    }
    return;
  }
  const text = asText(value);
  if (text !== undefined) into[headName(key)] = text;
}

/** Rozwija całą mapę ustawień do płaskiego zbioru nazw zmiennych i ich wartości tekstowych. */
function flattenSettings(settings: Record<string, unknown>): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings)) expandEntry(key, value, flat);
  return flat;
}

// --- Odszukanie plików ustawień w drzewie katalogów i w katalogu domowym ---
/**
 * Zwraca listę ścieżek plików ustawień w kolejności od najbardziej ogólnej do najbardziej
 * szczegółowej: najpierw plik w katalogu domowym, potem pliki `.danaco/danaco.settings.json`
 * znalezione od korzenia drzewa w dół do katalogu roboczego. Dzięki tej kolejności ustawienia
 * bliższe projektowi nadpisują ustawienia ogólniejsze.
 */
function discoverSettingsFiles(workingDirectory: string, homeDirectory?: string): string[] {
  const separator = "/";
  const paths: string[] = [];
  if (homeDirectory) paths.push(homeDirectory + separator + SETTINGS_DIRECTORY + separator + SETTINGS_FILE);
  const parts = workingDirectory.split(separator).filter((part) => part.length > 0);
  const ancestors: string[] = [];
  let prefix = workingDirectory.startsWith(separator) ? "" : ".";
  for (const part of parts) {
    prefix = prefix + separator + part;
    ancestors.push(prefix + separator + SETTINGS_DIRECTORY + separator + SETTINGS_FILE);
  }
  return [...paths, ...ancestors];
}

// --- Złożenie warstwy z plików ustawień ---
/**
 * Czyta i rozwija wszystkie pliki ustawień z podanych ścieżek, składając je w jedną warstwę.
 * Plik o kolejności późniejszej nadpisuje wcześniejszy. Treść, która nie jest obiektem JSON, jest
 * pomijana bez przerywania odczytu pozostałych plików.
 */
function loadSettingsLayer(paths: string[], read: FileReader): Record<string, string> {
  const layer: Record<string, string> = {};
  for (const path of paths) {
    const content = read(path);
    if (content === undefined) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    Object.assign(layer, flattenSettings(parsed as Record<string, unknown>));
  }
  return layer;
}

// --- Złożenie warstwy ustawień ze środowiskiem ---
/**
 * Składa warstwę z plików ustawień ze zmiennymi środowiska. Zmienna obecna w środowisku ma
 * pierwszeństwo przed wartością z pliku; pusta wartość w środowisku jest traktowana jak brak, więc
 * nie zasłania wartości z pliku.
 */
function mergeSettings(layer: Record<string, string>, env: EnvSource): EnvSource {
  const merged: EnvSource = { ...layer };
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && value !== "") merged[name] = value;
  }
  return merged;
}

/**
 * Wczytuje ustawienia z katalogów `.danaco` wokół katalogu roboczego i z katalogu domowego, a
 * następnie składa je ze środowiskiem. Wynik jest źródłem zmiennych gotowym dla odczytu grup.
 */
function resolveSettings(
  env: EnvSource,
  read: FileReader,
  workingDirectory: string,
  homeDirectory?: string,
): EnvSource {
  const paths = discoverSettingsFiles(workingDirectory, homeDirectory);
  const layer = loadSettingsLayer(paths, read);
  return mergeSettings(layer, env);
}

export {
  SETTINGS_DIRECTORY,
  SETTINGS_FILE,
  discoverSettingsFiles,
  flattenSettings,
  loadSettingsLayer,
  mergeSettings,
  resolveSettings,
};
export type { FileReader };
