// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień rdzenia narzędzi. Odpowiada za grupę zmiennych TOOLS_CORE z wartościami
// domyślnymi pierwowzoru oraz pochodne: limit znaków wyniku, nazwę narzędzia odczytu
// i przełączniki maskowania, podglądu i nadpisywania zapisu.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";

// --- Grupy zmiennych: TOOLS_CORE oraz wpis chroniony grupy TOOLS_FILES ---
/**
 * Zmienne rdzenia narzędzi `DANACO_TOOLS_CORE_<NAZWA>`; każda liczba z pierwowzoru ma tu swoją
 * wartość domyślną, a logika nie zawiera stałych liczbowych.
 */
const TOOLS_CORE = defineGroup("TOOLS_CORE", {
  ETAG_LEN: { kind: "number", fallback: 12 },
  ETAG_LEN_MIN: { kind: "number", fallback: 4 },
  ETAG_LEN_MAX: { kind: "number", fallback: 64 },
  CACHE_DIR: { kind: "string", fallback: "" },
  CACHE_MAX_MB: { kind: "number", fallback: 64 },
  CACHE_MEMORY_BYTES: { kind: "number", fallback: 32 * 1024 * 1024 },
  CURSOR_TTL_S: { kind: "number", fallback: 300 },
  CURSOR_MAX: { kind: "number", fallback: 32 },
  CURSOR_ID_BYTES: { kind: "number", fallback: 9 },
  AUDIT_FILE: { kind: "string", fallback: "" },
  GUARDS_DIR: { kind: "string", fallback: "" },
  MASK_RESULTS: { kind: "boolean", fallback: true },
  MASK_MIN_VALUE: { kind: "number", fallback: 8 },
  MASK_MIN_RESULT_VALUE: { kind: "number", fallback: 16 },
  PATH_HASH_LEN: { kind: "number", fallback: 12 },
  RESULT_MAX_CHARS: { kind: "number", fallback: 10000 },
  CHARS_PER_TOKEN: { kind: "number", fallback: 2 },
  RESULT_MARGIN_PCT: { kind: "number", fallback: 20 },
  RESULT_MIN_CHARS: { kind: "number", fallback: 500 },
  OUTPUT_TOKENS: { kind: "number", fallback: 25000 },
  READ_TOOL: { kind: "string", fallback: "mcp__Danaco__Read" },
  OVERFLOW_DIR_NAME: { kind: "string", fallback: "danaco-tools-results" },
  OVERFLOW_KEEP_S: { kind: "number", fallback: 2 * 86400 },
  OVERFLOW_ATTEMPTS: { kind: "number", fallback: 5 },
  LINK_DESCRIPTION_MAX: { kind: "number", fallback: 80 },
  RESULTS_DIR: { kind: "string", fallback: "" },
  SAVE_TO_ROOTS: { kind: "string", fallback: "" },
  SAVE_TO_OVERWRITE: { kind: "string", fallback: "0" },
  SAVE_PREVIEW_LINES: { kind: "number", fallback: 10 },
  SAVE_NAME_ATTEMPTS: { kind: "number", fallback: 999 },
  SESSION_NAME_MAX: { kind: "number", fallback: 80 },
  PREVIEW_ENABLED: { kind: "string", fallback: "1" },
  PREVIEW_KEEP_PER_KIND: { kind: "number", fallback: 20 },
  PREVIEW_MAX_BYTES: { kind: "number", fallback: 8 * 1024 * 1024 },
  PREVIEW_DIFF_MAX_BYTES: { kind: "number", fallback: 2 * 1024 * 1024 },
  PREVIEW_DIFFS_MAX_FILES: { kind: "number", fallback: 500 },
  PREVIEW_DIFFS_MAX_BYTES: { kind: "number", fallback: 200 * 1024 * 1024 },
  PREVIEW_PRUNE_EVERY: { kind: "number", fallback: 50 },
  PREVIEW_NAME_MAX: { kind: "number", fallback: 100 },
  PREVIEW_ROWS: { kind: "number", fallback: 10 },
  PREVIEW_TARGET_MAX: { kind: "number", fallback: 120 },
  PREVIEW_SUMMARY_MAX: { kind: "number", fallback: 160 },
});

/** Wpis grupy TOOLS_FILES czytany przez politykę ścieżek: lista chroniona z dwukropkami. */
const TOOLS_FILES_GUARD = defineGroup("TOOLS_FILES", {
  PATHS_PROTECTED: { kind: "string", fallback: "" },
});

/** Wartości grupy TOOLS_CORE po odczycie. */
type CoreSettings = Values<typeof TOOLS_CORE.members>;

// --- Odczyt grupy i wartości pochodne ---
/** Czyta grupę TOOLS_CORE z przekazanego środowiska. */
function coreSettings(env: EnvSource): CoreSettings {
  return readGroup(TOOLS_CORE, env);
}

/** Wzorzec liczby całkowitej w zmiennej hosta. */
const INTEGER_PATTERN = /^[+-]?\d+$/;

/**
 * Limit tokenów wyniku z `MAX_MCP_OUTPUT_TOKENS` (zmienna hosta); wartość pusta albo nieczytelna
 * daje wartość domyślną z ustawień.
 */
function outputTokens(env: EnvSource, fallback: number): number {
  const raw = (env["MAX_MCP_OUTPUT_TOKENS"] ?? "").trim();
  return INTEGER_PATTERN.test(raw) ? Number.parseInt(raw, 10) : fallback;
}

/**
 * Najwyższa liczba znaków wyniku przyjmowana przez Code CLI: `MAX_MCP_OUTPUT_TOKENS` razy znaki na
 * token, pomniejszone o margines procentowy, nie więcej niż sufit i nie mniej niż dolna granica.
 */
function resultLimit(env: EnvSource): number {
  const settings = coreSettings(env);
  const tokens = outputTokens(env, settings.OUTPUT_TOKENS);
  const margin = Math.min(Math.max(Math.trunc(settings.RESULT_MARGIN_PCT), 0), 90);
  const computed = Math.trunc((Math.max(tokens, 1) * Math.max(settings.CHARS_PER_TOKEN, 0.1) * (100 - margin)) / 100);
  return Math.max(settings.RESULT_MIN_CHARS, Math.min(computed, settings.RESULT_MAX_CHARS));
}

/** Nazwa narzędzia odczytu podawana w komunikatach o przelewie wyniku. */
function readToolHint(env: EnvSource): string {
  return coreSettings(env).READ_TOOL.trim() || TOOLS_CORE.members.READ_TOOL.fallback;
}

/** Czy treść wyniku przechodzi maskowanie; wyłącza je wyłącznie wartość fałszywa. */
function maskResultsEnabled(env: EnvSource): boolean {
  return coreSettings(env).MASK_RESULTS !== false;
}

/** Czy kanał podglądu jest włączony; wyłącza go wyłącznie dosłowne `0`. */
function previewEnabled(env: EnvSource): boolean {
  return coreSettings(env).PREVIEW_ENABLED.trim() !== "0";
}

/** Czy `save_to` nadpisuje istniejący plik zamiast dokładać sufiks; włącza tylko dosłowne `1`. */
function saveOverwriteEnabled(env: EnvSource): boolean {
  return coreSettings(env).SAVE_TO_OVERWRITE.trim() === "1";
}

/** Lista chroniona polityki ścieżek z grupy TOOLS_FILES, rozdzielona dwukropkami. */
function protectedPathsSetting(env: EnvSource): string {
  return readGroup(TOOLS_FILES_GUARD, env).PATHS_PROTECTED;
}

export {
  TOOLS_CORE,
  TOOLS_FILES_GUARD,
  coreSettings,
  resultLimit,
  readToolHint,
  maskResultsEnabled,
  previewEnabled,
  saveOverwriteEnabled,
  protectedPathsSetting,
};
export type { CoreSettings };
