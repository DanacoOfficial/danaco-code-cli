// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: config/platform.
// Odpowiedzialność: Neutralne katalogi użytkownika per-OS. Czysta funkcja: wartości pochodzą z przekazanego
//   środowiska i platformy, bez stałej ścieżki serwerowej. Operator nadpisuje korzeń zmienną DANACO_*.
// Zależności: moduły env; biblioteka standardowa (node:os, node:path).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { homedir } from "node:os";
import { join } from "node:path";
import { envOptional, envString } from "./env.ts";
import type { EnvSource } from "./env.ts";

/** Ten typ opisuje nazwę platformy systemu operacyjnego w postaci stosowanej przez środowisko uruchomieniowe. */
type PlatformName = NodeJS.Platform;

/**
 * Ten opis zawiera dane wejściowe rozwiązywania katalogów: opcjonalną platformę, środowisko oraz katalog domowy.
 */
interface PlatformInput {
  platform?: PlatformName;
  env?: EnvSource;
  homeDir?: string;
}

/** Ten opis zawiera zestaw katalogów użytkownika produktu: konfiguracji, danych, pamięci podręcznej i stanu. */
interface PlatformPaths {
  configHome: string;
  dataHome: string;
  cacheHome: string;
  stateHome: string;
}

const PRODUCT_DIRECTORY_VARIABLE = "DANACO_PRODUCT_DIRECTORY";
const DEFAULT_PRODUCT_DIRECTORY = "danaco-code";
const CONFIG_ROOT_VARIABLE = "DANACO_CONFIG_ROOT";
const DATA_ROOT_VARIABLE = "DANACO_DATA_ROOT";
const CACHE_ROOT_VARIABLE = "DANACO_CACHE_ROOT";
const STATE_ROOT_VARIABLE = "DANACO_STATE_ROOT";
const CODE_CONFIG_DIR_VARIABLE = "DANACO_CODE_CONFIG_DIR";

function resolveHome(input: PlatformInput, env: EnvSource): string {
  if (input.homeDir !== undefined && input.homeDir !== "") return input.homeDir;
  const fromEnv = envOptional(env, "HOME") ?? envOptional(env, "USERPROFILE");
  return fromEnv ?? homedir();
}

function windowsBases(env: EnvSource, home: string): PlatformPaths {
  const roaming = envOptional(env, "APPDATA") ?? join(home, "AppData", "Roaming");
  const local = envOptional(env, "LOCALAPPDATA") ?? join(home, "AppData", "Local");
  return { configHome: roaming, dataHome: roaming, cacheHome: local, stateHome: local };
}

function darwinBases(home: string): PlatformPaths {
  const support = join(home, "Library", "Application Support");
  const caches = join(home, "Library", "Caches");
  return { configHome: support, dataHome: support, cacheHome: caches, stateHome: support };
}

// W systemie Linux katalogi wynikają ze zmiennych XDG, a w razie ich braku z katalogów domowych według specyfikacji XDG Base Directory.
function xdgBases(env: EnvSource, home: string): PlatformPaths {
  return {
    configHome: envOptional(env, "XDG_CONFIG_HOME") ?? join(home, ".config"),
    dataHome: envOptional(env, "XDG_DATA_HOME") ?? join(home, ".local", "share"),
    cacheHome: envOptional(env, "XDG_CACHE_HOME") ?? join(home, ".cache"),
    stateHome: envOptional(env, "XDG_STATE_HOME") ?? join(home, ".local", "state"),
  };
}

function baseDirectories(platform: PlatformName, env: EnvSource, home: string): PlatformPaths {
  if (platform === "win32") return windowsBases(env, home);
  if (platform === "darwin") return darwinBases(home);
  return xdgBases(env, home);
}

/**
 * Funkcja rozwiązuje katalogi użytkownika właściwe dla platformy na podstawie przekazanego środowiska.
 * Zmienna DANACO_CODE_CONFIG_DIR wskazuje jeden katalog całego produktu: konfiguracja leży w nim
 * bezpośrednio, a dane, pamięć podręczna i stan w podkatalogach `data`, `cache` i `state`. Jawny
 * korzeń z DANACO_*_ROOT ma pierwszeństwo przed każdym innym wyborem; bez tych zmiennych katalog
 * bazowy platformy zyskuje podkatalog produktu.
 */
function resolvePlatformPaths(input: PlatformInput = {}): PlatformPaths {
  const env = input.env ?? process.env;
  const platform = input.platform ?? process.platform;
  const home = resolveHome(input, env);
  const product = envString(env, PRODUCT_DIRECTORY_VARIABLE, DEFAULT_PRODUCT_DIRECTORY);
  const single = envOptional(env, CODE_CONFIG_DIR_VARIABLE);
  const bases = baseDirectories(platform, env, home);
  return {
    configHome: envOptional(env, CONFIG_ROOT_VARIABLE) ?? single ?? join(bases.configHome, product),
    dataHome: envOptional(env, DATA_ROOT_VARIABLE) ?? (single !== undefined ? join(single, "data") : join(bases.dataHome, product)),
    cacheHome: envOptional(env, CACHE_ROOT_VARIABLE) ?? (single !== undefined ? join(single, "cache") : join(bases.cacheHome, product)),
    stateHome: envOptional(env, STATE_ROOT_VARIABLE) ?? (single !== undefined ? join(single, "state") : join(bases.stateHome, product)),
  };
}

/** Zwraca katalog konfiguracji użytkownika właściwy dla platformy. */
function configHome(input: PlatformInput = {}): string {
  return resolvePlatformPaths(input).configHome;
}

/** Zwraca katalog danych użytkownika właściwy dla platformy. */
function dataHome(input: PlatformInput = {}): string {
  return resolvePlatformPaths(input).dataHome;
}

/** Zwraca katalog pamięci podręcznej użytkownika właściwy dla platformy. */
function cacheHome(input: PlatformInput = {}): string {
  return resolvePlatformPaths(input).cacheHome;
}

/** Zwraca katalog stanu użytkownika właściwy dla platformy. */
function stateHome(input: PlatformInput = {}): string {
  return resolvePlatformPaths(input).stateHome;
}

export { resolvePlatformPaths, configHome, dataHome, cacheHome, stateHome };
export type { PlatformInput, PlatformName, PlatformPaths };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
