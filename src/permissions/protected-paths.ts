// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Jedna lista ścieżek chronionych: reguły strażnicy rdzenia narzędzi natywnych złączone z regułami sekretów hooków Code CLI.

import type { EnvSource } from "../config/index.ts";
import { secretPath as hookSecretPath, nodeGuardSystem } from "../hooks/danaco/guards/secrets-guard.ts";
import type { GuardContext, GuardSystem } from "../hooks/danaco/guards/secrets-guard.ts";
import { danacoMessages } from "../hooks/danaco/messages-source.ts";
import { Guard, readSettings } from "../tools/native/core/index.ts";
import type { SecretsGuard } from "../tools/native/core/index.ts";

interface ProtectedPathsOptions {
  env: EnvSource;
  cwd: string;
  system?: GuardSystem;
}

/** Lista chroniona sesji: źródło sekretów dla strażnicy rdzenia i ocena ścieżki dla polityk Code CLI. */
interface ProtectedPaths {
  secrets: SecretsGuard;
  /** Sekret, wpis listy Operatora albo — przy zapisie — wnętrze repozytorium git. */
  isProtected(path: string, operation: "read" | "write", cwd?: string): boolean;
}

const CACHE_LIMIT = 4096;
const SOURCE_FILE = import.meta.path;

function textEnv(env: EnvSource): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** Reguły wbudowane rdzenia bez listy Operatora i bez źródła zewnętrznego. */
function builtinGuard(env: Record<string, string>, cwd: string): Guard {
  const settings = readSettings({});
  return new Guard({ env, cwd, settings: { protectedPaths: "", pathHashLength: settings.pathHashLength }, secrets: null });
}

function createProtectedPaths(options: ProtectedPathsOptions): ProtectedPaths {
  const env = textEnv(options.env);
  const builtin = builtinGuard(env, options.cwd);
  const system = options.system ?? nodeGuardSystem();
  const seen = new Map<string, boolean>();
  let context: GuardContext | undefined;
  const hookVerdict = (path: string, cwd: string): boolean => {
    context ??= { messages: danacoMessages(), env: options.env, system, cwd };
    return hookSecretPath(path, { ...context, cwd });
  };
  const secret = (path: string, cwd: string): boolean => {
    const key = cwd + "\u0000" + path;
    const known = seen.get(key);
    if (known !== undefined) return known;
    const verdict = builtin.isProtected(path, cwd) || hookVerdict(path, cwd);
    if (seen.size >= CACHE_LIMIT) seen.clear();
    seen.set(key, verdict);
    return verdict;
  };
  const secrets: SecretsGuard = { file: SOURCE_FILE, secretPath: secret };
  const full = new Guard({ env, cwd: options.cwd, settings: readSettings(env), secrets });
  return {
    secrets,
    isProtected(path, operation, cwd) {
      if (full.isProtected(path, cwd)) return true;
      if (operation === "read") return false;
      try {
        full.check("write", path, cwd);
        return false;
      } catch {
        return true;
      }
    },
  };
}

export { createProtectedPaths };
export type { ProtectedPaths, ProtectedPathsOptions };
