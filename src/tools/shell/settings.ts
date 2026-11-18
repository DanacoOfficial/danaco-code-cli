// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu shell. Odpowiada za grupę zmiennych TOOLS_SHELL
// (DANACO_TOOLS_SHELL_<NAZWA>) i stałe reguły 3 sekund: liczby i progi pierwowzoru są zmiennymi
// z wartością domyślną, a logika narzędzi czyta wyłącznie odczytane wartości.

import path from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";

// --- Reguła 3 sekund ---
/** Stały czas pierwszego planu Bash i PowerShell w sekundach; potem polecenie działa w tle. */
const FOREGROUND_S = 3;

/** Najdłuższe czekanie jednego wywołania Jobs i Monitor w sekundach. */
const WAIT_MAX_S = 3;

// --- Grupa zmiennych podsystemu shell ---
/**
 * Grupa `TOOLS_SHELL`. Czasy w sekundach albo milisekundach według końcówki nazwy, rozmiary w
 * bajtach, długości w znakach; wartość 0 w sufitach `LIMIT_*` oznacza brak sufitu.
 */
const TOOLS_SHELL = defineGroup("TOOLS_SHELL", {
  JOBS_WAIT_MAX_S: { kind: "number", fallback: 3 },
  JOBS_DIR: { kind: "string", fallback: "" },
  JOBS_MAX: { kind: "number", fallback: 8 },
  JOBS_KEEP_DAYS: { kind: "number", fallback: 2 },
  JOBS_STALL_S: { kind: "number", fallback: 300 },
  JOBS_NOTIFY: { kind: "string", fallback: "exit" },
  PROGRESS_REGEX: { kind: "string", fallback: "" },
  ENV_ALLOWED: { kind: "list", fallback: ["DANACO_SESSION", "TMPDIR"] },
  OUTPUT_MODE: { kind: "string", fallback: "auto" },
  OUTPUT_MAX_CHARS: { kind: "number", fallback: 4000 },
  RESULT_MAX_CHARS: { kind: "number", fallback: 10000 },
  OUTPUT_HEAD_RATIO: { kind: "number", fallback: 0.375 },
  COLLAPSE_REPEATS: { kind: "boolean", fallback: true },
  STRIP_ANSI: { kind: "boolean", fallback: true },
  COLLAPSE_CR: { kind: "boolean", fallback: true },
  FOREGROUND: { kind: "boolean", fallback: true },
  TIMEOUT_MAX_S: { kind: "number", fallback: 86400 },
  LIMIT_MEM_MB: { kind: "number", fallback: 0 },
  LIMIT_CPU_S: { kind: "number", fallback: 0 },
  QUIET_ON_SUCCESS: { kind: "boolean", fallback: false },
  USAGE: { kind: "boolean", fallback: true },
  FOLLOW: { kind: "boolean", fallback: false },
  POWERSHELL_PATH: { kind: "string", fallback: "" },
  POWERSHELL_FALLBACK: { kind: "string", fallback: "/danaco-nexus/danaco-programs/bin/pwsh" },
  COMMAND_MAX_CHARS: { kind: "number", fallback: 100000 },
  STDIN_MAX_CHARS: { kind: "number", fallback: 1000000 },
  ENV_VALUE_MAX_CHARS: { kind: "number", fallback: 4096 },
  PATH_MAX_CHARS: { kind: "number", fallback: 4096 },
  LABEL_MAX_CHARS: { kind: "number", fallback: 80 },
  DESCRIPTION_MAX_CHARS: { kind: "number", fallback: 200 },
  SHELL_NAME_MAX_CHARS: { kind: "number", fallback: 32 },
  JOB_ID_MAX_CHARS: { kind: "number", fallback: 40 },
  REGEX_MAX_CHARS: { kind: "number", fallback: 500 },
  PROGRESS_REGEX_MAX_CHARS: { kind: "number", fallback: 200 },
  FILTER_CONTEXT_MAX: { kind: "number", fallback: 20 },
  FILTER_MATCH_MAX: { kind: "number", fallback: 2000 },
  NICE_MAX: { kind: "number", fallback: 19 },
  LIMIT_VALUE_MAX: { kind: "number", fallback: 1000000 },
  GRACE_MAX_S: { kind: "number", fallback: 60 },
  TERM_GRACE_S: { kind: "number", fallback: 5 },
  CANCEL_GRACE_S: { kind: "number", fallback: 3 },
  OLDER_THAN_MAX_S: { kind: "number", fallback: 1000000000 },
  SINCE_MAX: { kind: "number", fallback: 1000000000000 },
  WAIT_S_INPUT_MAX: { kind: "number", fallback: 86400 },
  MONITOR_MAX_LINES: { kind: "number", fallback: 50 },
  MONITOR_LINES_CEILING: { kind: "number", fallback: 500 },
  MONITOR_READ_LIMIT: { kind: "number", fallback: 262144 },
  MONITOR_LINE_MAX_CHARS: { kind: "number", fallback: 500 },
  POLL_MS: { kind: "number", fallback: 250 },
  CANCEL_POLL_MS: { kind: "number", fallback: 250 },
  READ_CAP: { kind: "number", fallback: 4194304 },
  READ_HEAD: { kind: "number", fallback: 1048576 },
  PROGRESS_WINDOW: { kind: "number", fallback: 16384 },
  PROGRESS_COUNT_MAX_BYTES: { kind: "number", fallback: 67108864 },
  SUMMARY_LINES: { kind: "number", fallback: 8 },
  HANDOFF_TAIL_CHARS: { kind: "number", fallback: 1500 },
  TAIL_LINES: { kind: "number", fallback: 5 },
  STARTUP_GRACE_S: { kind: "number", fallback: 30 },
  READY_TIMEOUT_S: { kind: "number", fallback: 15 },
  STOP_PGID_RETRIES: { kind: "number", fallback: 50 },
  STOP_PGID_POLL_MS: { kind: "number", fallback: 20 },
  PROTECTED_PATHS: { kind: "list", fallback: ["/etc/danaco/secrets"] },
  PROTECTED_SEGMENTS: { kind: "list", fallback: [".sekrety", ".ssh", ".gnupg"] },
});

/** Odczytane wartości grupy `TOOLS_SHELL`; typy wynikają z definicji. */
type ShellSettings = Values<typeof TOOLS_SHELL.members>;

// --- Odczyt ustawień i katalog zadań ---
/** Czyta ustawienia podsystemu z przekazanego środowiska. */
function readShellSettings(env: EnvSource): ShellSettings {
  return readGroup(TOOLS_SHELL, env);
}

/** Zmienne wskazujące katalog tymczasowy w kolejności sprawdzania. */
const TEMPORARY_VARIABLES = ["TMPDIR", "TEMP", "TMP"];

/** Katalog tymczasowy, gdy przekazane środowisko go nie wskazuje. */
const TEMPORARY_FALLBACK = "/tmp";

/** Katalog tymczasowy z przekazanego środowiska (TMPDIR, TEMP, TMP), inaczej `/tmp`. */
function temporaryDirectory(env: EnvSource): string {
  for (const name of TEMPORARY_VARIABLES) {
    const value = env[name];
    if (value !== undefined && value !== "") return value;
  }
  return TEMPORARY_FALLBACK;
}

/**
 * Katalog zadań: `JOBS_DIR`, a gdy pusty `<katalog tymczasowy>/danaco-tools/shell-jobs` według
 * przekazanego środowiska.
 */
function jobsDirectory(settings: ShellSettings, env: EnvSource): string {
  if (settings.JOBS_DIR !== "") return settings.JOBS_DIR;
  return path.join(temporaryDirectory(env), "danaco-tools", "shell-jobs");
}

/**
 * Sufit `wait_s`: `WAIT_MAX_S`, które `JOBS_WAIT_MAX_S` może wyłącznie skrócić; nie mniej niż 0.
 */
function waitCeilingSeconds(settings: ShellSettings): number {
  return Math.max(0, Math.min(WAIT_MAX_S, Math.floor(settings.JOBS_WAIT_MAX_S)));
}

export { FOREGROUND_S, WAIT_MAX_S, TOOLS_SHELL, readShellSettings, temporaryDirectory, jobsDirectory, waitCeilingSeconds };
export type { ShellSettings };
