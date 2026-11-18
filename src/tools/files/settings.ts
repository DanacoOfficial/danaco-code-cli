// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu files. Odpowiada za grupę zmiennych TOOLS_FILES (limity odczytu,
// wyszukiwania, zapisu, katalogi stanu i kopii, ochrona ścieżek) oraz za odczyt wartości
// ze środowiska z wartościami domyślnymi pierwowzoru.

import { userInfo } from "node:os";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";

// --- Grupa zmiennych TOOLS_FILES z wartościami domyślnymi pierwowzoru ---
/**
 * Grupa zmiennych podsystemu files. Każda liczba z pierwowzoru jest tu zmienną z tą samą wartością
 * domyślną; pełne nazwy mają postać `DANACO_TOOLS_FILES_<NAZWA>`.
 */
const TOOLS_FILES = defineGroup("TOOLS_FILES", {
  MAX_BATCH: { kind: "number", fallback: 20 },
  MAX_STAT_PATHS: { kind: "number", fallback: 200 },
  MAX_GREP_PATHS: { kind: "number", fallback: 200 },
  CONTROL_RESERVE: { kind: "number", fallback: 160 },
  LIST_RESERVE: { kind: "number", fallback: 500 },
  LIST_BUDGET_MIN: { kind: "number", fallback: 200 },
  RESULT_MAX_CHARS: { kind: "number", fallback: 10000 },
  RESULT_MIN_CHARS: { kind: "number", fallback: 500 },
  READ_MAX_LINES: { kind: "number", fallback: 2000 },
  READ_MAX_CHARS: { kind: "number", fallback: 10000 },
  READ_MIN_CHARS: { kind: "number", fallback: 200 },
  READ_MAX_COLUMNS: { kind: "number", fallback: 4000 },
  READ_FULL_MAX_BYTES: { kind: "number", fallback: 64 * 1024 * 1024 },
  READ_SNAPSHOT_MAX_KB: { kind: "number", fallback: 256 },
  READ_OUTLINE_THRESHOLD: { kind: "number", fallback: 0 },
  READ_NUMBERS: { kind: "boolean", fallback: true },
  READ_ENCODING_FALLBACK: { kind: "list", fallback: ["utf-8", "cp1250", "iso-8859-2"] },
  READ_IMAGE_MODE: { kind: "string", fallback: "block" },
  READ_IMAGE_MAX_BYTES: { kind: "number", fallback: 3_500_000 },
  READ_IMAGE_MAX_DIM: { kind: "number", fallback: 2000 },
  READ_PDF_MAX_PAGES: { kind: "number", fallback: 20 },
  READ_PDF_IMAGE_PAGES: { kind: "number", fallback: 3 },
  READ_PDF_DPI: { kind: "number", fallback: 100 },
  READ_AROUND_MAX_MATCHES: { kind: "number", fallback: 50 },
  READ_RANGES_MAX: { kind: "number", fallback: 50 },
  READ_HEAD_BYTES: { kind: "number", fallback: 8192 },
  READ_BATCH_MIN_CHARS: { kind: "number", fallback: 400 },
  GLOB_MAX_RESULTS: { kind: "number", fallback: 1000 },
  GLOB_TIMEOUT_S: { kind: "number", fallback: 30 },
  GLOB_SCAN_MAX: { kind: "number", fallback: 3_000_000 },
  GLOB_EXCLUDE_DEFAULT: { kind: "list", fallback: ["vcs"] },
  GLOB_BRACE_MAX: { kind: "number", fallback: 1000 },
  GLOB_LINES_COLUMN_MAX_KB: { kind: "number", fallback: 1024 },
  GREP_MAX_MATCHES: { kind: "number", fallback: 1000 },
  GREP_MAX_LINE_CHARS: { kind: "number", fallback: 500 },
  GREP_TIMEOUT_S: { kind: "number", fallback: 60 },
  GREP_BACKEND: { kind: "string", fallback: "rg" },
  GREP_MAX_FILESIZE: { kind: "string", fallback: "10M" },
  GREP_THREADS: { kind: "number", fallback: 0 },
  GREP_COUNT_FIRST_MAX: { kind: "number", fallback: 50 },
  GREP_STORE_MAX: { kind: "number", fallback: 20000 },
  GREP_MATCHES_MAX: { kind: "number", fallback: 2000 },
  RESULT_LINKS_MAX: { kind: "number", fallback: 20 },
  CURSOR_TTL_S: { kind: "number", fallback: 300 },
  CURSOR_MAX: { kind: "number", fallback: 32 },
  ETAG_LEN: { kind: "number", fallback: 12 },
  STATE_DIR: { kind: "string", fallback: "" },
  STATE_MAX_ENTRIES: { kind: "number", fallback: 5000 },
  STATE_MAX_SNAPSHOTS: { kind: "number", fallback: 200 },
  STALE_CHECK: { kind: "boolean", fallback: true },
  BACKUP: { kind: "boolean", fallback: false },
  BACKUP_DIR: { kind: "string", fallback: "" },
  MAX_BYTES: { kind: "number", fallback: 10 * 1024 * 1024 },
  ROOTS_ALLOWED: { kind: "list", fallback: [] },
  PATHS_PROTECTED: { kind: "string", fallback: "" },
  MASK_RESULTS: { kind: "boolean", fallback: true },
  EDIT_UNDO_KEEP: { kind: "number", fallback: 20 },
  EDIT_BATCH: { kind: "boolean", fallback: true },
  EDIT_MAX_EDITS: { kind: "number", fallback: 200 },
  EDIT_MAX_MATCHES: { kind: "number", fallback: 100000 },
  EDIT_CONTEXT_LINES: { kind: "number", fallback: 0 },
  EDIT_WHITESPACE: { kind: "string", fallback: "exact" },
  EDIT_DIFF: { kind: "string", fallback: "stat" },
  EDIT_VALIDATE: { kind: "string", fallback: "warn" },
  WRITE_DIFF: { kind: "string", fallback: "stat" },
  WRITE_VALIDATE: { kind: "string", fallback: "warn" },
  WRITE_SKIP_IDENTICAL: { kind: "boolean", fallback: true },
  DIFF_MAX_CHARS: { kind: "number", fallback: 1024 * 1024 },
  DIFF_MAX_LINES: { kind: "number", fallback: 20000 },
  STAT_EXACT_LINES: { kind: "number", fallback: 4000 },
  NOTEBOOK_OUTPUTS: { kind: "string", fallback: "summary" },
  NOTEBOOK_SOURCE_MAX_CHARS: { kind: "number", fallback: 2000 },
  NOTEBOOK_SYNTAX_CHECK: { kind: "boolean", fallback: false },
  PROGRAM_TIMEOUT_S: { kind: "number", fallback: 60 },
  PDF_TIMEOUT_S: { kind: "number", fallback: 120 },
  MESSAGE_MAX: { kind: "number", fallback: 400 },
  HINT_MAX: { kind: "number", fallback: 200 },
  CLOSEST_MIN_RATIO: { kind: "number", fallback: 50 },
  CLOSEST_SCAN_LINES: { kind: "number", fallback: 20000 },
  LIST_LINES_MAX: { kind: "number", fallback: 6 },
  CONTEXT_VIEW_MAX_ROWS: { kind: "number", fallback: 200 },
  PREVIEW_FIRST_HITS: { kind: "number", fallback: 10 },
});

// --- Ustawienia po odczycie ---
/** Wartości grupy TOOLS_FILES w kształcie zwracanym przez `readGroup`. */
type FilesSettings = Values<typeof TOOLS_FILES.members>;

/**
 * Czyta grupę `TOOLS_FILES` z przekazanego środowiska. Puste `STATE_DIR` i `BACKUP_DIR` są
 * uzupełniane funkcjami `stateDir` i `backupDir`, bo ich wartość domyślna zależy od katalogu
 * tymczasowego.
 */
function readFilesSettings(env: EnvSource): FilesSettings {
  return readGroup(TOOLS_FILES, env);
}

/** Zmienne katalogu tymczasowego w kolejności sprawdzania, jak w pierwowzorze. */
const TEMP_VARIABLES = ["TMPDIR", "TEMP", "TMP"];

/** Katalog tymczasowy przy braku zmiennych w przekazanym środowisku. */
const TEMP_FALLBACK = "/tmp";

/** Katalog tymczasowy: `TMPDIR`, `TEMP` albo `TMP` przekazanego środowiska, inaczej `/tmp`. */
function tempDir(env: EnvSource): string {
  for (const name of TEMP_VARIABLES) {
    const value = env[name];
    if (value !== undefined && value !== "") return value;
  }
  return TEMP_FALLBACK;
}

/** Katalog domowy konta: `HOME` przekazanego środowiska, inaczej wpis konta w systemie. */
function homeDir(env: EnvSource): string {
  const value = env["HOME"];
  if (value !== undefined && value !== "") return value;
  try {
    return userInfo().homedir;
  } catch {
    return "/";
  }
}

/** Rozwija początkowe `~` do katalogu domowego konta; inne ścieżki zwraca bez zmian. */
function expandHome(path: string, env: EnvSource): string {
  return path === "~" || path.startsWith("~/") ? join(homeDir(env), path.slice(1)) : path;
}

/** Katalog stanu rejestru odczytów: `STATE_DIR` albo `<TMPDIR>/danaco-tools/files-state`. */
function stateDir(settings: FilesSettings, env: EnvSource): string {
  return settings.STATE_DIR !== "" ? settings.STATE_DIR : join(tempDir(env), "danaco-tools", "files-state");
}

/** Katalog kopii zapasowych: `BACKUP_DIR` albo podkatalog `backups` katalogu stanu. */
function backupDir(settings: FilesSettings, env: EnvSource): string {
  return settings.BACKUP_DIR !== "" ? settings.BACKUP_DIR : join(stateDir(settings, env), "backups");
}

/**
 * Najwyższa liczba znaków wyniku przyjmowana przez powierzchnię: `RESULT_MAX_CHARS` nie mniej niż
 * `RESULT_MIN_CHARS` (pierwowzór liczy ją z MAX_MCP_OUTPUT_TOKENS i sufitu; tu sufit jest
 * ustawieniem).
 */
function resultLimit(settings: FilesSettings): number {
  return Math.max(settings.RESULT_MIN_CHARS, settings.RESULT_MAX_CHARS);
}

/** Budżet znaków wierszy strony listy: limit wyniku bez rezerwy na linie sterujące. */
function listBudget(settings: FilesSettings): number {
  return Math.max(settings.LIST_BUDGET_MIN, resultLimit(settings) - settings.LIST_RESERVE);
}

export { TOOLS_FILES, readFilesSettings, tempDir, homeDir, expandHome, stateDir, backupDir, resultLimit, listBudget };
export type { FilesSettings };
