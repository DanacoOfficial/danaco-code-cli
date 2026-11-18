// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł stanu hooków konta. Odpowiada za katalog stanu, nazwę pliku z identyfikatora sesji, odcisk
// wywołania narzędzia oraz odczyt i zapis stanu guarda sesji pod blokadą. Port `hook_state.py`.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { flockFileLock } from "../../shared/file-lock.ts";
import type { FileLock } from "../../shared/file-lock.ts";
import { pythonJson } from "../../shared/python-json.ts";

// --- Położenie katalogu stanu ---
/** Grupa zmiennych HOOKS: zmienna `DANACO_HOOKS_STATE` wskazuje katalog stanu hooków. */
const HOOKS = defineGroup("HOOKS", {
  STATE: { kind: "optional" },
});

/** Nazwa podkatalogu stanu hooków w katalogu konfiguracji konta. */
const STATE_ROOT_NAME = "danaco-hook-state";

/** Nazwa pliku stanu używana, gdy identyfikator sesji jest pusty. */
const NO_SESSION_NAME = "bez-sesji";

/**
 * Rozwija dowiązania w istniejącej części ścieżki i dołącza część nieistniejącą, tak jak
 * `os.path.realpath` Pythona; ścieżka względna jest liczona od katalogu bieżącego.
 */
function realPath(path: string): string {
  let current = resolve(path);
  const missing: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(current), ...missing.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return join(current, ...missing.reverse());
      missing.push(basename(current));
      current = parent;
    }
  }
}

/**
 * Zwraca katalog stanu hooków: wskazany zmienną `DANACO_HOOKS_STATE` albo podkatalog
 * `danaco-hook-state` katalogu konfiguracji konta podanego przez wywołującego.
 */
function hooksStateDirectory(env: EnvSource, configurationDirectory: string): string {
  const explicit = readGroup(HOOKS, env).STATE;
  if (explicit) return realPath(explicit);
  return realPath(join(configurationDirectory, STATE_ROOT_NAME));
}

// --- Nazwa pliku stanu i odcisk wywołania ---
/**
 * Zwraca nazwę pliku stanu z identyfikatora: znaki spoza `A-Za-z0-9_.-` zastąpione podkreśleniem,
 * obcięcie do limitu, bez kropek na końcach; pusty wynik daje nazwę zastępczą.
 */
function safeName(value: unknown, limit = 120): string {
  const text = value ? String(value) : "";
  const cleaned = text
    .replace(/[^A-Za-z0-9_.-]/gu, "_")
    .slice(0, limit)
    .replace(/^\.+|\.+$/g, "");
  return cleaned || NO_SESSION_NAME;
}

/** Zwraca odcisk wywołania narzędzia (nazwa i wejście), wspólny dla guarda i hooka zgód. */
function toolFingerprint(toolName: string, toolInput: unknown): string {
  const payload = pythonJson([toolName, toolInput], true);
  return createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 32);
}

// --- Stan guarda sesji ---
/** Czy wartość jest zwykłym obiektem (nie tablicą i nie wartością pustą). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Stan hooków konta w podanym katalogu, z odczytem i zapisem stanu guarda sesji. */
class HookState {
  readonly directory: string;
  readonly #lock: FileLock;

  /** Przyjmuje katalog stanu i blokadę pliku; domyślnie blokada `flock` jak na serwerze. */
  constructor(directory: string, lock: FileLock = flockFileLock) {
    this.directory = directory;
    this.#lock = lock;
  }

  /** Zwraca ścieżkę pliku stanu guarda dla sesji. */
  guardStatePath(sessionId: unknown): string {
    return join(this.directory, "guard", safeName(sessionId) + ".json");
  }

  /** Odczytuje stan guarda sesji; brak pliku, błąd i treść niebędąca obiektem dają stan pusty. */
  readGuardState(sessionId: unknown): Record<string, unknown> {
    try {
      const state: unknown = JSON.parse(readFileSync(this.guardStatePath(sessionId), "utf8"));
      return isRecord(state) ? state : {};
    } catch {
      return {};
    }
  }

  /**
   * Odczytuje stan guarda, zmienia go funkcją i zapisuje pod blokadą wyłączną: zapis do pliku
   * tymczasowego z numerem procesu i podmiana, żeby czytelnik nie widział pliku częściowego.
   */
  updateGuardState(sessionId: unknown, mutate: (state: Record<string, unknown>) => void): Record<string, unknown> {
    const path = this.guardStatePath(sessionId);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    return this.#lock.exclusive(path + ".lock", () => {
      const state = this.readGuardState(sessionId);
      mutate(state);
      const temporary = path + "." + process.pid;
      writeFileSync(temporary, pythonJson(state), "utf8");
      renameSync(temporary, path);
      return state;
    });
  }
}

export { HOOKS, STATE_ROOT_NAME, HookState, hooksStateDirectory, realPath, safeName, toolFingerprint };
