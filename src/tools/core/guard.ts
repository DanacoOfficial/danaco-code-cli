// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł polityki ścieżek chronionych. Odpowiada za kanoniczną postać ścieżki (`~`, ścieżka
// względna, `..`, dowiązania), decyzję o ochronie według listy z zmiennej, członów `.gnupg`,
// `.ssh`, `.sekrety` i listy zapasowej, dziennik decyzji oraz wzorce wykluczeń dla wyszukiwania.

import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { ToolError } from "../tool.ts";
import { audit } from "./audit.ts";
import type { CoreRuntime } from "./environment.ts";
import { coreSettings, protectedPathsSetting } from "./settings.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Błąd odmowy i źródło listy chronionej ---
/**
 * Dostęp do ścieżki odrzucony przez politykę; komunikat nie ujawnia, czy ścieżka istnieje, ani jej
 * treści. Kod błędu to `protected_path`.
 */
class PolicyDenied extends ToolError {
  /** Tworzy błąd odmowy z komunikatem, który nie ujawnia istnienia ścieżki. */
  constructor(message = "Protected path: access denied by policy.") {
    super("protected_path", message);
    this.name = "PolicyDenied";
  }
}

/**
 * Zewnętrzny guard sekretów (odpowiednik modułu `secrets_guard` hooków): `secretPath` orzeka o
 * ścieżce względem katalogu roboczego, `file` wskazuje źródło na potrzeby raportu.
 */
interface SecretsGuard {
  file: string;
  secretPath(path: string, cwd: string): boolean;
}

/** Stan źródła listy chronionej w procesie: zainstalowany guard, przyczyna braku i ogłoszenie. */
interface GuardState {
  guard: SecretsGuard | null;
  reason: string;
  announced: boolean;
}

/** Przyczyna domyślna: Danaco Code nie ładuje modułu Pythona z katalogu guardów. */
const FALLBACK_REASON = "secrets_guard is not loaded by Danaco Code; the fallback list is in use";

/** Stan procesu; `installSecretsGuard` podmienia go na czas sesji. */
const state: GuardState = { guard: null, reason: FALLBACK_REASON, announced: false };

/** Instaluje guard sekretów albo wraca do listy zapasowej z podaną przyczyną; zeruje ogłoszenie. */
function installSecretsGuard(guard: SecretsGuard | null, reason = guard === null ? FALLBACK_REASON : ""): void {
  state.guard = guard;
  state.reason = reason;
  state.announced = false;
}

/** Raport o źródle listy chronionej: źródło, plik guardu, przyczyna i wpisy ze zmiennej. */
interface GuardStatus {
  source: string;
  file: string;
  reason: string;
  protected_env: string[];
}

/** Źródło listy chronionej do jawnego raportu: `secrets_guard` albo `fallback` z przyczyną. */
function guardStatus(runtime: CoreRuntime): GuardStatus {
  return {
    source: state.guard === null ? "fallback" : "secrets_guard",
    file: state.guard === null ? "" : state.guard.file,
    reason: state.reason,
    protected_env: protectedEntries(runtime.env),
  };
}

// --- Postać kanoniczna ścieżki ---
/** Rozwija `~` i `~/…` do katalogu domowego ze środowiska. */
function expandUser(path: string, env: EnvSource): string {
  if (path === "~" || path.startsWith("~/")) return (env["HOME"] ?? "~") + path.slice(1);
  return path;
}

/**
 * Rozwiązuje dowiązania jak `realpath` w trybie łagodnym: najgłębszy istniejący przedrostek jest
 * rozwiązywany, a brakująca reszta doklejana bez zmian.
 */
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

/**
 * Zwraca postać leksykalną i rozwiązaną ścieżki: `~`, ścieżka względna wobec `cwd`, `..`,
 * dowiązania symboliczne. Wartość pusta, biała, z bajtem zerowym albo niebędąca napisem rzuca
 * `PolicyDenied`.
 */
function canonical(path: unknown, cwd: string, env: EnvSource): [string, string] {
  if (typeof path !== "string" || !path.trim() || path.includes("\u0000")) throw new PolicyDenied("Path is empty or contains a zero byte.");
  const expanded = expandUser(path.trim(), env);
  const lexical = normalize(isAbsolute(expanded) ? expanded : join(cwd, expanded)).replace(/(.)\/+$/, "$1");
  return [lexical, realpathLoose(lexical)];
}

/** Czy ścieżka leży pod korzeniem z poszanowaniem granicy członu; korzeń `/` obejmuje wszystko. */
function isUnder(path: string, root: string): boolean {
  const trimmed = root.replace(/\/+$/, "") || "/";
  return path === trimmed || path.startsWith(trimmed + "/") || trimmed === "/";
}

// --- Lista chroniona ze zmiennej i człony zawsze chronione ---
/** Ścieżki z `DANACO_TOOLS_FILES_PATHS_PROTECTED` (dwukropki, puste i białe pomijane). */
function protectedEntries(env: EnvSource): string[] {
  return protectedPathsSetting(env)
    .split(":")
    .filter((item) => item.trim().length > 0);
}

/** Korzenie chronione w postaci leksykalnej i rozwiązanej, bez duplikatów. */
function protectedRoots(runtime: CoreRuntime): string[] {
  const { env, cwd } = runtime;
  const roots: string[] = [];
  for (const entry of protectedEntries(env)) {
    const expanded = expandUser(entry.trim(), env);
    const absolute = normalize(isAbsolute(expanded) ? expanded : join(cwd, expanded)).replace(/(.)\/+$/, "$1");
    for (const item of [absolute, realpathLoose(absolute)]) if (!roots.includes(item)) roots.push(item);
  }
  return roots;
}

/** Człony chronione zawsze, także z zainstalowanym guardem. */
const ALWAYS_SEGMENTS = [".gnupg"];
/** Człony chronione listą zapasową, gdy guard sekretów nie jest zainstalowany. */
const FALLBACK_SEGMENTS = [".sekrety", ".ssh", ".gnupg"];
/** Sufiksy szablonów plików środowiska, które nie są poświadczeniem. */
const ENV_TEMPLATE_SUFFIXES = [".example", ".sample", ".template", ".dist", ".tpl"];
/** Drzewa i pliki listy zapasowej. */
const FALLBACK_TREES = ["/root", "/etc/shadow", "/etc/gshadow"];

/** Czy którykolwiek człon ścieżki należy do listy członów. */
function segmentHit(path: string, segments: string[]): boolean {
  return path.split("/").some((part) => segments.includes(part));
}

/**
 * Lista zapasowa: pliki środowiska (`.env`, `.env.*` poza szablonami, `*.env`), `/root`
 * i hasła systemowe.
 */
function fallbackHit(path: string): boolean {
  const name = basename(path);
  const envFile = name === ".env" || name.endsWith(".env") || (name.startsWith(".env.") && !ENV_TEMPLATE_SUFFIXES.some((suffix) => name.endsWith(suffix)));
  return envFile || FALLBACK_TREES.some((tree) => path === tree || path.startsWith(tree + "/") || (tree.startsWith("/etc/") && path.startsWith(tree)));
}

// --- Decyzja o ochronie i kontrola ścieżki z dziennikiem ---
/**
 * Czy ścieżka (po kanonizacji i rozwiązaniu dowiązań) jest chroniona. Błąd kanonizacji i wyjątek
 * guardu oznaczają ochronę; sprawdzane są obie postacie ścieżki.
 */
function isProtected(path: unknown, cwd: string | undefined, runtime: CoreRuntime): boolean {
  let lexical: string;
  let real: string;
  try {
    [lexical, real] = canonical(path, cwd || runtime.cwd, runtime.env);
  } catch {
    return true;
  }
  const candidates = lexical === real ? [lexical] : [lexical, real];
  const roots = protectedRoots(runtime);
  if (candidates.some((item) => roots.some((root) => isUnder(item, root)))) return true;
  if (candidates.some((item) => segmentHit(item, state.guard === null ? FALLBACK_SEGMENTS : ALWAYS_SEGMENTS))) return true;
  if (state.guard === null && candidates.some((item) => fallbackHit(item))) return true;
  if (state.guard !== null) {
    const directory = cwd || runtime.cwd;
    for (const item of candidates) {
      try {
        if (state.guard.secretPath(item, directory) || state.guard.secretPath(item + "/", directory)) return true;
      } catch {
        return true;
      }
    }
  }
  return false;
}

/** Zapisuje raz na proces zdarzenie `guard_source` z źródłem listy chronionej. */
function announceSource(runtime: CoreRuntime): void {
  if (state.announced) return;
  state.announced = true;
  const info = guardStatus(runtime);
  audit({ event: "guard_source", source: info.source, file: info.file, reason: info.reason }, runtime);
}

/**
 * Zwraca ścieżkę rozwiązaną albo rzuca `PolicyDenied`; decyzję zapisuje w dzienniku jako skrót
 * ścieżki bez treści. Ścieżka niepoprawna daje zdarzenie z przyczyną `invalid`.
 */
function checkPath(op: string, path: unknown, cwd: string | undefined, tool: string, runtime: CoreRuntime): string {
  announceSource(runtime);
  let real: string;
  try {
    [, real] = canonical(path, cwd || runtime.cwd, runtime.env);
  } catch (failure) {
    audit({ event: "path", tool, op, decision: "deny", reason: "invalid" }, runtime);
    throw failure;
  }
  const denied = isProtected(path, cwd, runtime);
  const hash = createHash("sha256").update(real, "utf8").digest("hex").slice(0, coreSettings(runtime.env).PATH_HASH_LEN);
  audit({ event: "path", tool, op, decision: denied ? "deny" : "allow", path_hash: hash }, runtime);
  if (denied) throw new PolicyDenied();
  return real;
}

/** Ścieżki niechronione z podanego zbioru, w zachowanej kolejności. */
function filterPaths(paths: Iterable<string>, cwd: string | undefined, runtime: CoreRuntime): string[] {
  return partitionPaths(paths, cwd, runtime)[0];
}

/** Para: ścieżki niechronione i liczba ukrytych przez politykę (licznik `hidden_by_policy`). */
function partitionPaths(paths: Iterable<string>, cwd: string | undefined, runtime: CoreRuntime): [string[], number] {
  const allowed: string[] = [];
  let hidden = 0;
  for (const item of paths) {
    if (isProtected(item, cwd, runtime)) hidden += 1;
    else allowed.push(item);
  }
  return [allowed, hidden];
}

/**
 * Wzorce wykluczeń dla `rg --glob`: człony chronione według stanu guardu oraz wpisy listy
 * chronionej leżące w `root` jako wzorzec ze ścieżką względną (`!`, dwie gwiazdki, ścieżka,
 * dwie gwiazdki).
 */
function exclusionGlobs(root: string, runtime: CoreRuntime): string[] {
  const segments = state.guard === null ? FALLBACK_SEGMENTS : ALWAYS_SEGMENTS;
  const patterns = segments.map((name) => "!**/" + name + "/**");
  const base = realpathLoose(resolve(root));
  for (const item of protectedRoots(runtime)) if (isUnder(item, base) && item !== base) patterns.push("!**/" + relative(base, item) + "/**");
  return patterns;
}

export {
  PolicyDenied,
  installSecretsGuard,
  guardStatus,
  canonical,
  isUnder,
  protectedEntries,
  protectedRoots,
  isProtected,
  checkPath,
  filterPaths,
  partitionPaths,
  exclusionGlobs,
};
export type { SecretsGuard, GuardStatus };
