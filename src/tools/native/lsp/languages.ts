// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/languages (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi wiedzę o obsługiwanych językach programowania: mapuje rozszerzenia
//   plików na języki, wskazuje identyfikatory języków protokołu serwera, rozpoznaje pliki testowe,
//   wybiera pierwszy dozwolony i dostępny serwer języka, wyznacza domyślne opcje inicjalizacji serwera
//   oraz wyznacza korzeń projektu na podstawie znaczników katalogu.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, typ źródła zmiennych
//   konfiguracji z sektora rdzenia oraz typ ustawień Operatora z modułu settings.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import type { EnvSource } from "../core/index.ts";
import type { LspSettings } from "./settings.ts";

/**
 * Opis jednego obsługiwanego języka. Pole `extensions` zawiera rozszerzenia plików przypisane do
 * języka, a pole `servers` listę kandydatów poleceń serwera języka w kolejności preferencji.
 */
interface LanguageEntry {
  extensions: readonly string[];
  /** Kandydaci poleceń serwera języka w kolejności preferencji; pusta lista oznacza wyłącznie analizę lokalną. */
  servers: readonly (readonly string[])[];
}

/** Wykaz obsługiwanych języków z rozszerzeniami plików i kandydatami poleceń serwera języka. */
const LANGUAGES: Readonly<Record<string, LanguageEntry>> = {
  python: { extensions: [".py", ".pyi"], servers: [["pyright-langserver", "--stdio"], ["pylsp"], ["jedi-language-server"]] },
  typescript: { extensions: [".ts", ".tsx", ".mts", ".cts"], servers: [["typescript-language-server", "--stdio"]] },
  javascript: { extensions: [".js", ".jsx", ".mjs", ".cjs"], servers: [["typescript-language-server", "--stdio"]] },
  go: { extensions: [".go"], servers: [["gopls"]] },
  rust: { extensions: [".rs"], servers: [["rust-analyzer"]] },
  c: { extensions: [".c", ".h"], servers: [["clangd"]] },
  cpp: { extensions: [".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx"], servers: [["clangd"]] },
  java: { extensions: [".java"], servers: [] },
  csharp: { extensions: [".cs"], servers: [] },
  php: { extensions: [".php"], servers: [] },
  kotlin: { extensions: [".kt"], servers: [] },
  swift: { extensions: [".swift"], servers: [] },
};

/** Nazwy obsługiwanych języków. */
const LANGUAGE_NAMES: readonly string[] = Object.keys(LANGUAGES);

const LANGUAGE_IDS: Readonly<Record<string, string>> = { ".tsx": "typescriptreact", ".jsx": "javascriptreact", ".h": "c", ".hh": "cpp", ".hxx": "cpp" };

const ROOT_MARKERS: readonly string[] = ["pyproject.toml", "setup.py", "package.json", "tsconfig.json", "go.mod", "Cargo.toml", "compile_commands.json", ".git"];

/** Odwzorowanie rozszerzenia pliku na nazwę języka. */
const EXTENSIONS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LANGUAGES).flatMap(([name, entry]) => entry.extensions.map((extension) => [extension, name])),
);

const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|[._-](?:test|spec)\.[^/]+$|(?:^|\/)test_[^/]+$|_test\.[^/]+$/;

/**
 * Rozpoznaje język pliku na podstawie jego rozszerzenia.
 *
 * @param path Ścieżka pliku, którego język jest rozpoznawany.
 * @returns Nazwa języka albo `null`, gdy rozszerzenie nie jest przypisane do żadnego języka.
 */
function languageFor(path: string): string | null {
  return EXTENSIONS[extname(path).toLowerCase()] ?? null;
}

/**
 * Wyznacza identyfikator języka protokołu serwera dla pliku, uwzględniając rozszerzenia wymagające
 * odrębnego identyfikatora.
 *
 * @param path Ścieżka pliku, dla którego wyznaczany jest identyfikator języka.
 * @param language Nazwa języka stosowana, gdy rozszerzenie nie wymaga odrębnego identyfikatora.
 * @returns Identyfikator języka protokołu serwera.
 */
function languageId(path: string, language: string): string {
  return LANGUAGE_IDS[extname(path).toLowerCase()] ?? language;
}

/**
 * Rozpoznaje, czy ścieżka wskazuje plik albo katalog testowy.
 *
 * @param path Ścieżka poddawana rozpoznaniu.
 * @returns Wartość `true`, gdy ścieżka odpowiada konwencji plików testowych, w przeciwnym razie `false`.
 */
function isTestPath(path: string): boolean {
  return TEST_PATH.test(path);
}

/** Funkcja wyszukiwania programu wykonywalnego w ścieżkach systemowych; zwraca ścieżkę albo `null`. */
type Which = (command: string) => string | null;

/**
 * Buduje funkcję wyszukiwania programów wykonywalnych w ścieżkach podanych w zmiennej `PATH`.
 *
 * @param env Źródło zmiennych konfiguracji, z którego odczytywana jest zmienna `PATH`.
 * @returns Funkcja zwracająca ścieżkę programu albo `null`, gdy program nie jest dostępny.
 */
function whichIn(env: EnvSource): Which {
  return (command) => Bun.which(command, { PATH: env["PATH"] ?? "" });
}

function serverAllowed(settings: LspSettings, language: string, program: string): boolean {
  const allowed = settings.allowedServers;
  return allowed === null || allowed.has(language) || allowed.has(program);
}

/** Pierwszy dozwolony i dostępny serwer języka jako polecenie z argumentami albo `null`. */
function findServer(language: string, settings: LspSettings, which: Which): string[] | null {
  const entry = LANGUAGES[language];
  if (entry === undefined) return null;
  const forced = settings.commands[language];
  const candidates = forced === undefined ? entry.servers : [forced];
  for (const candidate of candidates) {
    const program = candidate[0];
    if (program === undefined || !serverAllowed(settings, language, basename(program))) continue;
    const found = program.includes("/") ? (existsSync(program) ? program : null) : which(program);
    if (found !== null) return [found, ...candidate.slice(1)];
  }
  return null;
}

const TSSERVER_LIBRARY = "node_modules/typescript/lib/tsserver.js";

function hasOwnTypescript(root: string): boolean {
  let current = root;
  for (;;) {
    if (existsSync(join(current, TSSERVER_LIBRARY))) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/** Opcje inicjalizacji domyślne: `typescript-language-server` w projekcie bez zależności `typescript` dostaje bibliotekę `tsserver` hosta. */
function defaultInitOptions(server: string, root: string, which: Which): unknown {
  if (server !== "typescript-language-server" || hasOwnTypescript(root)) return undefined;
  const found = which("tsserver");
  if (found === null) return undefined;
  try {
    const library = join(dirname(dirname(realpathSync(found))), "lib", "tsserver.js");
    return existsSync(library) ? { tsserver: { path: library } } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Sprawdza, czy ścieżka wskazuje istniejący katalog.
 *
 * @param path Ścieżka poddawana sprawdzeniu.
 * @returns Wartość `true`, gdy ścieżka wskazuje katalog; `false`, gdy nie wskazuje albo jest niedostępna.
 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Korzeń projektu: najbliższy katalog nadrzędny ze znacznikiem projektu, a bez znacznika katalog pliku. */
function projectRoot(target: string): string {
  const start = isDirectory(target) ? target : dirname(target);
  let current = start;
  for (;;) {
    if (ROOT_MARKERS.some((marker) => existsSync(join(current, marker)))) return current;
    const parent = dirname(current);
    if (parent === current) return start;
    current = parent;
  }
}

export { LANGUAGES, LANGUAGE_NAMES, EXTENSIONS, languageFor, languageId, isTestPath, whichIn, findServer, defaultInitOptions, isDirectory, projectRoot };
export type { Which };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
