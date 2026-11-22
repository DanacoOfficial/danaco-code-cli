// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: config/settings.
// Odpowiedzialność: Odczyt plików ustawień `danaco.settings.json` z katalogu konfiguracji użytkownika i z katalogów `.danaco` projektu; zmienna środowiska ma
//   pierwszeństwo przed wartością z pliku.
// Zależności: moduły group, env.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { headName, memberName } from "./group.ts";
import type { EnvSource } from "./env.ts";

/** Ta stała zawiera nazwę katalogu konfiguracji projektu przeszukiwanego w drzewie katalogów. */
const SETTINGS_DIRECTORY = ".danaco";

/** Stała dotyczy: nazwa pliku ustawień odczytywanego z katalogów konfiguracji. */
const SETTINGS_FILE = "danaco.settings.json";

/** Czytnik jest wstrzykiwany, aby moduł dało się testować bez dostępu do dysku. */
type FileReader = (path: string) => string | undefined;

function asText(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return value.map((item) => String(item)).join(",");
  if (typeof value === "object") return undefined;
  return String(value);
}

/** Klucz z przedrostkiem `DANACO_` jest nazwą pełną; obiekt zagnieżdżony jest grupą zmiennych. */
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

/** Spłaszcza zagnieżdżone ustawienia do odwzorowania nazw zmiennych na wartości tekstowe. */
function flattenSettings(settings: Record<string, unknown>): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings)) expandEntry(key, value, flat);
  return flat;
}

/**
 * Kolejność od ogólnych (katalog konfiguracji użytkownika) do szczegółowych sprawia, że ustawienia projektu
 * nadpisują ogólne.
 */
function discoverSettingsFiles(workingDirectory: string, userDirectory?: string): string[] {
  const separator = "/";
  const paths: string[] = [];
  if (userDirectory) paths.push(userDirectory + separator + SETTINGS_FILE);
  const parts = workingDirectory.split(separator).filter((part) => part.length > 0);
  const ancestors: string[] = [];
  let prefix = workingDirectory.startsWith(separator) ? "" : ".";
  for (const part of parts) {
    prefix = prefix + separator + part;
    ancestors.push(prefix + separator + SETTINGS_DIRECTORY + separator + SETTINGS_FILE);
  }
  return [...paths, ...ancestors];
}

/** Treść niebędąca obiektem JSON jest pomijana bez przerywania odczytu pozostałych plików. */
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

/** Pusta wartość w środowisku jest brakiem, więc nie zasłania wartości z pliku. */
function mergeSettings(layer: Record<string, string>, env: EnvSource): EnvSource {
  const merged: EnvSource = { ...layer };
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && value !== "") merged[name] = value;
  }
  return merged;
}

/**
 * Scala ustawienia z plików ze środowiskiem; zmienna środowiska ma pierwszeństwo przed wartością
 * z pliku.
 */
function resolveSettings(
  env: EnvSource,
  read: FileReader,
  workingDirectory: string,
  userDirectory?: string,
): EnvSource {
  const paths = discoverSettingsFiles(workingDirectory, userDirectory);
  const layer = loadSettingsLayer(paths, read);
  return mergeSettings(layer, env);
}

/** Funkcja dotyczy: środowisko i plik katalogu domowego, bez plików projektu. */
function resolveOperatorSettings(env: EnvSource, read: FileReader, userDirectory?: string): EnvSource {
  const paths = userDirectory ? [userDirectory + "/" + SETTINGS_FILE] : [];
  return mergeSettings(loadSettingsLayer(paths, read), env);
}

export {
  SETTINGS_DIRECTORY,
  SETTINGS_FILE,
  discoverSettingsFiles,
  flattenSettings,
  loadSettingsLayer,
  mergeSettings,
  resolveOperatorSettings,
  resolveSettings,
};
export type { FileReader };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
