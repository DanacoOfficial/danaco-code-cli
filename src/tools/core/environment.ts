// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł środowiska rdzenia narzędzi. Odpowiada za kontekst uruchomienia (środowisko, zegar,
// katalog roboczy, sesja), katalog tymczasowy, identyfikator i katalog sesji odtwarzany po
// skrócie identyfikatora oraz filtr zmiennych niosących poświadczenia.

import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, dirname, join, normalize } from "node:path";
import type { Clock } from "../../shared/index.ts";
import type { EnvSource } from "../../config/index.ts";
import type { ToolContext } from "../tool.ts";

// --- Kontekst uruchomienia rdzenia ---
/**
 * Kontekst, z którym pracują funkcje rdzenia: środowisko, zegar, katalog roboczy, katalog sesji
 * i jej identyfikator. Testy podają własny kontekst, narzędzia budują go z kontekstu wywołania.
 */
interface CoreRuntime {
  env: EnvSource;
  clock: Clock;
  cwd: string;
  sessionDir: string;
  sessionId: string;
}

/**
 * Składa kontekst rdzenia z kontekstu wywołania narzędzia: środowisko, zegar, katalog roboczy
 * oraz katalog i identyfikator sesji pochodzą wyłącznie z kontekstu.
 */
function runtimeOf(context: ToolContext): CoreRuntime {
  return {
    env: context.env,
    clock: context.clock,
    cwd: context.cwd,
    sessionDir: context.session.dir,
    sessionId: context.session.id,
  };
}

// --- Katalog tymczasowy, identyfikator sesji, nazwa serwera i korzeń konfiguracji ---
/** Katalog tymczasowy: `TMPDIR`, a bez niej katalog tymczasowy systemu. */
function tempDir(env: EnvSource): string {
  return env["TMPDIR"] || tmpdir();
}

/** Identyfikator sesji: `DANACO_CODE_CLI_SESSION_ID`, a bez niej `proces-<ppid>`. */
function sessionId(env: EnvSource): string {
  return env["DANACO_CODE_CLI_SESSION_ID"] || "proces-" + process.ppid;
}

/** Krótka nazwa serwera: nazwa hosta do pierwszej kropki. */
function serverName(): string {
  return hostname().split(".")[0] ?? "";
}

/** Korzeń repozytorium konfiguracji: `DANACO_CONFIG_ROOT`, a bez niej `/<serwer>/danaco-config`. */
function configRoot(env: EnvSource): string {
  return env["DANACO_CONFIG_ROOT"] || "/" + serverName() + "/danaco-config";
}

// --- Katalog sesji: zapisywalność, przynależność i odtwarzanie po skrócie identyfikatora ---
/** Sprawdza, czy ścieżka jest istniejącym katalogiem; błąd odczytu liczy się jak brak. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Katalog `$DANACO_SESSION`, gdy istnieje i konto ma w nim prawo zapisu i wejścia; inaczej pusty
 * napis, a zapisy idą do katalogu tymczasowego albo katalogu wyników sesji.
 */
function writableSessionDir(env: EnvSource): string {
  const base = (env["DANACO_SESSION"] ?? "").trim();
  if (!base || !isDirectory(base)) return "";
  try {
    accessSync(base, constants.W_OK | constants.X_OK);
    return base;
  } catch {
    return "";
  }
}

/**
 * Czy `$DANACO_SESSION` może przyjąć pliki sesji `session`: katalog jest zapisywalny, a jego nazwa
 * nie kończy się ośmioma znakami szesnastkowymi innej sesji.
 */
function ownsSessionDir(session: string, env: EnvSource): boolean {
  const base = writableSessionDir(env);
  if (!base) return false;
  const tail = /([0-9a-f]{8})$/.exec(basename(normalize(base)).toLowerCase());
  const short = (session || "").toLowerCase().slice(0, 8);
  return tail === null || !short || tail[1] === short;
}

/**
 * Katalogi `sessions`: obok `DANACO_CONFIG_DIR`, w `HOME` oraz
 * `/<serwer>/danaco-users/sessions/<konto>`.
 */
function sessionBases(env: EnvSource): string[] {
  const config = (env["DANACO_CONFIG_DIR"] ?? "").trim();
  const home = (env["HOME"] ?? "").trim();
  const account = (env["USER"] ?? "").trim();
  const bases: string[] = [];
  if (config) bases.push(join(dirname(config.replace(/\/+$/, "")), "sessions"));
  if (home) bases.push(join(home, "sessions"));
  if (account) bases.push("/" + serverName() + "/danaco-users/sessions/" + account);
  return [...new Set(bases)];
}

/** Układy katalogów sesji głównych względem katalogu `sessions`. */
const SESSION_LAYOUTS = ["*-{id8}", "*/*-{id8}", "*/*/*-{id8}"];

/** Układy katalogów podagentów względem katalogu `sessions`. */
const SUBAGENT_LAYOUTS = [
  "subagents/*-{id8}",
  "*/subagents/*-{id8}",
  "*/*/subagents/*-{id8}",
  "*/*/*/subagents/*-{id8}",
  "*/*/subagents/*/subagents/*-{id8}",
];

/** Lista podkatalogów katalogu; brak katalogu daje pustą listę. */
function subdirectories(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(path, entry.name));
  } catch {
    return [];
  }
}

/**
 * Rozwija jeden układ (segmenty `*`, `subagents`, `*-<id8>`) względem bazy na istniejące
 * katalogi; `*` oznacza dowolny podkatalog, segment stały musi istnieć dosłownie.
 */
function expandLayout(base: string, layout: string): string[] {
  let current = [base];
  for (const segment of layout.split("/")) {
    const next: string[] = [];
    for (const directory of current) {
      if (segment === "*") next.push(...subdirectories(directory));
      else if (segment.startsWith("*-")) next.push(...subdirectories(directory).filter((item) => basename(item).endsWith(segment.slice(1))));
      else if (isDirectory(join(directory, segment))) next.push(join(directory, segment));
    }
    current = next;
  }
  return current;
}

/** Katalogi sesji `*-<id8>`: sesje główne i podagenci, bez duplikatów, tylko istniejące. */
function findSessionDirs(id8: string, env: EnvSource): string[] {
  const found: string[] = [];
  for (const base of sessionBases(env))
    for (const layout of [...SESSION_LAYOUTS, ...SUBAGENT_LAYOUTS])
      found.push(...expandLayout(base, layout.replace("{id8}", id8)));
  return [...new Set(found)];
}

/** Czas modyfikacji katalogu w milisekundach; błąd odczytu daje zero. */
function modifiedAt(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * Katalog sesji: `$DANACO_SESSION`, gdy istnieje; inaczej najnowszy katalog odtworzony po skrócie
 * `DANACO_CODE_CLI_SESSION_ID`; pusty napis, gdy brak identyfikatora albo trafień.
 */
function resolveSessionDir(env: EnvSource): string {
  const current = (env["DANACO_SESSION"] ?? "").trim();
  if (current && isDirectory(current)) return current;
  const id8 = (env["DANACO_CODE_CLI_SESSION_ID"] ?? "").trim().slice(0, 8);
  const found = id8 ? findSessionDirs(id8, env) : [];
  if (found.length === 0) return "";
  return found.reduce((best, item) => (modifiedAt(item) > modifiedAt(best) ? item : best));
}

/** Wzorzec UUID identyfikatora sesji Code CLI. */
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** UUID sesji Code CLI z `DANACO_CODE_CLI_SESSION_ID`; pusty napis, gdy wartość nie jest UUID. */
function codeCliSessionId(env: EnvSource): string {
  const value = (env["DANACO_CODE_CLI_SESSION_ID"] ?? "").trim().toLowerCase();
  return SESSION_ID_PATTERN.test(value) ? value : "";
}

// --- Filtr zmiennych środowiska: nazwy niosące poświadczenia i listy dozwolone ---
/** Zmienne systemowe przekazywane poleceniom i serwerom. */
const COMMAND_NAMES = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "LANG", "LANGUAGE", "LC_ALL", "TERM", "TZ", "TMPDIR", "SHELL",
  "XDG_CACHE_HOME", "XDG_RUNTIME_DIR",
]);

/** Zmienne przekazywane serwerom narzędzi oprócz zestawu systemowego. */
const SERVER_NAMES = new Set([
  ...COMMAND_NAMES, "MAX_MCP_OUTPUT_TOKENS", "DANACO_CODE_CLI_SESSION_ID", "DANACO_CONFIG_DIR",
  "DANACO_CODE_CLI_STOP_HOOK_BLOCK_CAP", "PYTHONDONTWRITEBYTECODE", "PYTHONPATH", "PYTHONIOENCODING", "PYTHONUTF8",
]);

/** Nazwy przepuszczane mimo fragmentu poświadczenia (limit wyniku Code CLI to liczba). */
const PASSTHROUGH_NAMES = new Set(["MAX_MCP_OUTPUT_TOKENS"]);
/** Prefiksy zmiennych przekazywanych serwerom. */
const SERVER_PREFIXES = ["LC_", "DANACO_", "DCC_"];
/** Prefiksy zmiennych przekazywanych poleceniom. */
const COMMAND_PREFIXES = ["LC_"];
/** Fragmenty nazw niosących poświadczenie. */
const BLOCKED_FRAGMENTS = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY", "PRIVATE_KEY", "AUTH"];
/** Prefiksy rodziny zmiennych narzędzi, w której liczy się cały człon nazwy. */
const FAMILY_PREFIXES = ["DCC_TOOLS_", "DANACO_CODE_CLI_TOOLS_", "DANACO_TOOLS_"];
/** Znacznik środowiska już przefiltrowanego. */
const MARKER = "DANACO_MCP_ENVIRONMENT_FILTERED";

/**
 * Czy nazwa zmiennej niesie poświadczenie: poza rodziną narzędzi wystarczy fragment, w rodzinie
 * liczy się tylko cały człon (`BUDGET_TOKENS` przechodzi, `API_KEY` nie).
 */
function isCredentialName(name: string): boolean {
  if (PASSTHROUGH_NAMES.has(name)) return false;
  const upper = name.toUpperCase();
  if (!FAMILY_PREFIXES.some((prefix) => name.startsWith(prefix))) return BLOCKED_FRAGMENTS.some((fragment) => upper.includes(fragment));
  const segments = upper.split("_");
  return BLOCKED_FRAGMENTS.some((fragment) => {
    const parts = fragment.split("_");
    for (let index = 0; index + parts.length <= segments.length; index++)
      if (parts.every((part, offset) => segments[index + offset] === part)) return true;
    return false;
  });
}

/** Czy zmienna przechodzi filtr: nie jest poświadczeniem i jest na liście albo ma prefiks. */
function allowed(name: string, names: Set<string>, prefixes: string[]): boolean {
  if (isCredentialName(name)) return false;
  return names.has(name) || prefixes.some((prefix) => name.startsWith(prefix));
}

/** Środowisko serwera narzędzi: zmienne z listy dozwolonej, bez znacznika i bez poświadczeń. */
function serverEnvironment(source: EnvSource): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source))
    if (value !== undefined && key !== MARKER && allowed(key, SERVER_NAMES, SERVER_PREFIXES)) result[key] = value;
  return result;
}

/** Środowisko polecenia: zestaw systemowy, prefiks `LC_` i zmienne dodatkowe `extra`. */
function commandEnvironment(source: EnvSource, extra: Record<string, string> = {}): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source))
    if (value !== undefined && allowed(key, COMMAND_NAMES, COMMAND_PREFIXES)) result[key] = value;
  return { ...result, ...extra };
}

export {
  runtimeOf,
  tempDir,
  sessionId,
  serverName,
  configRoot,
  writableSessionDir,
  ownsSessionDir,
  sessionBases,
  findSessionDirs,
  resolveSessionDir,
  codeCliSessionId,
  isCredentialName,
  serverEnvironment,
  commandEnvironment,
};
export type { CoreRuntime };
