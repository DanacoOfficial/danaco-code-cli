// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: settings (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł odczytuje ustawienia Operatora programu Danaco Terminal ze zmiennych
//   konfiguracji o przedrostku DANACO_TOOLS_TERMINAL_ i udostępnia je jako sprawdzony zestaw
//   wartości z zastosowanymi wartościami domyślnymi i ograniczeniami zakresu.
// Zależności: typ EnvSource z modułu wspólnego narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../core/index.ts";

const PREFIX = "DANACO_TOOLS_TERMINAL_";

/** Sposób traktowania poleceń masowej edycji i usuwania: odrzucenie albo alarm z potwierdzeniem. */
type DestructivePolicy = "reject" | "alarm";

/** Ustawienia Operatora programu Danaco Terminal ze zmiennych `DANACO_TOOLS_TERMINAL_<NAZWA>`. */
interface TerminalSettings {
  maxMemMb: number;
  maxCpuS: number;
  nice: number;
  timeoutS: number;
  /** Limit czasu polecenia bez parametru `timeout_s`; `0` oznacza brak limitu. */
  defaultTimeoutS: number;
  envAllowed: string[];
  progressRegex: string;
  quietCommands: string[];
  errorContext: number;
  destructive: DestructivePolicy;
  sessionPatienceMs: number;
  changedFiles: boolean;
  bashProgram: string;
  powershellProgram: string;
  /** Trwały proces pwsh na sesję terminala; wyłączony oznacza osobny proces na polecenie. */
  powershellPersistent: boolean;
  /** Sekundy bezczynności, po których trwały proces pwsh jest kończony; stan zostaje w migawce. Zero wyłącza. */
  powershellIdleS: number;
  /** Domyślne doręczanie zdarzenia końcowego polecenia. */
  notify: NotifyMode;
  /** Najmniejszy okres zdarzeń stanu, jaki polecenie może ustawić parametrem `timer_interval_s`. */
  timerIntervalMinS: number;
  /** Najdłuższy okres zdarzeń stanu, jaki może ustawić wywołanie parametrem `timer_interval_s`. */
  timerIntervalMaxS: number;
  /** Izolacja poleceń od katalogów stanu Operatora: `auto` włącza ją, gdy działa; `on` jej wymaga; `off` wyłącza. */
  isolation: IsolationPolicy;
}

/** Polityka izolacji poleceń od katalogów stanu Operatora: automatyczna, wymagana albo wyłączona. */
type IsolationPolicy = "auto" | "on" | "off";
const ISOLATION_POLICIES: readonly IsolationPolicy[] = ["auto", "on", "off"];

/** Domyślne doręczanie zdarzenia końcowego polecenia: zawsze, wyłącznie przy błędzie albo bez zdarzenia. */
type NotifyMode = "exit" | "error" | "none";
/** Dopuszczalne tryby powiadamiania o zakończeniu zadania: po zakończeniu, tylko po błędzie albo bez powiadomień. */
const NOTIFY_MODES: readonly NotifyMode[] = ["exit", "error", "none"];

/**
 * Rozpoznaje tryb doręczania zdarzenia końcowego podany w wywołaniu.
 *
 * @param value Wartość wskazana przez wywołującego, oceniana wobec dozwolonych trybów.
 * @param fallback Tryb przyjmowany, gdy wartość nie odpowiada żadnemu dozwolonemu trybowi.
 * @returns Rozpoznany tryb doręczania albo wartość zastępcza.
 */
function notifyMode(value: unknown, fallback: NotifyMode): NotifyMode {
  return NOTIFY_MODES.find((mode) => mode === value) ?? fallback;
}

/** Domyślny wykaz programów budowania i instalacji, dla których wynik jest skracany do samego wiersza stanu przy powodzeniu. */
const DEFAULT_QUIET_COMMANDS = [
  "make",
  "npm install",
  "npm ci",
  "npm run build",
  "pnpm install",
  "yarn install",
  "bun install",
  "bun run build",
  "cargo build",
  "pip install",
  "pip3 install",
  "uv pip install",
  "go build",
  "apt-get install",
  "docker build",
];

function integer(env: EnvSource, name: string, fallback: number, maximum = Number.MAX_SAFE_INTEGER): number {
  const raw = (env[PREFIX + name] ?? "").trim();
  return /^\d+$/.test(raw) ? Math.min(Number.parseInt(raw, 10), maximum) : fallback;
}

function list(env: EnvSource, name: string, fallback: string[]): string[] {
  const raw = env[PREFIX + name];
  if (raw === undefined) return fallback;
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function enabled(env: EnvSource, name: string, fallback: boolean): boolean {
  const raw = (env[PREFIX + name] ?? "").trim().toLowerCase();
  return raw === "" ? fallback : !["0", "false", "no", "off"].includes(raw);
}

function text(env: EnvSource, name: string, fallback: string): string {
  const raw = (env[PREFIX + name] ?? "").trim();
  return raw === "" ? fallback : raw;
}

/**
 * Odczytuje ustawienia Operatora programu Danaco Terminal ze zmiennych konfiguracji o przedrostku
 * DANACO_TOOLS_TERMINAL_, stosując wartości domyślne oraz ograniczenia zakresu dla brakujących
 * albo niepoprawnych wartości.
 *
 * @param env Źródło zmiennych konfiguracji, z którego odczytywane są ustawienia.
 * @returns Komplet sprawdzonych ustawień programu Danaco Terminal.
 */
function readTerminalSettings(env: EnvSource): TerminalSettings {
  return {
    maxMemMb: integer(env, "MAX_MEM_MB", 0),
    maxCpuS: integer(env, "MAX_CPU_S", 0),
    nice: integer(env, "NICE", 0, 19),
    timeoutS: integer(env, "TIMEOUT_S", 0),
    defaultTimeoutS: integer(env, "DEFAULT_TIMEOUT_S", 3600, 86_400),
    envAllowed: list(env, "ENV_ALLOWED", ["DANACO_SESSION", "TMPDIR"]),
    progressRegex: (env[PREFIX + "PROGRESS_REGEX"] ?? "").trim(),
    quietCommands: list(env, "QUIET_COMMANDS", DEFAULT_QUIET_COMMANDS),
    errorContext: integer(env, "ERROR_CONTEXT", 2, 20),
    destructive: text(env, "DESTRUCTIVE", "reject") === "alarm" ? "alarm" : "reject",
    sessionPatienceMs: integer(env, "SESSION_PATIENCE_MS", 3000),
    changedFiles: enabled(env, "CHANGED_FILES", false),
    bashProgram: text(env, "BASH_PROGRAM", "bash"),
    powershellProgram: text(env, "POWERSHELL_PROGRAM", "pwsh"),
    powershellPersistent: enabled(env, "POWERSHELL_PERSISTENT", true),
    powershellIdleS: integer(env, "POWERSHELL_IDLE_S", 900),
    notify: notifyMode(text(env, "NOTIFY", "exit").toLowerCase(), "exit"),
    timerIntervalMinS: integer(env, "TIMER_INTERVAL_MIN_S", 10),
    timerIntervalMaxS: integer(env, "TIMER_INTERVAL_MAX_S", 600, 86_400),
    isolation: ISOLATION_POLICIES.find((policy) => policy === text(env, "ISOLATION", "auto").toLowerCase()) ?? "auto",
  };
}

export { readTerminalSettings, notifyMode, DEFAULT_QUIET_COMMANDS, NOTIFY_MODES };
export type { TerminalSettings, DestructivePolicy, NotifyMode, IsolationPolicy };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
