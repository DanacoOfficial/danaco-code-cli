// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wykazu języków i serwerów LSP. Odpowiada za tabelę język → rozszerzenia i polecenia
// serwera, wybór serwera obecnego na hoście oraz wyznaczenie korzenia projektu.

import * as fs from "node:fs";
import * as path from "node:path";
import type { EnvSource } from "../../config/index.ts";
import type { LspSettings } from "./settings.ts";

// --- Tabela języków ---
/** Opis języka: rozszerzenia plików i kandydaci poleceń serwera w kolejności preferencji. */
interface LanguageEntry {
  extensions: readonly string[];
  servers: readonly (readonly string[])[];
}

/** Język → rozszerzenia i serwery, jak w PROGRAM.md pierwowzoru. */
const LANGUAGES: Readonly<Record<string, LanguageEntry>> = {
  python: { extensions: [".py", ".pyi"], servers: [["pyright-langserver", "--stdio"], ["pylsp"], ["jedi-language-server"]] },
  typescript: { extensions: [".ts", ".tsx", ".mts", ".cts"], servers: [["typescript-language-server", "--stdio"]] },
  javascript: { extensions: [".js", ".jsx", ".mjs", ".cjs"], servers: [["typescript-language-server", "--stdio"]] },
  go: { extensions: [".go"], servers: [["gopls"]] },
  rust: { extensions: [".rs"], servers: [["rust-analyzer"]] },
  c: { extensions: [".c", ".h"], servers: [["clangd"]] },
  cpp: { extensions: [".cc", ".cpp", ".cxx", ".hpp", ".hh", ".hxx"], servers: [["clangd"]] },
};

/** Nazwy języków w kolejności tabeli. */
const LANGUAGE_NAMES: readonly string[] = Object.keys(LANGUAGES);

/** Identyfikatory dokumentu LSP różne od nazwy języka. */
const LANGUAGE_IDS: Readonly<Record<string, string>> = { ".tsx": "typescriptreact", ".jsx": "javascriptreact", ".h": "c", ".hh": "cpp", ".hxx": "cpp" };

/** Pliki oznaczające korzeń projektu. */
const ROOT_MARKERS: readonly string[] = ["pyproject.toml", "setup.py", "package.json", "tsconfig.json", "go.mod", "Cargo.toml", "compile_commands.json", ".git"];

/** Rozszerzenie → nazwa języka. */
const EXTENSIONS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LANGUAGES).flatMap(([name, entry]) => entry.extensions.map((extension) => [extension, name])),
);

/** Posortowana lista obsługiwanych rozszerzeń do podpowiedzi błędu. */
const SUPPORTED_EXTENSIONS: readonly string[] = Object.keys(EXTENSIONS).sort();

// --- Rozpoznanie języka ---
/** Język po rozszerzeniu pliku (bez rozróżniania wielkości liter) albo `null`. */
function languageFor(filePath: string): string | null {
  return EXTENSIONS[path.extname(filePath).toLowerCase()] ?? null;
}

/** Identyfikator dokumentu LSP: odmiana z tabeli `LANGUAGE_IDS` albo nazwa języka. */
function languageId(filePath: string, language: string): string {
  return LANGUAGE_IDS[path.extname(filePath).toLowerCase()] ?? language;
}

// --- Wybór serwera na hoście ---
/** Sprawdza obecność polecenia w PATH; funkcja jest podmienialna w testach. */
type WhichFunction = (command: string) => string | null;

/** Wyszukiwanie poleceń przez `Bun.which` w zmiennej PATH przekazanego środowiska. */
function whichIn(env: EnvSource): WhichFunction {
  return (command) => Bun.which(command, { PATH: env["PATH"] ?? "" });
}

/**
 * Pierwszy dostępny serwer języka jako polecenie z argumentami albo `null`, gdy serwery są
 * wyłączone (`SERVERS=off`), język jest nieznany albo żaden kandydat nie jest w PATH.
 */
function findServer(language: string, settings: LspSettings, which: WhichFunction): string[] | null {
  const entry = LANGUAGES[language];
  if (!settings.serversEnabled || entry === undefined) return null;
  for (const candidate of entry.servers) {
    const found = which(candidate[0]!);
    if (found) return [found, ...candidate.slice(1)];
  }
  return null;
}

/** Język → nazwa dostępnego serwera (pusty napis, gdy brak). */
function availability(settings: LspSettings, which: WhichFunction): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of LANGUAGE_NAMES) {
    const command = findServer(name, settings, which);
    result[name] = command === null ? "" : path.basename(command[0]!);
  }
  return result;
}

// --- Korzeń projektu ---
/** Czy ścieżka jest katalogiem. */
function isDirectory(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Korzeń projektu: najbliższy katalog nadrzędny ze znacznikiem projektu, a bez znacznika katalog
 * pliku (albo sam katalog, gdy podano katalog).
 */
function projectRoot(target: string): string {
  const directory = isDirectory(target) ? target : path.dirname(target);
  let current = directory;
  for (;;) {
    if (ROOT_MARKERS.some((marker) => fs.existsSync(path.join(current, marker)))) return current;
    const parent = path.dirname(current);
    if (parent === current) return directory;
    current = parent;
  }
}

export { LANGUAGES, LANGUAGE_NAMES, LANGUAGE_IDS, ROOT_MARKERS, EXTENSIONS, SUPPORTED_EXTENSIONS, languageFor, languageId, whichIn, findServer, availability, projectRoot, isDirectory };
export type { LanguageEntry, WhichFunction };
