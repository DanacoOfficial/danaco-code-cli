// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/checkpoint/settings.ts
// Responsibility:   moduł definiuje tryby punktów kontrolnych, odczytuje ustawienia z konfiguracji produktu i z pliku trwałego, zapisuje ustawienia trwałe oraz wyznacza korzenie przestrzeni roboczej.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów node:fs i node:path.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { EnvSource, ToolContext } from "../../core/index.ts";

/** To obszar programu i podkatalog magazynu: `$DANACO_SESSION/native/session/checkpoint`. */
const AREA = "session";
/** To nazwa podkatalogu magazynu punktów kontrolnych w obszarze programu. */
const DIRECTORY = "checkpoint";
/** To przedrostek zmiennych środowiska konfigurujących punkty kontrolne. */
const ENV_PREFIX = "DANACO_CODE_CLI_TOOLS_SESSION_CHECKPOINT_";
const SETTINGS_FILE = AREA + "/" + DIRECTORY + "/settings.json";
/** To dopuszczalne tryby punktów kontrolnych: po każdej turze, tylko ręcznie albo wyłączone. */
const MODES = ["turn", "manual", "off"] as const;
const DEFAULT_EXCLUDE = ["node_modules", ".venv", "venv", "__pycache__", ".cache", "dist", "build", "target", ".next"];
/** To liczba bajtów w mebibajcie. */
const MEBIBYTE = 1024 * 1024;

/** To tryb punktów: po każdej turze, tylko ręcznie, wyłączone. */
type Mode = (typeof MODES)[number];

/** To część kontekstu wywołania potrzebna magazynowi punktów. */
type CheckpointHost = Pick<ToolContext, "env" | "clock" | "session" | "guard">;

/** To ustawienia punktów kontrolnych: tryb, najwyższa liczba punktów i pozostałe limity. */
interface CheckpointSettings {
  mode: Mode;
  maxPoints: number;
  maxBytes: number;
  fileMaxBytes: number;
  maxFiles: number;
  exclude: string[];
}

/** Wartości zmienione przełącznikiem Operatora; mają pierwszeństwo przed zmiennymi. */
interface StoredSettings {
  mode?: Mode;
  max_points?: number;
  max_size_mb?: number;
}

/** Interfejs przestrzeni roboczej podłączany przez integratora pod nazwą `workspace`. */
interface WorkspaceRoots {
  roots(): readonly { path: string; writable: boolean }[];
}

/**
 * Rozstrzyga, czy wartość jest dopuszczalnym trybem punktów kontrolnych.
 *
 * @param value Sprawdzana wartość.
 * @returns `true`, gdy wartość jest trybem punktów kontrolnych.
 */
function isMode(value: unknown): value is Mode {
  return typeof value === "string" && (MODES as readonly string[]).includes(value);
}

function numberSetting(env: EnvSource, name: string, fallback: number, minimum: number): number {
  const raw = (env[ENV_PREFIX + name] ?? "").trim();
  const value = Number(raw);
  return raw !== "" && Number.isFinite(value) && value >= minimum ? value : fallback;
}

/**
 * Odczytuje ustawienia trwałe z pliku w obszarze sesji.
 *
 * @param host Gospodarz udostępniający dostęp do katalogu sesji.
 * @returns Ustawienia trwałe; puste, gdy pliku nie ma albo nie można go odczytać.
 */
function readStored(host: Pick<CheckpointHost, "session">): StoredSettings {
  const path = host.session.path(AREA, DIRECTORY, "settings.json");
  if (!existsSync(path)) return {};
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof value === "object" && value !== null ? (value as StoredSettings) : {};
  } catch {
    return {};
  }
}

/** To ustawienia obowiązujące: przełącznik Operatora, potem zmienna, potem wartość domyślna. */
function readSettings(host: Pick<CheckpointHost, "env" | "session">): CheckpointSettings {
  const stored = readStored(host);
  const envMode = (host.env[ENV_PREFIX + "MODE"] ?? "").trim();
  const exclude = (host.env[ENV_PREFIX + "EXCLUDE"] ?? "").trim();
  return {
    mode: isMode(stored.mode) ? stored.mode : isMode(envMode) ? envMode : "turn",
    maxPoints: Math.floor(stored.max_points ?? numberSetting(host.env, "MAX_POINTS", 100, 1)),
    maxBytes: Math.floor((stored.max_size_mb ?? numberSetting(host.env, "MAX_SIZE_MB", 2048, 0)) * MEBIBYTE),
    fileMaxBytes: Math.floor(numberSetting(host.env, "FILE_MAX_MB", 16, 0) * MEBIBYTE),
    maxFiles: Math.floor(numberSetting(host.env, "MAX_FILES", 50_000, 1)),
    exclude: exclude === "" ? DEFAULT_EXCLUDE : exclude.split(",").map((name) => name.trim()).filter((name) => name !== ""),
  };
}

/** Zapisuje przełącznik Operatora; pola pominięte zachowują wartość dotychczasową. */
function writeStored(host: Pick<CheckpointHost, "session">, change: StoredSettings): StoredSettings {
  const next = { ...readStored(host), ...change };
  host.session.write(SETTINGS_FILE, JSON.stringify(next));
  return next;
}

function directoryOf(path: string, base: string): string | null {
  try {
    const resolved = realpathSync(isAbsolute(path) ? path : resolve(base, path));
    return statSync(resolved).isDirectory() ? resolved : null;
  } catch {
    return null;
  }
}

function declaredRoots(context: Pick<ToolContext, "env" | "cwd" | "service">): string[] {
  try {
    const roots = context.service<WorkspaceRoots>("workspace").roots();
    if (roots.length > 0) return roots.filter((root) => root.writable).map((root) => root.path);
  } catch (failure) {
    if (!(failure instanceof ToolError) || failure.code !== "service_missing") throw failure;
  }
  const listed = (context.env[ENV_PREFIX + "ROOTS"] ?? "").split(":").filter((path) => path.trim() !== "");
  return listed.length > 0 ? listed : [context.cwd];
}

/** Korzenie przestrzeni roboczej do zapisu: istniejące katalogi, bez powtórzeń i bez korzeni zagnieżdżonych. */
function workspaceRoots(context: Pick<ToolContext, "env" | "cwd" | "service">): string[] {
  const resolved = [...new Set(declaredRoots(context).flatMap((path) => directoryOf(path, context.cwd) ?? []))].sort();
  const roots = resolved.filter((root) => !resolved.some((other) => other !== root && root.startsWith(other + sep)));
  if (roots.length === 0) throw new ToolError("workspace_missing", "Brak istniejącego korzenia przestrzeni roboczej.", "Korzenie podaje interfejs workspace albo zmienna " + ENV_PREFIX + "ROOTS.");
  return roots;
}

export { AREA, DIRECTORY, ENV_PREFIX, MODES, MEBIBYTE, isMode, readSettings, readStored, writeStored, workspaceRoots };
export type { Mode, CheckpointHost, CheckpointSettings, StoredSettings, WorkspaceRoots };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
