// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/keys.ts
// Responsibility:   Moduł keys.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/keys — konfiguracja i katalogi sektora pamięci.
 *
 * Odpowiedzialność: moduł definiuje grupę zmiennych konfiguracyjnych `DANACO_MEMORY_*` wraz z ich
 * wartościami domyślnymi, udostępnia funkcję odczytu tej grupy ze źródła zmiennych środowiskowych
 * oraz wyznacza katalog pamięci automatycznej na podstawie kanonicznego korzenia repozytorium git
 * katalogu projektu.
 *
 * Zależności: moduł korzysta z rejestru konfiguracji (`defineGroup`, `readGroup`) oraz z typu
 * `EnvSource` modułu konfiguracji produktu, a także z modułów `node:fs` i `node:path`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";

/** Grupa definiuje limity sektora pamięci: rozmiar pliku 4 MiB, głębokość importów równą 5 oraz obcięcie indeksu do 200 wierszy i 25000 bajtów. */
const MEMORY = defineGroup("MEMORY", {
  INSTRUCTIONS_FILE: { kind: "string", fallback: "DANACO.md" },
  LOCAL_INSTRUCTIONS_FILE: { kind: "string", fallback: "DANACO.local.md" },
  CONFIG_DIR_NAME: { kind: "string", fallback: ".danaco" },
  RULES_DIR_NAME: { kind: "string", fallback: "rules" },
  EXTRA_INSTRUCTION_FILES: { kind: "list", fallback: ["AGENTS.md"] },
  DIR: { kind: "string", fallback: "" },
  INDEX_FILE: { kind: "string", fallback: "MEMORY.md" },
  INSTRUCTIONS_ENABLED: { kind: "boolean", fallback: true },
  AUTO_ENABLED: { kind: "boolean", fallback: true },
  INCLUDE_EXTERNAL: { kind: "boolean", fallback: false },
  ALLOW_USER_FILES: { kind: "boolean", fallback: true },
  ALLOW_PROJECT_FILES: { kind: "boolean", fallback: true },
  ALLOW_LOCAL_FILES: { kind: "boolean", fallback: true },
  EXCLUDES: { kind: "list", fallback: [] },
  MAX_FILE_BYTES: { kind: "number", fallback: 4194304 },
  MAX_IMPORT_DEPTH: { kind: "number", fallback: 5 },
  MAX_FILES: { kind: "number", fallback: 1000 },
  CONTENT_LIMIT_MIN_CHARS: { kind: "number", fallback: 40000 },
  CONTENT_LIMIT_WINDOW_RATIO: { kind: "number", fallback: 0.05 },
  TOTAL_LIMIT_MIN_CHARS: { kind: "number", fallback: 120000 },
  INDEX_MAX_LINES: { kind: "number", fallback: 200 },
  INDEX_MAX_BYTES: { kind: "number", fallback: 25000 },
  INDEX_ENTRY_MAX_CHARS: { kind: "number", fallback: 150 },
  ENTRY_MAX_BYTES: { kind: "number", fallback: 102400 },
  PATH_MAX_BYTES: { kind: "number", fallback: 1024 },
  PATH_MAX_SEGMENTS: { kind: "number", fallback: 20 },
  WITHHELD_REPORT_LIMIT: { kind: "number", fallback: 200 },
});

/** Listy są kopiowane, więc modyfikacja wyniku nie zmienia wartości domyślnych. */
interface MemoryConfig {
  instructionsFile: string;
  localInstructionsFile: string;
  configDirName: string;
  rulesDirName: string;
  extraInstructionFiles: string[];
  dir: string;
  indexFile: string;
  instructionsEnabled: boolean;
  autoEnabled: boolean;
  includeExternal: boolean;
  allowUserFiles: boolean;
  allowProjectFiles: boolean;
  allowLocalFiles: boolean;
  excludes: string[];
  maxFileBytes: number;
  maxImportDepth: number;
  maxFiles: number;
  contentLimitMinChars: number;
  contentLimitWindowRatio: number;
  totalLimitMinChars: number;
  indexMaxLines: number;
  indexMaxBytes: number;
  indexEntryMaxChars: number;
  entryMaxBytes: number;
  pathMaxBytes: number;
  pathMaxSegments: number;
  withheldReportLimit: number;
}

/**
 * Rozwiązuje konfigurację pamięci na podstawie zmiennych środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są klucze konfiguracji.
 * @returns Konfiguracja pamięci z nazwami plików i katalogów instrukcji oraz limitami wpisów.
 */
function resolveMemoryConfig(env: EnvSource): MemoryConfig {
  const values = readGroup(MEMORY, env);
  return {
    instructionsFile: values.INSTRUCTIONS_FILE,
    localInstructionsFile: values.LOCAL_INSTRUCTIONS_FILE,
    configDirName: values.CONFIG_DIR_NAME,
    rulesDirName: values.RULES_DIR_NAME,
    extraInstructionFiles: [...values.EXTRA_INSTRUCTION_FILES],
    dir: values.DIR,
    indexFile: values.INDEX_FILE,
    instructionsEnabled: values.INSTRUCTIONS_ENABLED,
    autoEnabled: values.AUTO_ENABLED,
    includeExternal: values.INCLUDE_EXTERNAL,
    allowUserFiles: values.ALLOW_USER_FILES,
    allowProjectFiles: values.ALLOW_PROJECT_FILES,
    allowLocalFiles: values.ALLOW_LOCAL_FILES,
    excludes: [...values.EXCLUDES],
    maxFileBytes: values.MAX_FILE_BYTES,
    maxImportDepth: values.MAX_IMPORT_DEPTH,
    maxFiles: values.MAX_FILES,
    contentLimitMinChars: values.CONTENT_LIMIT_MIN_CHARS,
    contentLimitWindowRatio: values.CONTENT_LIMIT_WINDOW_RATIO,
    totalLimitMinChars: values.TOTAL_LIMIT_MIN_CHARS,
    indexMaxLines: values.INDEX_MAX_LINES,
    indexMaxBytes: values.INDEX_MAX_BYTES,
    indexEntryMaxChars: values.INDEX_ENTRY_MAX_CHARS,
    entryMaxBytes: values.ENTRY_MAX_BYTES,
    pathMaxBytes: values.PATH_MAX_BYTES,
    pathMaxSegments: values.PATH_MAX_SEGMENTS,
    withheldReportLimit: values.WITHHELD_REPORT_LIMIT,
  };
}

function gitRootOf(start: string): string | undefined {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** Funkcja dotyczy: ścieżka z pierwszego wiersza `<klucz>: <ścieżka>` pliku, względem jego katalogu. */
function pointer(file: string, prefix: string): string {
  const text = readFileSync(file, "utf8").trim();
  return resolve(dirname(file), text.startsWith(prefix) ? text.slice(prefix.length).trim() : text);
}

/**
 * Kanoniczny korzeń repozytorium git: pierwszy katalog w górę zawierający wpis `.git`, a dla
 * dodatkowego drzewa roboczego katalog repozytorium głównego wskazany przez `commondir`, o ile
 * plik `gitdir` repozytorium wskazuje z powrotem to drzewo; `undefined` poza repozytorium.
 */
function canonicalGitRoot(start: string): string | undefined {
  const root = gitRootOf(resolve(start));
  if (root === undefined) return undefined;
  try {
    if (statSync(join(root, ".git")).isDirectory()) return root;
    const gitdir = pointer(join(root, ".git"), "gitdir:");
    const common = resolve(gitdir, readFileSync(join(gitdir, "commondir"), "utf8").trim());
    if (dirname(gitdir) !== join(common, "worktrees") || pointer(join(gitdir, "gitdir"), "") !== join(root, ".git")) return root;
    return basename(common) === ".git" ? dirname(common) : common;
  } catch {
    return root;
  }
}

/**
 * Katalog pamięci automatycznej: `DANACO_CODE_CLI_MEMORY_DIR` albo `<HOME>/<katalog konfiguracji>/projects/<klucz>/memory`,
 * gdzie klucz to kanoniczny korzeń repozytorium git katalogu projektu (poza repozytorium sam katalog)
 * ze znakami spoza `[A-Za-z0-9]` zamienionymi na `-`.
 */
function autoMemoryDirectory(config: MemoryConfig, dataDirectory: string, projectRoot: string): string {
  if (config.dir.trim() !== "") return resolve(config.dir);
  const key = (canonicalGitRoot(projectRoot) ?? resolve(projectRoot)).replace(/[^A-Za-z0-9]/g, "-");
  return join(dataDirectory, "projects", key, "memory");
}

export { MEMORY, autoMemoryDirectory, resolveMemoryConfig };
export type { MemoryConfig };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
