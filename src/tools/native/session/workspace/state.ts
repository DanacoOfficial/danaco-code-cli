// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { existsSync, readFileSync } from "node:fs";
import type { EnvSource, SessionAccess } from "../../core/index.ts";

type RootMode = "write" | "read";

/** Korzeń przestrzeni roboczej: repozytorium albo katalog pod aliasem. */
interface WorkspaceRoot {
  alias: string;
  /** Ścieżka bezwzględna po rozwiązaniu dowiązań. */
  path: string;
  mode: RootMode;
  kind: "repository" | "directory";
  /** Podkatalogi dopuszczone do zapisu względem korzenia; pusty wykaz oznacza cały korzeń. */
  scope: string[];
  added_at: string;
}

interface WorkspaceState {
  primary: string | null;
  roots: WorkspaceRoot[];
}

const TOOL = "SessionWorkspace";
const AREA = "session/workspace";
const STATE_FILE = AREA + "/state.json";
const ENV_PREFIX = "DANACO_TOOLS_SESSION_WORKSPACE_";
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

function saveState(session: SessionAccess, state: WorkspaceState): void {
  session.write(STATE_FILE, JSON.stringify(state, null, 1));
}

function settingNumber(env: EnvSource, name: string, fallback: number): number {
  const value = Number((env[ENV_PREFIX + name] ?? "").trim() || Number.NaN);
  return Number.isInteger(value) && value >= 1 ? value : fallback;
}

export { TOOL, AREA, ENV_PREFIX, ALIAS_PATTERN, loadState, saveState, settingNumber };
export type { RootMode, WorkspaceRoot, WorkspaceState };
