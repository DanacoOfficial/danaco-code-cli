// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł polityki ścieżek podsystemu cron. Odpowiada za sprawdzanie katalogu roboczego polecenia:
// ścieżka musi istnieć, być katalogiem i leżeć poza katalogami chronionymi.

import { realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import { ToolError } from "../tool.ts";

// --- Kontrakt sprawdzacza ---
/**
 * Sprawdzacz ścieżek: zwraca ścieżkę rozwiązaną albo rzuca `ToolError` z kodem `protected_path`.
 * Wymienny przez wstrzyknięcie, aby podsystem mógł korzystać z polityki rdzenia, gdy powstanie.
 */
type PathGuard = (op: "read" | "write", path: string, tool: string) => string;

/** Komunikat odmowy, który nie ujawnia, czy ścieżka istnieje. */
const DENIED_MESSAGE = "Protected path: access denied by policy.";

/** Sprawdza, czy `path` jest równa `root` albo leży pod nim. */
function isUnder(path: string, root: string): boolean {
  const normalizedRoot = root.endsWith(sep) ? root.slice(0, -sep.length) : root;
  return path === normalizedRoot || path.startsWith(normalizedRoot + sep);
}

// --- Domyślny sprawdzacz ---
/**
 * Buduje sprawdzacz odrzucający ścieżki nieistniejące, niebędące katalogami oraz leżące pod
 * którymkolwiek z `protectedRoots` (porównanie po `realpath`, także dla korzeni). Ścieżka względna
 * jest rozwiązywana względem `cwd`.
 */
function defaultPathGuard(protectedRoots: string[], cwd: string): PathGuard {
  return (op, path, tool) => {
    void op;
    void tool;
    const absolute = isAbsolute(path) ? path : resolve(cwd, path);
    let real: string;
    try {
      real = realpathSync(absolute);
      if (!statSync(real).isDirectory()) throw new Error("not a directory");
    } catch {
      throw new ToolError("protected_path", DENIED_MESSAGE, "Use an existing directory outside protected trees.");
    }
    for (const root of protectedRoots) {
      let realRoot = root;
      try {
        realRoot = realpathSync(root);
      } catch {
        realRoot = root;
      }
      if (isUnder(real, root) || isUnder(real, realRoot))
        throw new ToolError("protected_path", DENIED_MESSAGE, "Use a directory outside protected trees.");
    }
    return real;
  };
}

export { defaultPathGuard, DENIED_MESSAGE };
export type { PathGuard };
