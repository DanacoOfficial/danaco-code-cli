// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ochrony podsystemu shell. Odpowiada za ścieżki chronione (kontrola przed użyciem jako
// cwd albo stdin_file), maskowanie poświadczeń w tekstach dla modelu i operatora oraz za
// środowisko polecenia bez zmiennych niosących poświadczenia.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EnvSource } from "../../config/index.ts";
import { ToolError } from "../tool.ts";
import type { ShellSettings } from "./settings.ts";

// --- Ścieżki chronione ---
/** Katalog domowy: `HOME` z przekazanego środowiska, inaczej wpis konta w bazie systemu. */
function homeDirectory(env: EnvSource): string {
  const home = env["HOME"];
  return home !== undefined && home !== "" ? home : os.userInfo().homedir;
}

/** Rozwija początkowe `~` albo `~/` do katalogu domowego; inne ścieżki zwraca bez zmian. */
function expandHome(target: string, env: EnvSource): string {
  return target === "~" || target.startsWith("~/") ? path.join(homeDirectory(env), target.slice(1)) : target;
}

/** Rozwija `~` do katalogu domowego i sprowadza ścieżkę do bezwzględnej względem `cwd`. */
function canonical(target: string, env: EnvSource, cwd: string): string {
  return path.resolve(cwd, expandHome(target, env));
}

/** Czy `item` leży w `root` albo jest nim. */
function isUnder(item: string, root: string): boolean {
  const relative = path.relative(root, item);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * Rozwiązuje dowiązania najgłębszego istniejącego przodka ścieżki i dokleja brakującą resztę,
 * dzięki czemu `link/nowy-plik` wskazuje katalog docelowy dowiązania.
 */
function realpathLenient(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    const parent = path.dirname(target);
    if (parent === target) return target;
    return path.join(realpathLenient(parent), path.basename(target));
  }
}

/**
 * Czy ścieżka (po kanonizacji i rozwiązaniu dowiązań istniejących przodków) leży pod katalogiem
 * z `PROTECTED_PATHS` albo zawiera segment z `PROTECTED_SEGMENTS`.
 */
function isProtected(target: string, settings: ShellSettings, env: EnvSource, cwd = process.cwd()): boolean {
  const lexical = canonical(target, env, cwd);
  const real = realpathLenient(lexical);
  const candidates = lexical === real ? [lexical] : [lexical, real];
  const roots = settings.PROTECTED_PATHS.map((root) => canonical(root, env, cwd));
  if (candidates.some((item) => roots.some((root) => isUnder(item, root)))) return true;
  const segments = new Set(settings.PROTECTED_SEGMENTS);
  return candidates.some((item) => item.split(path.sep).some((segment) => segments.has(segment)));
}

/**
 * Zwraca ścieżkę bezwzględną albo rzuca `ToolError protected_path`; komunikat nie ujawnia, czy
 * ścieżka istnieje.
 */
function checkPath(target: string, settings: ShellSettings, env: EnvSource, cwd = process.cwd()): string {
  const resolved = canonical(target, env, cwd);
  if (isProtected(resolved, settings, env, cwd))
    throw new ToolError("protected_path", "Protected path: access denied by policy.", "Use a path outside protected directories.");
  return resolved;
}

// --- Maskowanie poświadczeń ---
/** Znacznik zastępujący poświadczenie. */
const MASK = "[MASKED]";
/** Blok klucza prywatnego PEM, także bez wiersza końcowego. */
const BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|(?![\s\S]))/g;
/** Nagłówek Authorization w wierszu. */
const AUTH_HEADER_RE = /^(\s*(?:proxy-)?authorization\s*:\s*)(?:(?:bearer|basic|token|digest)\s+)?\S+.*$/gim;
/** Token po słowie Bearer. */
const BEARER_RE = /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
/** Znane formaty tokenów dostawców. */
const KNOWN_RE =
  /\b(?:eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{5,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,})/g;
/** Hasło w części użytkownika adresu URL. */
const URL_USERINFO_RE = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi;
/** Hasło albo token podany flagą wiersza poleceń. */
const CLI_SECRET_RE = /(--(?:password|passwd|pass|token|secret|api-?key|access-?token|auth-?token)(?:=|\s+))("[^"\n]*"|'[^'\n]*'|[^\s"']+)/gi;
/** Hasło po `-p` klientów baz danych i sshpass. */
const DATABASE_PASSWORD_RE = /(\b(?:mysql|mysqldump|mysqladmin|mariadb|sshpass)\b[^\n|;&]*?\s-p\s?)((?!-)[^\s'"]+)/gi;
/** Nagłówek `x-*-key`, `x-*-token` i podobne. */
const KEY_HEADER_RE = /(\bx-[a-z0-9-]*(?:key|token|secret|auth)[a-z0-9-]*\s*:\s*)([^\s'"]{6,})/gi;
/** Para nazwa=wartość z nazwą niosącą poświadczenie. */
const PAIR_RE =
  /(\b[A-Za-z0-9_]*(?:TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_KEY|AUTH(?:ORIZATION)?(?![A-Za-z]))[A-Za-z0-9_]*)(["']?\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/gi;
/** Końcówka nazwy wskazująca ścieżkę, nie sekret. */
const PATH_SUFFIX_RE = /(?:_FILE|_PATH|_PATHS|_DIR|_PLIK|_SCIEZKA|_KATALOG|_TOKENS|_SECRETS)(?:_[A-Z]+)?$/i;
/** Najkrótsza wartość uznawana za sekret w parze nazwa=wartość. */
const MIN_VALUE = 8;

/** Zamiennik pary nazwa=wartość: krótkie wartości i nazwy ze ścieżką pozostają bez zmian. */
function pairReplacement(whole: string, name: string, separator: string, value: string): string {
  const bare = value.replace(/^["']|["']$/g, "");
  if (bare.length < MIN_VALUE || PATH_SUFFIX_RE.test(name)) return whole;
  return name + separator + MASK;
}

/**
 * Zastępuje poświadczenia znacznikiem `[MASKED]`: bloki kluczy prywatnych, nagłówki
 * autoryzacji, Bearer, znane tokeny, dane w adresie URL, hasła w poleceniach, nagłówki z kluczem
 * oraz pary nazwa=wartość dla nazw z TOKEN/SECRET/PASSWORD/API_KEY/PRIVATE_KEY/AUTH.
 */
function mask(text: string): string {
  if (text === "") return text;
  let result = text.replace(BLOCK_RE, MASK);
  result = result.replace(AUTH_HEADER_RE, (_whole, head: string) => head + MASK);
  result = result.replace(BEARER_RE, (_whole, word: string) => word + " " + MASK);
  result = result.replace(KNOWN_RE, MASK);
  result = result.replace(URL_USERINFO_RE, (_whole, head: string, _value: string, tail: string) => head + MASK + tail);
  result = result.replace(CLI_SECRET_RE, (_whole, head: string) => head + MASK);
  result = result.replace(DATABASE_PASSWORD_RE, (_whole, head: string) => head + MASK);
  result = result.replace(KEY_HEADER_RE, (_whole, head: string) => head + MASK);
  return result.replace(PAIR_RE, (whole, name: string, separator: string, value: string) => pairReplacement(whole, name, separator, value));
}

// --- Środowisko polecenia ---
/** Zmienne systemowe przekazywane poleceniom. */
const COMMAND_NAMES: ReadonlySet<string> = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "LANG", "LANGUAGE", "LC_ALL", "TERM", "TZ", "TMPDIR", "SHELL", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR",
]);
/** Przedrostki nazw przekazywanych poleceniom. */
const COMMAND_PREFIXES = ["LC_"];
/** Fragmenty nazw niosących poświadczenie. */
const BLOCKED_FRAGMENTS = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY", "PRIVATE_KEY", "AUTH"];
/**
 * Rodzina zmiennych narzędzi, w której liczy się tylko cały człon nazwy (BUDGET_TOKENS przechodzi).
 */
const FAMILY_PREFIXES = ["DCC_TOOLS_", "DANACO_CODE_CLI_TOOLS_", "DANACO_TOOLS_"];
/** Nazwy przepuszczane mimo fragmentu (limit wyniku, nie poświadczenie). */
const PASSTHROUGH_NAMES: ReadonlySet<string> = new Set(["MAX_MCP_OUTPUT_TOKENS"]);

/** Czy nazwa zmiennej niesie poświadczenie. */
function isCredentialName(name: string): boolean {
  if (PASSTHROUGH_NAMES.has(name)) return false;
  const upper = name.toUpperCase();
  if (!FAMILY_PREFIXES.some((prefix) => name.startsWith(prefix))) return BLOCKED_FRAGMENTS.some((fragment) => upper.includes(fragment));
  const segments = upper.split("_");
  return BLOCKED_FRAGMENTS.some((fragment) => {
    const parts = fragment.split("_");
    for (let i = 0; i + parts.length <= segments.length; i++)
      if (parts.every((part, index) => segments[i + index] === part)) return true;
    return false;
  });
}

/**
 * Środowisko polecenia: zestaw systemowy bez poświadczeń ze `source`, jawne dopiski `extra`
 * (TMPDIR, DANACO_SESSION, identyfikator sesji), nazwy z `allowed` (wartości ze `source`,
 * nigdy poświadczenia) i zmienne z pola `env` (`fields`).
 */
function commandEnvironment(
  source: EnvSource,
  extra: Record<string, string>,
  allowed: readonly string[],
  fields: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || isCredentialName(name)) continue;
    if (COMMAND_NAMES.has(name) || COMMAND_PREFIXES.some((prefix) => name.startsWith(prefix))) env[name] = value;
  }
  Object.assign(env, extra);
  for (const name of allowed) {
    const value = source[name];
    if (value !== undefined && !isCredentialName(name)) env[name] = value;
  }
  return Object.assign(env, fields);
}

export { MASK, homeDirectory, expandHome, isProtected, checkPath, mask, isCredentialName, commandEnvironment };
