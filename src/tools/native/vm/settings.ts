// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: ustawienia pul maszyn wirtualnych odczytywane z konfiguracji środowiska.
// Odpowiedzialność: moduł definiuje domyślne wartości liczbowe (limity czasu, progi oraz pojemności)
// i wartości wspólne pul maszyn wirtualnych oraz składa z nich pełny zestaw ustawień na podstawie
// gałęzi konfiguracji odczytanej ze źródła zmiennych środowiskowych.
// Zależności: moduł korzysta z typu EnvSource rdzenia narzędzi, z gałęzi konfiguracji modułu
// branches oraz z odczytu ustawień katalogu formy lokalnej.

import type { EnvSource } from "../core/index.ts";
import { COMMON_PREFIX, readBranch } from "./branches.ts";
import { readCatalogSettings } from "./local/settings.ts";
import type { CatalogSettings } from "./local/settings.ts";

/** Domyślne wartości liczbowe pul: limity czasu operacji, progi oraz pojemności, wyrażone w sekundach, bajtach lub sztukach. */
const NUMBERS = {
  SESSION_CHARS: 8,
  START_QUEUE_S: 21600,
  START_TIMEOUT_S: 300,
  EXEC_TIMEOUT_DEFAULT_S: 1800,
  EXEC_TIMEOUT_MAX_S: 7200,
  CLIENT_MARGIN_S: 60,
  STATUS_TIMEOUT_S: 60,
  STOP_TIMEOUT_S: 120,
  TRANSFER_TIMEOUT_S: 1800,
  INSTALL_TIMEOUT_S: 900,
  RUN_TIMEOUT_S: 300,
  SHORT_TIMEOUT_S: 120,
  TOUCH_TIMEOUT_S: 60,
  RENDER_TIMEOUT_S: 600,
  SHEET_TIMEOUT_S: 210,
  INPUT_PAUSE_MAX_S: 1,
  IMAGE_LIMIT_BYTES: 3_000_000,
  MAX_SESSIONS: 4,
  MAX_TTL_MIN: 240,
  UPLOAD_MAX_FILES: 20000,
  LISTING_MAX_FILES: 5000,
  LISTING_TIMEOUT_S: 60,
  HASH_BATCH: 100,
  HASH_TIMEOUT_S: 120,
  PLAN_SAMPLE: 12,
  START_LOG_LINES: 3,
  IDLE_SHOWN_S: 60,
  DESCRIPTION_CHARS: 160,
  CRASH_LINES: 30,
  FRAMES_KEPT: 5,
  DEVICE_CLOCK_TIMEOUT_S: 30,
  CAPTURE_CHARS: 2_000_000,
  UNAVAILABLE_CODE: 69,
  TIMEOUT_CODE: 124,
} as const;

/** Domyślne wartości wspólne pul: domyślna forma wykonania, nazwa pliku sesji, przełącznik strażnicy skilli oraz katalog dokumentacji. */
const COMMON = {
  FORM_DEFAULT: "auto",
  SESSIONS_FILE: "sessions.json",
  SKILL_GUARD: true,
  GUIDES_DIR: "",
} as const;

/** Nazwa ustawienia liczbowego ze zbioru wartości domyślnych. */
type NumberName = keyof typeof NUMBERS;

/** Pełny zestaw ustawień pul maszyn wirtualnych złożony z wartości liczbowych, wspólnych oraz ustawień katalogu. */
interface VmSettings {
  numbers: Record<NumberName, number>;
  /** `auto`, `local` albo `cloud`; inna wartość działa jak `auto`. */
  formDefault: string;
  sessionsFile: string;
  skillGuard: boolean;
  /** Katalog dokumentacji środowisk; pusty oznacza katalog `guides` programu. */
  guidesDir: string;
  catalog: CatalogSettings;
}

/**
 * Czyta ustawienia pul maszyn wirtualnych z przekazanego źródła zmiennych środowiskowych.
 * Wartości pochodzą z konfiguracji Operatora; agent nie dysponuje parametrem zmieniającym te ustawienia.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są gałęzie konfiguracji.
 * @returns Pełny zestaw ustawień obejmujący wartości liczbowe, wspólne oraz ustawienia katalogu.
 */
function readVmSettings(env: EnvSource): VmSettings {
  const common = readBranch(env, COMMON_PREFIX, COMMON);
  return {
    numbers: readBranch(env, COMMON_PREFIX, NUMBERS),
    formDefault: common.FORM_DEFAULT.toLowerCase(),
    sessionsFile: common.SESSIONS_FILE,
    skillGuard: common.SKILL_GUARD,
    guidesDir: common.GUIDES_DIR,
    catalog: readCatalogSettings(env),
  };
}

export { NUMBERS, COMMON, readVmSettings };
export type { VmSettings, NumberName };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
