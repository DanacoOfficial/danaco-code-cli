// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource } from "../core/index.ts";

/** Przedrostek zmiennych Operatora programu vm. */
const PREFIX = "DANACO_TOOLS_VM_";

/** Wartości domyślne ustawień liczbowych: czasy w sekundach, limity znaków, bajtów i liczby pozycji. */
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
  CAPTURE_CHARS: 2_000_000,
  SYNC_INTERVAL_S: 600,
  SYNC_TIMEOUT_S: 300,
} as const;

type NumberName = keyof typeof NUMBERS;

interface VmSettings {
  numbers: Record<NumberName, number>;
  client: string;
  catalogDir: string;
  catalogMode: string;
  nexusHost: string;
  nexusCatalog: string;
  skillGuard: boolean;
}

function numberOf(env: EnvSource, name: NumberName): number {
  const raw = env[PREFIX + name];
  const value = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : NUMBERS[name];
}

function textOf(env: EnvSource, name: string, fallback: string): string {
  const raw = env[PREFIX + name];
  return raw === undefined || raw === "" ? fallback : raw;
}

/** Czyta ustawienia Operatora z przekazanego środowiska; agent nie ma parametru, który je zmienia. */
function readVmSettings(env: EnvSource): VmSettings {
  const numbers = {} as Record<NumberName, number>;
  for (const name of Object.keys(NUMBERS) as NumberName[]) numbers[name] = numberOf(env, name);
  return {
    numbers,
    client: textOf(env, "CLIENT", "danaco-vm"),
    catalogDir: textOf(env, "CATALOG_DIR", ""),
    catalogMode: textOf(env, "CATALOG_MODE", "").toLowerCase(),
    nexusHost: textOf(env, "NEXUS_HOST", "danaco-nexus"),
    nexusCatalog: textOf(env, "NEXUS_CATALOG", "/danaco-nexus/danaco-programs/catalog"),
    skillGuard: !["0", "false", "off"].includes(textOf(env, "SKILL_GUARD", "1").toLowerCase()),
  };
}

export { PREFIX, NUMBERS, readVmSettings };
export type { VmSettings, NumberName };
