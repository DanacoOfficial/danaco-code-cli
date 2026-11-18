// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł środowiska poleceń cron. Odpowiada za zestaw zmiennych procesu polecenia.

import type { EnvSource } from "../../config/index.ts";

// --- Zestaw dozwolonych nazw ---
/** Zmienne systemowe hosta przekazywane poleceniu. */
const COMMAND_NAMES: ReadonlySet<string> = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "TERM",
  "TZ",
  "TMPDIR",
  "SHELL",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
]);

/** Prefiksy nazw przekazywanych poleceniu. */
const COMMAND_PREFIXES: readonly string[] = ["LC_"];

/** Nazwy przepuszczane mimo fragmentu poświadczeń. */
const PASSTHROUGH_NAMES: ReadonlySet<string> = new Set(["MAX_MCP_OUTPUT_TOKENS"]);

/** Fragmenty nazw oznaczające poświadczenie. */
const BLOCKED_FRAGMENTS: readonly string[] = [
  "TOKEN",
  "SECRET",
  "PASSWORD",
  "PASSWD",
  "CREDENTIAL",
  "API_KEY",
  "APIKEY",
  "PRIVATE_KEY",
  "AUTH",
];

/** Prefiksy rodziny ustawień narzędzi. */
const FAMILY_PREFIXES: readonly string[] = [
  "DCC_TOOLS_",
  "DANACO_CODE_CLI_TOOLS_",
  "DANACO_TOOLS_",
];

// --- Rozpoznanie poświadczeń i budowa środowiska ---
/** Czy nazwa niesie poświadczenie; w rodzinie ustawień liczą się tylko całe człony. */
function isCredentialName(name: string): boolean {
  if (PASSTHROUGH_NAMES.has(name)) return false;
  const upper = name.toUpperCase();
  if (!FAMILY_PREFIXES.some((prefix) => name.startsWith(prefix)))
    return BLOCKED_FRAGMENTS.some((fragment) => upper.includes(fragment));
  const segments = upper.split("_");
  for (const fragment of BLOCKED_FRAGMENTS) {
    const parts = fragment.split("_");
    for (let index = 0; index + parts.length <= segments.length; index++)
      if (parts.every((part, offset) => segments[index + offset] === part)) return true;
  }
  return false;
}

/** Środowisko polecenia: zmienne systemowe i prefiks `LC_`, bez poświadczeń. */
function commandEnvironment(source: EnvSource): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || isCredentialName(name)) continue;
    if (COMMAND_NAMES.has(name) || COMMAND_PREFIXES.some((prefix) => name.startsWith(prefix))) result[name] = value;
  }
  return result;
}

export { commandEnvironment, isCredentialName };
