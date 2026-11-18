// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu session. Odpowiada za grupę zmiennych TOOLS_SESSION: każda liczba
// i każdy przełącznik pierwowzoru (Status, Report) jest tu zmienną z tą samą wartością domyślną.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";

// --- Grupa zmiennych podsystemu ---
/**
 * Zmienne podsystemu session. Nazwa pełna to `DANACO_TOOLS_SESSION_<KLUCZ>`; wartości domyślne
 * odpowiadają stałym pierwowzoru (status.py, report.py, session_summary.py, activity.py, cache.py).
 */
const TOOLS_SESSION = defineGroup("TOOLS_SESSION", {
  STATUS_ENABLED: { kind: "boolean", fallback: true },
  REPORT_ENABLED: { kind: "boolean", fallback: true },
  ACTIVITY_LINES_DEFAULT: { kind: "number", fallback: 10 },
  ACTIVITY_LINES_MAX: { kind: "number", fallback: 50 },
  OWN_ROWS_SLACK: { kind: "number", fallback: 500 },
  PROGRESS_MAX: { kind: "number", fallback: 80 },
  JOBS_FINISHED_SHOWN: { kind: "number", fallback: 5 },
  TAIL_BYTES: { kind: "number", fallback: 64 * 1024 },
  SCAN_LIMIT: { kind: "number", fallback: 20 * 1024 * 1024 },
  RUNNING_KEEP: { kind: "number", fallback: 200 },
  TEXT_LIMIT: { kind: "number", fallback: 200 },
  ROW_LIMIT: { kind: "number", fallback: 200 },
  STATUS_WIDTH: { kind: "number", fallback: 10 },
  TOOL_WIDTH: { kind: "number", fallback: 13 },
  TITLE_MAX: { kind: "number", fallback: 120 },
  SUMMARY_MAX: { kind: "number", fallback: 600 },
  ITEM_TEXT_MAX: { kind: "number", fallback: 500 },
  ITEM_REF_MAX: { kind: "number", fallback: 200 },
  ITEMS_PER_CALL: { kind: "number", fallback: 50 },
  REPORT_MAX_LINES: { kind: "number", fallback: 40 },
  TARGETS_SHOWN: { kind: "number", fallback: 3 },
  STATS_TOOLS_SHOWN: { kind: "number", fallback: 10 },
  REPORT_AUTOSAVE: { kind: "boolean", fallback: true },
  REPORT_EXPORT_FORMAT: { kind: "string", fallback: "md" },
  EXPORT_EVENTS_MAX: { kind: "number", fallback: 50 },
  ACTIVITY_STATUSES_MAX: { kind: "number", fallback: 8 },
  ACTIVITY_TOOLS_MAX: { kind: "number", fallback: 30 },
  ACTIVITY_LIMIT_DEFAULT: { kind: "number", fallback: 50 },
  ACTIVITY_LIMIT_MAX: { kind: "number", fallback: 500 },
  ETAG_LEN: { kind: "number", fallback: 12 },
  CURSOR_TTL_S: { kind: "number", fallback: 300 },
  CURSOR_MAX: { kind: "number", fallback: 32 },
  TASKS_DIR: { kind: "optional" },
  RESULTS_DIR: { kind: "optional" },
  COPY_DIR: { kind: "optional" },
  JOBS_FILE: { kind: "string", fallback: "jobs.json" },
  AGENTS_FILE: { kind: "string", fallback: "agents.json" },
});

/** Wartości grupy TOOLS_SESSION po odczycie ze środowiska. */
type SessionSettings = Values<typeof TOOLS_SESSION.members>;

// --- Odczyt ustawień ---
/**
 * Czyta ustawienia podsystemu z przekazanego środowiska wywołania. Wartości błędne zastępuje
 * domyślnymi zgodnie z regułami modułu konfiguracji.
 */
function sessionSettings(env: EnvSource): SessionSettings {
  return readGroup(TOOLS_SESSION, env);
}

export { TOOLS_SESSION, sessionSettings };
export type { SessionSettings };
