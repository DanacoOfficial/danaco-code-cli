// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import { ToolError } from "../tool.ts";

/** Sprawdzacz ścieżek: zwraca ścieżkę rozwiązaną albo rzuca `ToolError` (`protected_path`). */
type PathGuard = (op: "read" | "write", path: string, tool: string) => string;

/** Komunikat odmowy, który nie ujawnia, czy ścieżka istnieje. */
const DENIED_MESSAGE = "Protected path: access denied by policy.";

function isUnder(path: string, root: string): boolean {
  const normalizedRoot = root.endsWith(sep) ? root.slice(0, -sep.length) : root;
  return path === normalizedRoot || path.startsWith(normalizedRoot + sep);
}

/** Odrzuca ścieżki nieistniejące, niebędące katalogami i leżące pod `protectedRoots`. */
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
