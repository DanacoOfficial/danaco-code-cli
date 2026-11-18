// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu zadań. Odpowiada za grupę zmiennych TOOLS_TASKS: limity pól,
// przełączniki tablicy i kopii Code CLI, katalogi oraz parametry kursorów i blokady pliku.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";

// --- Grupa zmiennych TOOLS_TASKS ---
/**
 * Grupa zmiennych podsystemu zadań. Każda liczba pierwowzoru jest tu zmienną z tą samą wartością
 * domyślną; zmienne katalogów są opcjonalne (brak oznacza katalog wyliczany z sesji).
 */
const TASKS_SETTINGS = defineGroup("TOOLS_TASKS", {
  MAX: { kind: "number", fallback: 500 },
  HISTORY_KEEP: { kind: "number", fallback: 50 },
  LIST_DONE_DAYS: { kind: "number", fallback: 7 },
  LIST_FORMAT: { kind: "string", fallback: "compact" },
  AUTO_UNBLOCK: { kind: "boolean", fallback: true },
  BOARD_SYNC: { kind: "boolean", fallback: true },
  DEDUPE: { kind: "boolean", fallback: false },
  NATIVE_SYNC: { kind: "boolean", fallback: true },
  PROGRESS_BAR: { kind: "boolean", fallback: true },
  DIR: { kind: "optional" },
  NATIVE_DIR: { kind: "optional" },
  CURSOR_PAGE: { kind: "number", fallback: 50 },
  CURSOR_TTL_S: { kind: "number", fallback: 300 },
  CURSOR_MAX: { kind: "number", fallback: 32 },
  ETAG_LEN: { kind: "number", fallback: 12 },
  SUBJECT_MAX: { kind: "number", fallback: 300 },
  DESCRIPTION_MAX: { kind: "number", fallback: 20000 },
  SHORT_MAX: { kind: "number", fallback: 400 },
  TAGS_MAX: { kind: "number", fallback: 20 },
  TAG_MAX: { kind: "number", fallback: 40 },
  ID_DIGITS_MAX: { kind: "number", fallback: 9 },
  REF_MAX: { kind: "number", fallback: 31 },
  DUE_MAX: { kind: "number", fallback: 40 },
  METADATA_MAX_CHARS: { kind: "number", fallback: 8192 },
  ASSIGNEE_MAX: { kind: "number", fallback: 80 },
  DONE_SUMMARY_MAX: { kind: "number", fallback: 300 },
  ESTIMATE_MAX: { kind: "number", fallback: 100000 },
  PROGRESS_MAX: { kind: "number", fallback: 100 },
  BATCH_MAX: { kind: "number", fallback: 200 },
  LIST_LIMIT_MAX: { kind: "number", fallback: 10000 },
  LIST_OFFSET_MAX: { kind: "number", fallback: 1000000 },
  REV_MAX: { kind: "number", fallback: 1000000000 },
  WARN_CLIP: { kind: "number", fallback: 190 },
  PROGRESS_BAR_WIDTH: { kind: "number", fallback: 10 },
  SHOWN_IDS_MAX: { kind: "number", fallback: 10 },
  SESSION_NAME_MAX: { kind: "number", fallback: 80 },
  LOCK_TIMEOUT_MS: { kind: "number", fallback: 5000 },
  LOCK_STALE_MS: { kind: "number", fallback: 30000 },
  LOCK_RETRY_MS: { kind: "number", fallback: 20 },
});

/** Odczytane wartości grupy TOOLS_TASKS. */
type TasksSettings = Values<typeof TASKS_SETTINGS.members>;

// --- Odczyt ustawień ze środowiska ---
/** Czyta ustawienia podsystemu zadań z podanego środowiska (środowisko kontekstu narzędzia). */
function readTasksSettings(env: EnvSource): TasksSettings {
  return readGroup(TASKS_SETTINGS, env);
}

export { TASKS_SETTINGS, readTasksSettings };
export type { TasksSettings };
