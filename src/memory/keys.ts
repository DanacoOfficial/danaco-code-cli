// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kluczy sektora pamięci. Odpowiada za grupę zmiennych MEMORY: nazwy plików instrukcji
// (pliki instrukcji DANACO.md i DANACO.local.md, katalog .danaco), katalog pamięci, limity rozmiaru
// i głębokości importów, przełączniki pamięci automatycznej oraz wykluczenia. Środowisko jest
// zawsze wstrzykiwane jako parametr; moduł nie czyta process.env.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

// --- Grupa MEMORY: zmienna główna DANACO_CODE_CLI_MEMORY, człony DANACO_MEMORY_<NAZWA> ---
/**
 * Definicja grupy zmiennych pamięci. Każda wartość ma domyślną przeniesioną z pierwowzoru
 * (limity 4 MiB na plik, głębokość importów 5, indeks 200 linii / 25000 bajtów) albo ustaloną
 * dla nowego produktu (nazwy plików DANACO.md, DANACO.local.md, katalog .danaco).
 */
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

// --- Typowana konfiguracja pamięci ---
/**
 * Konfiguracja sektora pamięci po odczycie grupy MEMORY. Pola odpowiadają członom grupy;
 * listy są kopiowane, więc modyfikacja wyniku nie zmienia wartości domyślnych.
 */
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

// --- Odczyt konfiguracji ze wstrzykniętego środowiska ---
/**
 * Czyta grupę MEMORY ze wskazanego środowiska i zwraca typowaną konfigurację. Środowisko jest
 * obowiązkowym parametrem: wartości nie są pobierane z process.env.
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

export { MEMORY, resolveMemoryConfig };
export type { MemoryConfig };
