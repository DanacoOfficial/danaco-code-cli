// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/workspace/access.ts
// Responsibility:   moduł udostępnia innym programom interfejs rozwiązywania adresów przestrzeni roboczej do ścieżek bezwzględnych oraz nazwy zmiennych opisujących korzenie przestrzeni.
// Dependencies:     moduł korzysta z rdzenia narzędzi, z modułu state programu przestrzeni roboczej oraz z modułu node:path.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { join, resolve } from "node:path";
import { ToolError, canonical, isUnder } from "../../core/index.ts";
import type { EnvSource, SessionAccess } from "../../core/index.ts";
import { ALIAS_PATTERN, ENV_PREFIX, loadState } from "./state.ts";
import type { WorkspaceRoot, WorkspaceState } from "./state.ts";

/** To rodzaj operacji sprawdzanej względem przestrzeni roboczej: odczyt, zapis albo usunięcie. */
type WorkspaceOp = "read" | "write" | "delete";

/** Dane potrzebne interfejsowi przestrzeni roboczej; spełnia je `ToolContext`. */
interface WorkspaceHost {
  session: SessionAccess;
  env: EnvSource;
  cwd: string;
}

/** Adres rozwiązany do ścieżki bezwzględnej; `root` to najgłębszy korzeń zawierający ścieżkę. */
interface ResolvedAddress {
  path: string;
  root: WorkspaceRoot | null;
  /** To ścieżka względem korzenia; pusta dla samego korzenia i dla ścieżki poza korzeniami. */
  relative: string;
}

/** To interfejs przestrzeni roboczej dla strażnicy rdzenia i innych programów (usługa `workspace`). */
interface WorkspaceAccess {
  /** Przestrzeń bez korzeni niczego nie ogranicza. */
  active(): boolean;
  roots(): WorkspaceRoot[];
  primary(): WorkspaceRoot | null;
  resolve(address: string, base?: string): ResolvedAddress;
  locate(path: string): WorkspaceRoot | null;
  /** Zwraca ścieżkę bezwzględną albo zgłasza odmowę: `workspace_read_only`, `workspace_outside`, `workspace_scope`. */
  check(op: WorkspaceOp, address: string, base?: string): string;
  allows(op: WorkspaceOp, address: string, base?: string): boolean;
  /** To zmienne dla poleceń terminala: korzeń każdego aliasu i korzeń główny. */
  environment(): Record<string, string>;
}

const ADDRESS = new RegExp("^(" + ALIAS_PATTERN.slice(1, -1) + "):(.*)$");

function locateIn(state: WorkspaceState, path: string): WorkspaceRoot | null {
  const inside = state.roots.filter((root) => isUnder(path, root.path));
  return inside.sort((left, right) => right.path.length - left.path.length)[0] ?? null;
}

function relativeTo(root: WorkspaceRoot | null, path: string): string {
  return root === null || path === root.path ? "" : path.slice(root.path.replace(/\/+$/, "").length + 1);
}

/** Rozwiązuje adres `alias:ścieżka`, ścieżkę bezwzględną albo względną wobec korzenia głównego. */
function resolveIn(state: WorkspaceState, host: WorkspaceHost, address: string, base?: string): ResolvedAddress {
  const match = ADDRESS.exec(address);
  const named = match === null ? undefined : state.roots.find((root) => root.alias === match[1]);
  if (named !== undefined && match !== null) {
    const path = canonical(resolve(named.path, "./" + (match[2] ?? "")), named.path, host.env)[1];
    if (!isUnder(path, named.path)) throw new ToolError("workspace_outside", "Adres " + address + " wychodzi poza korzeń " + named.alias + ".", "Ścieżka po dwukropku jest względna wobec korzenia.");
    const root = locateIn(state, path) ?? named;
    return { path, root, relative: relativeTo(root, path) };
  }
  const primary = state.roots.find((root) => root.alias === state.primary);
  const path = canonical(address, base ?? primary?.path ?? host.cwd, host.env)[1];
  const root = locateIn(state, path);
  return { path, root, relative: relativeTo(root, path) };
}

/** To katalogi zapisu pomocniczego poza korzeniami: katalog sesji, katalog tymczasowy i wpisy Operatora. */
function extraRoots(host: WorkspaceHost): string[] {
  const listed = (host.env[ENV_PREFIX + "EXTRA_WRITE"] ?? "").split(":");
  return [host.session.dir, host.env["TMPDIR"] ?? "", ...listed].filter((path) => path.trim() !== "").map((path) => canonical(path, host.cwd, host.env)[1]);
}

function denyWrite(state: WorkspaceState, host: WorkspaceHost, resolved: ResolvedAddress): ToolError | null {
  const { root, path } = resolved;
  if (root === null) {
    if (extraRoots(host).some((extra) => isUnder(path, extra))) return null;
    return new ToolError("workspace_outside", "Zapis poza korzeniami przestrzeni roboczej jest niedozwolony: " + path + ".", "Korzenie: " + state.roots.map((item) => item.alias + "=" + item.path).join(", ") + ".");
  }
  if (root.mode === "read") return new ToolError("workspace_read_only", "Korzeń " + root.alias + " jest w trybie tylko do odczytu: " + path + ".", "Tryb zmienia Operator: SessionWorkspace action=set alias=" + root.alias + " mode=write.");
  if (root.scope.length > 0 && !root.scope.some((scope) => isUnder(path, join(root.path, scope)))) {
    return new ToolError("workspace_scope", "Ścieżka jest poza zakresem zapisu korzenia " + root.alias + ": " + path + ".", "Zakres zapisu: " + root.scope.join(", ") + ".");
  }
  return null;
}

/**
 * Buduje nazwę zmiennej opisującej korzeń przestrzeni roboczej o podanym aliasie.
 *
 * @param alias Alias korzenia.
 * @returns Nazwa zmiennej zapisana wielkimi literami.
 */
function variableName(alias: string): string {
  return "DANACO_WORKSPACE_" + alias.toUpperCase().replace(/-/g, "_");
}

/** Buduje interfejs przestrzeni roboczej; każdy odczyt bierze stan bieżący z katalogu sesji. */
function createWorkspaceAccess(host: WorkspaceHost): WorkspaceAccess {
  const state = (): WorkspaceState => loadState(host.session);
  const check = (op: WorkspaceOp, address: string, base?: string): string => {
    const current = state();
    const resolved = resolveIn(current, host, address, base);
    if (current.roots.length === 0 || op === "read") return resolved.path;
    const denial = denyWrite(current, host, resolved);
    if (denial !== null) throw denial;
    return resolved.path;
  };
  return {
    active: () => state().roots.length > 0,
    roots: () => state().roots,
    primary: () => {
      const current = state();
      return current.roots.find((root) => root.alias === current.primary) ?? null;
    },
    resolve: (address, base) => resolveIn(state(), host, address, base),
    locate: (path) => locateIn(state(), canonical(path, host.cwd, host.env)[1]),
    check,
    allows: (op, address, base) => {
      try {
        check(op, address, base);
        return true;
      } catch {
        return false;
      }
    },
    environment: () => {
      const current = state();
      const variables = Object.fromEntries(current.roots.map((root) => [variableName(root.alias), root.path]));
      const primary = current.roots.find((root) => root.alias === current.primary);
      return primary === undefined ? variables : { ...variables, DANACO_WORKSPACE_PRIMARY: primary.path };
    },
  };
}

export { createWorkspaceAccess, variableName };
export type { WorkspaceAccess, WorkspaceHost, WorkspaceOp, ResolvedAddress };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
