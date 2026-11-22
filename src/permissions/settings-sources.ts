// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: settings-sources (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł wyznacza położenie plików warstw ustawień uprawnień oraz korzenie źródeł
//   reguł, a także udostępnia implementację portu systemu plików operującą na dysku z zapisem
//   atomowym.
// Zależności: moduł korzysta z funkcji modułów node:fs i node:path, z funkcji readGroup modułu
//   config, z funkcji err, ok i writeFileAtomicSync oraz typu Result sektora współdzielonego, z grupy
//   PERMISSION oraz z typów systemu plików modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { readGroup } from "../config/index.ts";
import { resolvePlatformPaths } from "../config/platform.ts";
import type { EnvSource } from "../config/index.ts";
import { err, ok, writeFileAtomicSync } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { PERMISSION } from "./keys.ts";
import type { FileSystemPort, FsEntryKind, FsError, FsErrorCode, RuleSource } from "./types.ts";

/**
 * Typ dotyczy: dane wejściowe do wyznaczenia położenia plików ustawień. Pole `env` dostarcza źródło zmiennych
 * konfiguracji, pole `cwd` katalog roboczy, pole `home` katalog domowy, a pole `projectRoot`
 * opcjonalny korzeń projektu; jego brak oznacza katalog roboczy.
 */
interface SourceInput {
  env: EnvSource;
  cwd: string;
  home: string;
  projectRoot?: string;
}

/**
 * Typ dotyczy: położenia plików warstw ustawień. Pola `user`, `project` i `local` wskazują pliki warstwy
 * użytkownika, projektu i lokalnej, pole `flag` opcjonalny plik wskazany przez konfigurację, a pola
 * `managed` i `managedDropInDir` opcjonalną warstwę polityki; ich brak oznacza brak warstwy polityki.
 */
interface SettingsLocations {
  user: string;
  project: string;
  local: string;
  flag?: string;
  managed?: string;
  managedDropInDir?: string;
}

/** Stała dotyczy: nazwa zmiennej środowiska wskazującej plik ustawień zarządzanych sesji. */
const MANAGED_SOURCE_VARIABLE = "DANACO_MANAGED_SOURCE";

const NOT_FOUND_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);
const NOT_PERMITTED_CODES: ReadonlySet<string> = new Set(["EACCES", "EPERM"]);
const ACCESS_BITS = 0o777;

/**
 * Ustala wskazanie pliku ustawień zarządzanych. Pierwszeństwo ma wartość konfiguracji
 * MANAGED_SETTINGS_PATH, a w razie jej braku wartość tej zmiennej środowiska.
 *
 * @param env źródło zmiennych konfiguracji.
 * @returns Wskazanie pliku ustawień zarządzanych albo wartość undefined, gdy nie zostało podane.
 */
function managedPointer(env: EnvSource): string | undefined {
  const configured = readGroup(PERMISSION, env).MANAGED_SETTINGS_PATH;
  if (configured !== undefined) return configured;
  const source = env[MANAGED_SOURCE_VARIABLE]?.trim();
  return source === undefined || source === "" ? undefined : source;
}

/**
 * Funkcja wyznacza położenia plików warstw ustawień na podstawie danych wejściowych. Względne wskazanie
 * polityki nie daje położenia, ponieważ zależałoby od katalogu roboczego.
 *
 * @param input Dane wejściowe obejmujące zmienne konfiguracji, katalogi oraz opcjonalny korzeń projektu.
 * @returns Położenia plików warstw ustawień.
 */
function settingsLocations(input: SourceInput): SettingsLocations {
  const values = readGroup(PERMISSION, input.env);
  const projectDirectory = join(input.projectRoot ?? input.cwd, values.SETTINGS_DIR_NAME);
  const locations: SettingsLocations = {
    user: join(resolvePlatformPaths({ env: input.env, homeDir: input.home }).configHome, values.SETTINGS_FILE),
    project: join(projectDirectory, values.SETTINGS_FILE),
    local: join(projectDirectory, values.LOCAL_SETTINGS_FILE),
  };
  if (values.RULES_PATH !== undefined) locations.flag = resolve(input.cwd, values.RULES_PATH);
  const pointer = managedPointer(input.env);
  if (pointer !== undefined && isAbsolute(pointer)) {
    locations.managed = resolve(pointer);
    locations.managedDropInDir = join(dirname(locations.managed), values.MANAGED_DROPIN_DIR_NAME);
  }
  return locations;
}

/**
 * Wyznacza korzeń źródła dla kotwicy „/” w specyfikatorze ścieżki danej warstwy reguł.
 *
 * @param layer Warstwa reguł, dla której wyznaczany jest korzeń.
 * @param input Dane wejściowe obejmujące katalogi oraz opcjonalny korzeń projektu.
 * @param locations Położenia plików warstw ustawień.
 * @returns Bezwzględna ścieżka korzenia źródła danej warstwy.
 */
function layerRoot(layer: RuleSource, input: SourceInput, locations: SettingsLocations): string {
  if (layer === "user") return input.home;
  if (layer === "project" || layer === "local") return input.projectRoot ?? input.cwd;
  if (layer === "managed" && locations.managed !== undefined) return dirname(locations.managed);
  return input.cwd;
}

function errorCode(cause: unknown): FsErrorCode {
  const code = typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";
  if (NOT_FOUND_CODES.has(code)) return "not-found";
  return NOT_PERMITTED_CODES.has(code) ? "not-permitted" : "io";
}

function attempt<T>(path: string, action: () => T): Result<T, FsError> {
  try {
    return ok(action());
  } catch (cause) {
    return err({ code: errorCode(cause), path, message: cause instanceof Error ? cause.message : String(cause) });
  }
}

/**
 * Wykonuje operację systemu plików zwracającą wynik, zamieniając nieoczekiwany wyjątek portu na błąd
 * o kodzie „io”.
 *
 * @param path Ścieżka, której dotyczy operacja.
 * @param action Operacja zwracająca wynik systemu plików.
 * @returns Wynik operacji albo błąd systemu plików.
 */
function guarded<T>(path: string, action: () => Result<T, FsError>): Result<T, FsError> {
  try {
    return action();
  } catch (cause) {
    return err({ code: "io", path, message: cause instanceof Error ? cause.message : String(cause) });
  }
}

/** Kolejka nazwana albo urządzenie zawiesiłyby odczyt, więc są odrzucane. */
function readRegularFile(path: string): string {
  if (!statSync(path).isFile()) throw new Error(`not a regular file: ${path}`);
  return readFileSync(path, "utf8");
}

function existingMode(path: string): number | undefined {
  try {
    return statSync(path).mode & ACCESS_BITS;
  } catch {
    return undefined;
  }
}

/** Zapis atomowy zastępuje plik nowym, więc tryb dostępu jest przenoszony. */
function writeTextAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const mode = existingMode(path);
  writeFileAtomicSync(path, text, mode === undefined ? {} : { mode });
}

function entryKindOf(path: string): FsEntryKind {
  const stats = lstatSync(path);
  if (stats.isFile()) return "file";
  return stats.isDirectory() ? "directory" : "other";
}

/** Stała dotyczy: jedyna implementacja portu systemu plików operująca na dysku z zapisem atomowym. */
const nodeFileSystem: FileSystemPort = {
  readText: (path) => attempt(path, () => readRegularFile(path)),
  writeText: (path, text) => attempt(path, () => writeTextAtomic(path, text)),
  listDirectory: (path) => attempt(path, () => readdirSync(path)),
  realPath: (path) => attempt(path, () => realpathSync(path)),
  entryKind: (path) => attempt(path, () => entryKindOf(path)),
};

export { MANAGED_SOURCE_VARIABLE, managedPointer, settingsLocations, layerRoot, guarded, nodeFileSystem };
export type { SourceInput, SettingsLocations };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
