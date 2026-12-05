// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/workspace/state.ts
// Responsibility:   moduł odczytuje i zapisuje stan trwały korzeni przestrzeni roboczej oraz definiuje wzorzec aliasów korzeni i odczyt ustawień liczbowych.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułu node:fs.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, readFileSync } from "node:fs";
import type { EnvSource, SessionAccess } from "../../core/index.ts";

/** To tryb korzenia przestrzeni roboczej: zapis albo wyłącznie odczyt. */
type RootMode = "write" | "read";

/** To korzeń przestrzeni roboczej: repozytorium albo katalog pod aliasem. */
interface WorkspaceRoot {
  alias: string;
  /** To ścieżka bezwzględna po rozwiązaniu dowiązań. */
  path: string;
  mode: RootMode;
  kind: "repository" | "directory";
  /** Podkatalogi dopuszczone do zapisu względem korzenia; pusty wykaz oznacza cały korzeń. */
  scope: string[];
  added_at: string;
}

/** Stan trwały przestrzeni roboczej: korzeń główny oraz lista korzeni. */
interface WorkspaceState {
  primary: string | null;
  roots: WorkspaceRoot[];
}

/** To nazwa narzędzia przestrzeni roboczej. */
const TOOL = "SessionWorkspace";
/** Nazwa obszaru magazynu sesji, w którym przechowywane są dane przestrzeni roboczej. */
const AREA = "session/workspace";
const STATE_FILE = AREA + "/state.json";
/** To przedrostek zmiennych środowiska konfigurujących przestrzeń roboczą. */
const ENV_PREFIX = "DANACO_CODE_CLI_TOOLS_SESSION_WORKSPACE_";
/** To wzorzec dopuszczalnego aliasu korzenia przestrzeni roboczej. */
const ALIAS_PATTERN = "^[a-z0-9][a-z0-9_-]{0,31}$";

function isRoot(value: unknown): value is WorkspaceRoot {
  const root = value as Partial<WorkspaceRoot> | null;
  return typeof root === "object" && root !== null && typeof root.alias === "string" && typeof root.path === "string" && (root.mode === "write" || root.mode === "read") && Array.isArray(root.scope);
}

/** Czyta stan trwały; brak pliku albo treść nieczytelna daje pustą przestrzeń. */
function loadState(session: SessionAccess): WorkspaceState {
  const path = session.path(STATE_FILE);
  if (!existsSync(path)) return { primary: null, roots: [] };
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<WorkspaceState>;
    const roots = Array.isArray(raw.roots) ? raw.roots.filter(isRoot) : [];
    const primary = roots.some((root) => root.alias === raw.primary) ? (raw.primary as string) : (roots[0]?.alias ?? null);
    return { primary, roots };
  } catch {
    return { primary: null, roots: [] };
  }
}

/**
 * Zapisuje stan trwały przestrzeni roboczej w katalogu sesji.
 *
 * @param session Dostęp do katalogu sesji.
 * @param state Stan przestrzeni roboczej.
 */
function saveState(session: SessionAccess, state: WorkspaceState): void {
  session.write(STATE_FILE, JSON.stringify(state, null, 1));
}

/**
 * Odczytuje ustawienie liczbowe ze zmiennej środowiska.
 *
 * @param env Mapa zmiennych środowiska.
 * @param name Nazwa ustawienia bez przedrostka.
 * @param fallback Wartość zastępcza.
 * @returns Liczba całkowita nie mniejsza od 1 albo wartość zastępcza.
 */
function settingNumber(env: EnvSource, name: string, fallback: number): number {
  const value = Number((env[ENV_PREFIX + name] ?? "").trim() || Number.NaN);
  return Number.isInteger(value) && value >= 1 ? value : fallback;
}

export { TOOL, AREA, ENV_PREFIX, ALIAS_PATTERN, loadState, saveState, settingNumber };
export type { RootMode, WorkspaceRoot, WorkspaceState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
