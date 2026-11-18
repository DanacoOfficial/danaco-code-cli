// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Stan hooków konta: katalog stanu, nazwa pliku z identyfikatora sesji, odcisk wywołania
// narzędzia oraz odczyt i zapis stanu guarda sesji pod blokadą. Port `hook_state.py`.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { writeFileAtomicSync } from "../../shared/atomic-write.ts";
import { flockFileLock } from "../../shared/file-lock.ts";
import type { FileLock } from "../../shared/file-lock.ts";
import { pythonJson } from "../../shared/python-json.ts";

/** Grupa zmiennych HOOKS: zmienna `DANACO_HOOKS_STATE` wskazuje katalog stanu hooków. */
const HOOKS = defineGroup("HOOKS", {
  STATE: { kind: "optional" },
});

/** Nazwa podkatalogu stanu hooków w katalogu konfiguracji konta. */
const STATE_ROOT_NAME = "danaco-hook-state";

// Jak os.makedirs w Pythonie: tryb dostaje tylko ostatni katalog, a brakujące katalogi nadrzędne
// powstają z trybem domyślnym procesu, więc wspólne katalogi stanu zostają dostępne dla grupy.
function makeDirectories(path: string, mode: number): void {
  if (existsSync(path)) return;
  const parent = dirname(path);
  if (parent !== path) makeDirectories(parent, 0o777);
  try {
    mkdirSync(path, { mode });
  } catch (error) {
    if ((error as { code?: string }).code !== "EEXIST") throw error;
  }
}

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

  guardStatePath(sessionId: unknown): string {
    return join(this.directory, "guard", safeName(sessionId) + ".json");
  }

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
    makeDirectories(dirname(path), 0o700);
    return this.#lock.exclusive(path + ".lock", () => {
      const state = this.readGuardState(sessionId);
      mutate(state);
      writeFileAtomicSync(path, pythonJson(state), { temporary: path + "." + process.pid });
      return state;
    });
  }
}

export { HOOKS, STATE_ROOT_NAME, HookState, hooksStateDirectory, realPath, safeName, toolFingerprint };
