// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu lsp. Odpowiada za grupę zmiennych DANACO_TOOLS_LSP_* z wartościami
// domyślnymi pierwowzoru, za odczyt listy ścieżek chronionych wspólnej z podsystemem files oraz za
// środowisko procesów potomnych budowane z przekazanego środowiska.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Grupa zmiennych podsystemu ---
/**
 * Grupa TOOLS_LSP: każda liczba z pierwowzoru jest tu zmienną z tą samą wartością domyślną.
 * `SERVERS=off` wyłącza uruchamianie serwerów języków i zostawia analizę lokalną.
 */
const TOOLS_LSP = defineGroup("TOOLS_LSP", {
  SERVERS: { kind: "string", fallback: "auto" },
  IDLE_S: { kind: "number", fallback: 300 },
  MAX_SERVERS: { kind: "number", fallback: 4 },
  REAP_INTERVAL_S: { kind: "number", fallback: 15 },
  INITIALIZE_TIMEOUT_S: { kind: "number", fallback: 40 },
  REQUEST_TIMEOUT_S: { kind: "number", fallback: 20 },
  CLOSE_GRACE_S: { kind: "number", fallback: 2 },
  WRITE_QUEUE_LIMIT: { kind: "number", fallback: 512 },
  STDERR_KEEP_LINES: { kind: "number", fallback: 20 },
  MAX_FILE_BYTES: { kind: "number", fallback: 1_000_000 },
  MAX_FILES: { kind: "number", fallback: 20_000 },
  CTAGS_TIMEOUT_S: { kind: "number", fallback: 20 },
  PYTHON_TIMEOUT_S: { kind: "number", fallback: 20 },
  PREVIEW_FIRST: { kind: "number", fallback: 5 },
  DEFAULT_LIMIT: { kind: "number", fallback: 100 },
  SEARCH_DEFAULT_LIMIT: { kind: "number", fallback: 50 },
  LIMIT_MAX: { kind: "number", fallback: 500 },
  DEFAULT_TIMEOUT_S: { kind: "number", fallback: 20 },
  TIMEOUT_MAX_S: { kind: "number", fallback: 120 },
  LINE_MAX: { kind: "number", fallback: 10_000_000 },
  COLUMN_MAX: { kind: "number", fallback: 100_000 },
  QUERY_MAX_CHARS: { kind: "number", fallback: 500 },
  TEXT_PREVIEW_CHARS: { kind: "number", fallback: 200 },
  MESSAGE_MAX_CHARS: { kind: "number", fallback: 500 },
});

/**
 * Grupa TOOLS_FILES czytana tylko w zakresie listy ścieżek chronionych; definicja jest czysta
 * (bez rejestracji), więc nie koliduje z podsystemem files.
 */
const PROTECTED_PATHS_GROUP = defineGroup("TOOLS_FILES", {
  PATHS_PROTECTED: { kind: "string", fallback: "" },
});

/** Odczytane wartości grupy TOOLS_LSP. */
type LspSettings = ReturnType<typeof readLspSettings>;

// --- Odczyt ustawień ---
/**
 * Czyta ustawienia podsystemu ze środowiska. Wartości liczbowe ujemne albo zerowe tam, gdzie
 * pierwowzór wymagał co najmniej 1 (`IDLE_S`, `MAX_SERVERS`), są podnoszone do 1.
 */
function readLspSettings(env: EnvSource) {
  const values = readGroup(TOOLS_LSP, env);
  return {
    ...values,
    IDLE_S: Math.max(1, Math.floor(values.IDLE_S)),
    MAX_SERVERS: Math.max(1, Math.floor(values.MAX_SERVERS)),
    serversEnabled: values.SERVERS.trim().toLowerCase() !== "off",
  };
}

/**
 * Czyta dodatkowe ścieżki chronione z `DANACO_TOOLS_FILES_PATHS_PROTECTED`; lista jest
 * rozdzielona dwukropkami, puste pozycje są pomijane.
 */
function readProtectedEntries(env: EnvSource): string[] {
  return readGroup(PROTECTED_PATHS_GROUP, env)
    .PATHS_PROTECTED.split(":")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

// --- Środowisko procesów potomnych ---
/** Nazwy zmiennych systemowych przekazywanych procesom potomnym. */
const COMMAND_NAMES: ReadonlySet<string> = new Set(["PATH", "HOME", "USER", "LOGNAME", "LANG", "LANGUAGE", "LC_ALL", "TERM", "TZ", "TMPDIR", "SHELL", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR"]);
/** Przedrostki nazw zmiennych przekazywanych procesom potomnym. */
const COMMAND_PREFIXES = ["LC_"] as const;
/** Fragmenty nazw niosących poświadczenie; taka zmienna nie jest przekazywana. */
const BLOCKED_FRAGMENTS = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY", "PRIVATE_KEY", "AUTH"] as const;

/** Środowisko procesu potomnego: zmienne z listy dozwolonej, bez nazw poświadczeń. */
function commandEnvironment(env: EnvSource): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const upper = name.toUpperCase();
    if (BLOCKED_FRAGMENTS.some((fragment) => upper.includes(fragment))) continue;
    if (COMMAND_NAMES.has(name) || COMMAND_PREFIXES.some((prefix) => name.startsWith(prefix))) result[name] = value;
  }
  return result;
}

export { TOOLS_LSP, PROTECTED_PATHS_GROUP, COMMAND_NAMES, COMMAND_PREFIXES, BLOCKED_FRAGMENTS, readLspSettings, readProtectedEntries, commandEnvironment };
export type { LspSettings };
