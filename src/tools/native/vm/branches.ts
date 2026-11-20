// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource } from "../core/index.ts";

/** Gałęzie konfiguracji: wspólna, forma lokalna i forma chmury. */
const COMMON_PREFIX = "DANACO_TOOLS_VM_";
const LOCAL_PREFIX = "DANACO_VM_LOCAL_";
const CLOUD_PREFIX = "DANACO_VM_CLOUD_";

type Setting = number | string | boolean;
type SettingDefaults = Readonly<Record<string, Setting>>;
type Branch<T extends SettingDefaults> = { -readonly [K in keyof T]: T[K] extends number ? number : T[K] extends boolean ? boolean : string };

const FALSE_WORDS = ["0", "false", "off", "no", "nie"];
const TRUE_WORDS = ["1", "true", "on", "yes", "tak"];

function settingOf(raw: string, fallback: Setting): Setting {
  if (typeof fallback === "number") {
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  }
  if (typeof fallback === "boolean") {
    const word = raw.toLowerCase();
    if (FALSE_WORDS.includes(word)) return false;
    return TRUE_WORDS.includes(word) ? true : fallback;
  }
  return raw;
}

/** Zmienna `<przedrostek><NAZWA>`; wartość pusta albo nieczytelna daje wartość domyślną. */
function readBranch<T extends SettingDefaults>(env: EnvSource, prefix: string, defaults: T): Branch<T> {
  const values: Record<string, Setting> = {};
  for (const [name, fallback] of Object.entries(defaults)) {
    const raw = (env[prefix + name] ?? "").trim();
    values[name] = raw === "" ? fallback : settingOf(raw, fallback);
  }
  return values as Branch<T>;
}

export { COMMON_PREFIX, LOCAL_PREFIX, CLOUD_PREFIX, readBranch };
export type { Setting, SettingDefaults, Branch };
