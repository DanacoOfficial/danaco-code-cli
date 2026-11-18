// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu vm. Odpowiada za grupę zmiennych TOOLS_VM: limity wyników,
// czasy klienta danaco-vm, zakresy pól wejścia i położenie katalogu programów z vms.json.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource, Values } from "../../config/index.ts";
import type { VmRuntime } from "./types.ts";

// --- Grupa zmiennych TOOLS_VM ---
/**
 * Grupa zmiennych podsystemu vm. Każda liczba pierwowzoru jest tu zmienną z tą samą wartością
 * domyślną: czasy klienta w sekundach, limity znaków i bajtów, zakresy pól oraz katalog programów.
 */
const TOOLS_VM = defineGroup("TOOLS_VM", {
  CLIENT: { kind: "string", fallback: "danaco-vm" },
  RESULT_LIMIT: { kind: "number", fallback: 10000 },
  IMAGE_LIMIT_BYTES: { kind: "number", fallback: 3_000_000 },
  SUMMARY_CHARS: { kind: "number", fallback: 160 },
  JOB_MAX_CHARS: { kind: "number", fallback: 120 },
  JOB_SESSION_CHARS: { kind: "number", fallback: 8 },
  TEXT_MAX_CHARS: { kind: "number", fallback: 4096 },
  COMMAND_MAX_CHARS: { kind: "number", fallback: 20000 },
  PATHS_MAX: { kind: "number", fallback: 100 },
  ACTIONS_MAX: { kind: "number", fallback: 50 },
  COORDINATE_MAX: { kind: "number", fallback: 10000 },
  WAIT_MAX_S: { kind: "number", fallback: 86400 },
  SHEET_WAIT_MAX_S: { kind: "number", fallback: 3600 },
  EXEC_TIMEOUT_MAX_S: { kind: "number", fallback: 7200 },
  EXEC_TIMEOUT_DEFAULT_S: { kind: "number", fallback: 1800 },
  CLIENT_MARGIN_S: { kind: "number", fallback: 60 },
  STATUS_TIMEOUT_S: { kind: "number", fallback: 60 },
  START_TIMEOUT_S: { kind: "number", fallback: 300 },
  STOP_TIMEOUT_S: { kind: "number", fallback: 120 },
  TRANSFER_TIMEOUT_S: { kind: "number", fallback: 1800 },
  INSTALL_TIMEOUT_S: { kind: "number", fallback: 900 },
  RUN_TIMEOUT_S: { kind: "number", fallback: 300 },
  SHORT_TIMEOUT_S: { kind: "number", fallback: 120 },
  TOUCH_TIMEOUT_S: { kind: "number", fallback: 60 },
  RENDER_TIMEOUT_S: { kind: "number", fallback: 600 },
  SHEET_WAIT_DEFAULT_S: { kind: "number", fallback: 90 },
  SHEET_MARGIN_S: { kind: "number", fallback: 120 },
  PAUSE_MAX_S: { kind: "number", fallback: 60 },
  PAUSE_DEFAULT_S: { kind: "number", fallback: 1 },
  CLICK_BUTTON_MAX: { kind: "number", fallback: 3 },
  TYPE_MAX_CHARS: { kind: "number", fallback: 5000 },
  TOUCH_TYPE_MAX_CHARS: { kind: "number", fallback: 2000 },
  KEY_MAX_CHARS: { kind: "number", fallback: 60 },
  PACKAGE_MAX_CHARS: { kind: "number", fallback: 300 },
  FILTER_MAX_CHARS: { kind: "number", fallback: 500 },
  PROFILE_MAX_CHARS: { kind: "number", fallback: 40 },
  ANDROID_PROFILE_MAX_CHARS: { kind: "number", fallback: 20 },
  FRAMES_MAX_CHARS: { kind: "number", fallback: 40 },
  RESOLUTION_MAX_CHARS: { kind: "number", fallback: 20 },
  FORMAT_MAX_CHARS: { kind: "number", fallback: 10 },
  QUALITY_MAX_CHARS: { kind: "number", fallback: 20 },
  LOGCAT_LINES_MAX: { kind: "number", fallback: 100000 },
  SAMPLES_MAX: { kind: "number", fallback: 100000 },
  FPS_MAX: { kind: "number", fallback: 240 },
  CRF_MAX: { kind: "number", fallback: 63 },
  TIMEOUT_EXIT_CODE: { kind: "number", fallback: 124 },
  MISSING_CLIENT_EXIT_CODE: { kind: "number", fallback: 127 },
  CATALOG_DIR: { kind: "optional" },
  CATALOG_MODE: { kind: "optional" },
  NEXUS_HOST: { kind: "string", fallback: "danaco-nexus" },
  NEXUS_CATALOG: { kind: "string", fallback: "/danaco-nexus/danaco-programs/catalog" },
  GROUP_LIMIT: { kind: "number", fallback: 500 },
  SKILL_MARGIN: { kind: "number", fallback: 700 },
  SKILL_MIN_ROOM: { kind: "number", fallback: 1000 },
  PREVIEW_ENABLED: { kind: "boolean", fallback: true },
  SYNC_INTERVAL_S: { kind: "number", fallback: 600 },
  SYNC_RETRY_S: { kind: "number", fallback: 180 },
  SYNC_TIMEOUT_S: { kind: "number", fallback: 300 },
});

/** Odczytane wartości grupy TOOLS_VM. */
type VmSettings = Values<typeof TOOLS_VM.members>;

// --- Odczyt ustawień ---
/** Czyta ustawienia podsystemu z podanego środowiska; brak zmiennej daje wartość domyślną. */
function readVmSettings(env: EnvSource): VmSettings {
  return readGroup(TOOLS_VM, env);
}

/** Środowisko wykonania podsystemu z przekazanego źródła zmiennych (kontekst wywołania). */
function vmRuntime(env: EnvSource): VmRuntime {
  return { settings: readVmSettings(env), env };
}

export { TOOLS_VM, readVmSettings, vmRuntime };
export type { VmSettings };
