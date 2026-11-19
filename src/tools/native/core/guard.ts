// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { ToolError } from "./contract.ts";
import type { GuardRules, PathGuard } from "./contract.ts";
import type { CoreSettings, EnvSource } from "./settings.ts";

/** Odmowa dostępu; komunikat nie ujawnia, czy ścieżka istnieje. */
class PolicyDenied extends ToolError {
  constructor(message = "Ścieżka chroniona: dostęp odrzucony przez politykę.") {
    super("protected_path", message);
    this.name = "PolicyDenied";
  }
}

/** Zewnętrzne źródło decyzji o sekretach instalowane przez Code CLI; bez niego działa lista wbudowana. */
interface SecretsGuard {
  file: string;
  secretPath(path: string, cwd: string): boolean;
}

interface GuardOptions {
  env: EnvSource;
  cwd: string;
  settings: Pick<CoreSettings, "protectedPaths" | "pathHashLength">;
  tool?: string;
  audit?: (event: Record<string, unknown>) => void;
  secrets?: SecretsGuard | null;
  /** Przestrzeń robocza sesji; bez niej strażnica nie zna adresów `alias:ścieżka` ani trybu zapisu korzeni. */
  workspace?: WorkspaceGate | null;
}

/** Przestrzeń robocza podłączana przez integratora: rozwiązuje adres `alias:ścieżka` i odmawia zapisu poza korzeniami do zapisu. */
interface WorkspaceGate {
  check(op: "read" | "write" | "delete", address: string, cwd?: string): string;
}

const ALWAYS_SEGMENTS = [".gnupg"];
const BUILTIN_SEGMENTS = [".sekrety", ".ssh", ".gnupg", ".aws"];
const BUILTIN_NAMES = [".netrc", ".pgpass", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"];
const ENV_TEMPLATE_SUFFIXES = [".example", ".sample", ".template", ".dist", ".tpl"];
const BUILTIN_TREES = ["/root", "/etc/danaco/secrets"];
const BUILTIN_PREFIXES = ["/etc/shadow", "/etc/gshadow"];
/** Wnętrze repozytorium git: zapis i usuwanie wyłącznie poleceniami git, nigdy narzędziami plików. */
const REPOSITORY_SEGMENTS = [".git"];
const WRITING_OPERATIONS = ["write", "delete"];

const SESSION_PREFIX = "$DANACO_SESSION";

/** Rozwija `~` oraz przedrostek `$DANACO_SESSION` (zapis zwięzły ścieżek w wynikach narzędzi sesji). */
function expandUser(path: string, env: EnvSource): string {
  if (path === "~" || path.startsWith("~/")) return (env["HOME"] ?? "~") + path.slice(1);
  const session = env["DANACO_SESSION"];
  if (session !== undefined && session !== "" && (path === SESSION_PREFIX || path.startsWith(SESSION_PREFIX + "/"))) return session + path.slice(SESSION_PREFIX.length);
  return path;
}

/** Rozwiązuje dowiązania najgłębszego istniejącego przodka i dokleja brakującą resztę. */
function realpathLoose(path: string): string {
  let current = path;
  let rest = "";
  for (;;) {
    try {
      return rest === "" ? realpathSync(current) : join(realpathSync(current), rest);
    } catch {
      const parent = dirname(current);
      if (parent === current) return path;
      rest = rest === "" ? basename(current) : join(basename(current), rest);
      current = parent;
    }
  }
}

function absolute(path: string, cwd: string, env: EnvSource): string {
  const expanded = expandUser(path.trim(), env);
  return normalize(isAbsolute(expanded) ? expanded : join(cwd, expanded)).replace(/(.)\/+$/, "$1");
}

/** Postać leksykalna i rozwiązana ścieżki; wartość pusta albo z bajtem zerowym jest odrzucana. */
function canonical(path: unknown, cwd: string, env: EnvSource): [string, string] {
  if (typeof path !== "string" || path.trim() === "" || path.includes("\u0000")) throw new PolicyDenied("Ścieżka jest pusta albo zawiera bajt zerowy.");
  const lexical = absolute(path, cwd, env);
  return [lexical, realpathLoose(lexical)];
}

function isUnder(path: string, root: string): boolean {
  const trimmed = root.replace(/\/+$/, "") || "/";
  return path === trimmed || path.startsWith(trimmed + "/") || trimmed === "/";
}

function segmentHit(path: string, segments: string[]): boolean {
  return path.split("/").some((part) => segments.includes(part));
}

function isEnvFile(name: string): boolean {
  if (name === ".env" || name.endsWith(".env")) return true;
  return name.startsWith(".env.") && !ENV_TEMPLATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

function builtinHit(path: string): boolean {
  const name = basename(path);
  if (isEnvFile(name) || BUILTIN_NAMES.includes(name)) return true;
  return BUILTIN_TREES.some((tree) => isUnder(path, tree)) || BUILTIN_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/** Strażnica ścieżek chronionych i sekretów; decyzje trafiają do dziennika jako skrót ścieżki. */
class Guard implements PathGuard {
  readonly #options: GuardOptions;

  constructor(options: GuardOptions) {
    this.#options = options;
  }

  roots(): string[] {
    const { env, cwd, settings } = this.#options;
    const roots: string[] = [];
    for (const entry of settings.protectedPaths.split(":").filter((item) => item.trim() !== "")) {
      const lexical = absolute(entry, cwd, env);
      for (const item of [lexical, realpathLoose(lexical)]) if (!roots.includes(item)) roots.push(item);
    }
    return roots;
  }

  rules(): GuardRules {
    const external = (this.#options.secrets ?? null) !== null;
    return {
      roots: this.roots(),
      segments: external ? [...ALWAYS_SEGMENTS] : [...BUILTIN_SEGMENTS],
      names: external ? [] : [".env", ".env.*", "*.env", ...BUILTIN_NAMES],
      trees: external ? [] : [...BUILTIN_TREES],
      prefixes: external ? [] : [...BUILTIN_PREFIXES],
      repositorySegments: [...REPOSITORY_SEGMENTS],
      external,
    };
  }

  isProtected(path: unknown, cwd?: string): boolean {
    const directory = cwd ?? this.#options.cwd;
    let pair: [string, string];
    try {
      pair = canonical(path, directory, this.#options.env);
    } catch {
      return true;
    }
    const candidates = pair[0] === pair[1] ? [pair[0]] : pair;
    const roots = this.roots();
    if (candidates.some((item) => roots.some((root) => isUnder(item, root)))) return true;
    const secrets = this.#options.secrets ?? null;
    if (secrets === null) return candidates.some((item) => segmentHit(item, BUILTIN_SEGMENTS) || builtinHit(item));
    return candidates.some((item) => segmentHit(item, ALWAYS_SEGMENTS) || this.#external(secrets, item, directory));
  }

  check(op: string, path: unknown, cwd?: string): string {
    const directory = cwd ?? this.#options.cwd;
    let real: string;
    let target: unknown;
    try {
      target = this.#located(path, directory);
      real = canonical(target, directory, this.#options.env)[1];
    } catch (failure) {
      this.#record({ op, decision: "deny", reason: "invalid" });
      throw failure;
    }
    const denied = this.isProtected(target, directory) || (WRITING_OPERATIONS.includes(op) && segmentHit(real, REPOSITORY_SEGMENTS));
    const hash = createHash("sha256").update(real, "utf8").digest("hex").slice(0, this.#options.settings.pathHashLength);
    if (denied) {
      this.#record({ op, decision: "deny", path_hash: hash });
      throw new PolicyDenied();
    }
    this.#workspace(op, real, directory, hash);
    this.#record({ op, decision: "allow", path_hash: hash });
    return real;
  }

  /** Adres `alias:ścieżka` zastępuje ścieżka z przestrzeni roboczej; zwykła ścieżka zostaje bez zmian. */
  #located(path: unknown, directory: string): unknown {
    const workspace = this.#options.workspace ?? null;
    if (workspace === null || typeof path !== "string" || !path.includes(":")) return path;
    const resolved = workspace.check("read", path, directory);
    return resolved === canonical(path, directory, this.#options.env)[1] ? path : resolved;
  }

  /** Zapis i usunięcie poza korzeniami do zapisu przestrzeni roboczej odrzuca jej własny błąd `workspace_*`. */
  #workspace(op: string, real: string, directory: string, hash: string): void {
    const workspace = this.#options.workspace ?? null;
    if (workspace === null || !WRITING_OPERATIONS.includes(op)) return;
    try {
      workspace.check(op === "delete" ? "delete" : "write", real, directory);
    } catch (failure) {
      this.#record({ op, decision: "deny", reason: "workspace", path_hash: hash });
      throw failure;
    }
  }

  partition(paths: Iterable<string>, cwd?: string): [string[], number] {
    const allowed: string[] = [];
    let hidden = 0;
    for (const item of paths) {
      if (this.isProtected(item, cwd)) hidden += 1;
      else allowed.push(item);
    }
    return [allowed, hidden];
  }

  /** Wzorce wykluczeń dla `rg --glob` obejmujące człony chronione i wpisy listy leżące w `root`. */
  exclusionGlobs(root: string): string[] {
    const segments = (this.#options.secrets ?? null) === null ? BUILTIN_SEGMENTS : ALWAYS_SEGMENTS;
    const patterns = segments.map((name) => "!**/" + name + "/**");
    const base = realpathLoose(resolve(root));
    for (const item of this.roots()) if (isUnder(item, base) && item !== base) patterns.push("!**/" + relative(base, item) + "/**");
    return patterns;
  }

  #external(secrets: SecretsGuard, path: string, cwd: string): boolean {
    try {
      return secrets.secretPath(path, cwd) || secrets.secretPath(path + "/", cwd);
    } catch {
      return true;
    }
  }

  #record(event: Record<string, unknown>): void {
    this.#options.audit?.({ event: "path", tool: this.#options.tool ?? "", ...event });
  }
}

export { PolicyDenied, Guard, canonical, isUnder };
export type { SecretsGuard, GuardOptions, WorkspaceGate };
