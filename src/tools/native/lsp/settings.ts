// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import type { EnvSource } from "../core/index.ts";

const PREFIX = "DANACO_TOOLS_LSP_";

/** Ustawienia Operatora programu `lsp`; agent nie ma parametru, który je zmienia. */
interface LspSettings {
  /** `null` oznacza wszystkie serwery, pusty zbiór wyłącza serwery języka. */
  allowedServers: ReadonlySet<string> | null;
  idleMs: number;
  maxServers: number;
  timeoutS: number;
  timeoutMaxS: number;
  indexMaxFiles: number;
  fileBytesMax: number;
  /** Polecenia serwerów narzucone przez Operatora: język → polecenie z argumentami. */
  commands: Readonly<Record<string, readonly string[]>>;
  /** Opcje inicjalizacji serwera (`initializationOptions`) narzucone przez Operatora: język → obiekt JSON. */
  initOptions: Readonly<Record<string, unknown>>;
  /** Czas, przez który serwer z nieudanym uruchomieniem nie jest uruchamiany ponownie. */
  retryMs: number;
}

function numberSetting(env: EnvSource, name: string, fallback: number, minimum: number): number {
  const raw = env[PREFIX + name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= minimum ? value : fallback;
}

function allowedServers(env: EnvSource): ReadonlySet<string> | null {
  const raw = (env[PREFIX + "SERVERS"] ?? "").trim().toLowerCase();
  if (raw === "" || raw === "all" || raw === "on") return null;
  if (raw === "off" || raw === "none") return new Set();
  return new Set(raw.split(/[\s,:;]+/).filter((item) => item !== ""));
}

function serverCommands(env: EnvSource): Record<string, readonly string[]> {
  const commands: Record<string, readonly string[]> = {};
  const marker = PREFIX + "COMMAND_";
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(marker) || value === undefined || value.trim() === "") continue;
    commands[name.slice(marker.length).toLowerCase()] = value.trim().split(/\s+/);
  }
  return commands;
}

function initOptions(env: EnvSource): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  const marker = PREFIX + "INIT_";
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(marker) || value === undefined) continue;
    try {
      options[name.slice(marker.length).toLowerCase()] = JSON.parse(value);
    } catch {
      continue;
    }
  }
  return options;
}

/** Czyta ustawienia ze zmiennych `DANACO_TOOLS_LSP_<NAZWA>`; wartość błędna daje wartość domyślną. */
function readLspSettings(env: EnvSource): LspSettings {
  return {
    allowedServers: allowedServers(env),
    idleMs: numberSetting(env, "IDLE_S", 600, 1) * 1000,
    maxServers: Math.floor(numberSetting(env, "MAX_SERVERS", 4, 1)),
    timeoutS: numberSetting(env, "TIMEOUT_S", 20, 0.05),
    timeoutMaxS: numberSetting(env, "TIMEOUT_MAX_S", 120, 1),
    indexMaxFiles: Math.floor(numberSetting(env, "INDEX_MAX_FILES", 20000, 1)),
    fileBytesMax: Math.floor(numberSetting(env, "FILE_BYTES_MAX", 1048576, 1024)),
    commands: serverCommands(env),
    initOptions: initOptions(env),
    retryMs: numberSetting(env, "RETRY_S", 300, 0) * 1000,
  };
}

export { readLspSettings };
export type { LspSettings };
