// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł strażnika ścieżek podsystemu files. Odpowiada za kanonizację ścieżek, rozpoznanie
// ścieżek chronionych (korzenie z ustawień, człony .sekrety/.ssh/.gnupg, pliki środowiska,
// drzewa systemowe), wzorce wykluczeń dla rg oraz maskowanie poświadczeń w wynikach.

import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { ToolError } from "../tool.ts";
import type { EnvSource } from "../../config/index.ts";
import { homeDir } from "./settings.ts";
import type { FilesSettings } from "./settings.ts";

// --- Kanonizacja ścieżki ---
/** Para ścieżek: postać leksykalna (po normalizacji) i postać rozwiązana (po dowiązaniach). */
interface CanonicalPath {
  lexical: string;
  real: string;
}

/**
 * Rozwiązuje dowiązania najdłuższego istniejącego przedrostka ścieżki; brakujący ogon jest
 * doklejany bez zmian, więc nieistniejący plik ma postać rozwiązaną swojego katalogu.
 */
function realpathLenient(path: string): string {
  let head = path;
  const tail: string[] = [];
  while (head !== dirname(head)) {
    try {
      return tail.length === 0 ? realpathSync(head) : join(realpathSync(head), ...tail.reverse());
    } catch {
      tail.push(basename(head));
      head = dirname(head);
    }
  }
  return tail.length === 0 ? head : join(head, ...tail.reverse());
}

/** Błąd polityki ścieżek: ten sam komunikat dla pliku istniejącego i brakującego. */
function policyDenied(message = "protected path: access refused by policy"): ToolError {
  return new ToolError("protected_path", message, "Choose a path outside the protected directories.");
}

/**
 * Kanonizuje ścieżkę: pusta albo ze znakiem zerowym to `protected_path`; `~` jest rozwijane,
 * ścieżka względna liczona od `cwd`, `..` i dowiązania rozwiązywane.
 */
function canonical(path: unknown, cwd: string, env: EnvSource): CanonicalPath {
  if (typeof path !== "string" || path.trim().length === 0 || path.includes("\0"))
    throw policyDenied("path is empty or contains a NUL character");
  const trimmed = path.trim();
  const expanded = trimmed === "~" || trimmed.startsWith("~/") ? join(homeDir(env), trimmed.slice(1)) : trimmed;
  const lexical = normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
  return { lexical, real: realpathLenient(lexical) };
}

// --- Reguły ochrony ścieżek ---
/** Człony ścieżki zawsze oznaczające katalog z poświadczeniami (lista zapasowa pierwowzoru). */
const PROTECTED_SEGMENTS = [".sekrety", ".ssh", ".gnupg"];
/** Końcówki plików środowiska będących szablonami, które nie są chronione. */
const ENV_TEMPLATE_SUFFIXES = [".example", ".sample", ".template", ".dist", ".tpl"];
/** Drzewa systemowe chronione bez względu na ustawienia. */
const PROTECTED_TREES = ["/root", "/etc/shadow", "/etc/gshadow"];

/** Czy ścieżka leży w korzeniu (albo jest nim); korzeń `/` obejmuje wszystko. */
function isUnder(path: string, root: string): boolean {
  const clean = root.replace(/\/+$/, "") || "/";
  return clean === "/" || path === clean || path.startsWith(clean + "/");
}

/** Korzenie chronione z ustawień w postaci leksykalnej i rozwiązanej. */
function protectedRoots(settings: FilesSettings, cwd: string, env: EnvSource): string[] {
  const roots: string[] = [];
  // Lista jest rozdzielana dwukropkami jak w pozostałych narzędziach i w oryginale (mcp_guard.py);
  // inny separator sprawiał, że kilka ścieżek podanych razem nie było chronionych przy odczycie.
  const entries = settings.PATHS_PROTECTED.split(":").filter((item) => item.trim().length > 0);
  for (const entry of entries) {
    const expanded = entry.startsWith("~") ? join(homeDir(env), entry.slice(1)) : entry;
    const absolute = normalize(isAbsolute(expanded) ? expanded : join(cwd, expanded));
    for (const item of [absolute, realpathLenient(absolute)]) if (!roots.includes(item)) roots.push(item);
  }
  return roots;
}

/** Czy nazwa pliku to plik środowiska (`.env`, `.env.*` poza szablonami, `*.env`). */
function isEnvFile(name: string): boolean {
  if (name === ".env" || name.endsWith(".env")) return true;
  return name.startsWith(".env.") && !ENV_TEMPLATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** Czy ścieżka trafia w listę zapasową: plik środowiska albo drzewo systemowe. */
function fallbackHit(path: string): boolean {
  if (isEnvFile(basename(path))) return true;
  return PROTECTED_TREES.some((tree) => path === tree || path.startsWith(tree + "/") || (tree.startsWith("/etc/") && path.startsWith(tree)));
}

/** Czy ścieżka (po kanonizacji i rozwiązaniu dowiązań) jest chroniona; ścieżka błędna też. */
function isProtected(path: unknown, settings: FilesSettings, cwd: string, env: EnvSource): boolean {
  let pair: CanonicalPath;
  try {
    pair = canonical(path, cwd, env);
  } catch {
    return true;
  }
  const candidates = pair.lexical === pair.real ? [pair.lexical] : [pair.lexical, pair.real];
  const roots = protectedRoots(settings, cwd, env);
  for (const item of candidates) {
    if (roots.some((root) => isUnder(item, root))) return true;
    if (item.split("/").some((part) => PROTECTED_SEGMENTS.includes(part))) return true;
    if (fallbackHit(item)) return true;
  }
  return false;
}

/**
 * Kontrola polityki przed dotknięciem systemu plików: zwraca ścieżkę rozwiązaną albo rzuca
 * `protected_path` bez ujawnienia, czy plik istnieje.
 */
function checkPath(path: unknown, settings: FilesSettings, cwd: string, env: EnvSource): string {
  const pair = canonical(path, cwd, env);
  if (isProtected(path, settings, cwd, env)) throw policyDenied();
  return pair.real;
}

/**
 * Wzorce `!…` dla `rg --glob`: człony chronione oraz korzenie z ustawień leżące w `root`, w postaci
 * `!` + `**` + `/ścieżka względna/` + `**`, niezależnej od katalogu roboczego procesu.
 */
function exclusionGlobs(root: string, settings: FilesSettings, cwd: string, env: EnvSource): string[] {
  const patterns = PROTECTED_SEGMENTS.map((name) => "!**/" + name + "/**");
  const base = realpathLenient(root);
  for (const item of protectedRoots(settings, cwd, env))
    if (isUnder(item, base) && item !== base) patterns.push("!**/" + relative(base, item) + "/**");
  return patterns;
}

// --- Maskowanie poświadczeń w wynikach ---
/** Blok klucza prywatnego PEM. */
const BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
/** Nagłówek Authorization. */
const AUTH_HEADER = /^(\s*(?:proxy-)?authorization\s*:\s*)(?:(?:bearer|basic|token|digest)\s+)?\S+.*$/gim;
/** Token Bearer poza nagłówkiem. */
const BEARER = /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
/** Znane formaty tokenów dostawców (JWT, GitHub, Slack, AWS, OpenAI). */
const KNOWN = /\b(?:eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{5,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,})\b/g;
/** Fragment nazwy zmiennej niosącej poświadczenie. */
const FRAGMENT = "[A-Za-z0-9_]*(?:TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_KEY|AUTH)[A-Za-z0-9_]*";
/** Para nazwa=wartość z nazwą poświadczenia. */
const PAIR = new RegExp("(\\b" + FRAGMENT + ")([\"']?\\s*[=:]\\s*)(\"[^\"\\n]*\"|'[^'\\n]*'|[^\\s\"',;]+)", "gi");
/** Dane uwierzytelniające w adresie URL. */
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi;
/** Hasło albo token w parametrze polecenia. */
const CLI_SECRET = /(--(?:password|passwd|pass|token|secret|api-?key|access-?token|auth-?token)(?:=|\s+))([^\s'"]+)/gi;
/** Hasło po `-p` w poleceniach baz danych i sshpass. */
const DATABASE_PASSWORD = /(\b(?:mysql|mysqldump|mysqladmin|mariadb|sshpass)\b[^\n|;&]*?\s-p\s?)((?!-)[^\s'"]+)/gi;
/** Nagłówek HTTP z kluczem. */
const KEY_HEADER = /(\bx-[a-z0-9-]*(?:key|token|secret|auth)[a-z0-9-]*\s*:\s*)([^\s'"]{6,})/gi;
/** Końcówka nazwy wskazująca ścieżkę, nie sekret. */
const PATH_SUFFIX = /(?:_FILE|_PATH|_PATHS|_DIR|_PLIK|_SCIEZKA|_KATALOG|_TOKENS|_SECRETS)(?:_[A-Z]+)?$/i;
/** Wyrażenie z kropkami (odwołanie w kodzie). */
const DOTTED = /^[A-Za-z_]\w*(?:\.\w+)+$/;
/** Próg długości wartości maskowanej w wyniku narzędzia. */
const MIN_RESULT_VALUE = 16;

/** Wynik maskowania: tekst i rodzaje zamaskowanych treści (po jednym wpisie na fragment). */
interface MaskOutcome {
  text: string;
  kinds: string[];
}

/** Zamiennik pary nazwa=wartość: krótkie wartości, ścieżki i wyrażenia kodu zostają. */
function pairReplacement(whole: string, groups: string[], marker: string): string {
  const name = groups[0] ?? "";
  const value = groups[2] ?? "";
  const bare = value.replace(/^["']|["']$/g, "");
  const quoted = bare !== value;
  const codeExpression = !quoted && (/[()$<>{}[\]]/.test(bare) || DOTTED.test(bare));
  if (bare.length <= MIN_RESULT_VALUE || codeExpression || PATH_SUFFIX.test(name)) return whole;
  return name + (groups[1] ?? "") + marker;
}

/** Stosuje jedną regułę na tekście; `build` dostaje całe dopasowanie, grupy i znacznik. */
function applyRule(kind: string, pattern: RegExp, build: (whole: string, groups: string[], marker: string) => string, source: string, kinds: string[]): string {
  const marker = "[MASKED: " + kind + "]";
  return source.replace(pattern, (whole: string, ...rest: unknown[]) => {
    const groups = rest.filter((item) => typeof item === "string" || item === undefined).slice(0, Math.max(0, rest.length - 2)) as string[];
    const replacement = build(whole, groups, marker);
    if (replacement !== whole) kinds.push(kind);
    return replacement;
  });
}

/**
 * Maskuje poświadczenia w treści wyniku: klucze prywatne, nagłówki autoryzacji, tokeny dostawców,
 * dane w adresach URL, hasła w poleceniach, nagłówki z kluczem oraz pary nazwa=wartość.
 */
function maskResult(text: string): MaskOutcome {
  if (text.length === 0) return { text, kinds: [] };
  const kinds: string[] = [];
  let out = applyRule("private key", BLOCK, (_w, _g, marker) => marker, text, kinds);
  out = applyRule("authorization header", AUTH_HEADER, (_w, g, marker) => (g[0] ?? "") + marker, out, kinds);
  out = applyRule("bearer token", BEARER, (_w, g, marker) => (g[0] ?? "") + " " + marker, out, kinds);
  out = applyRule("provider token", KNOWN, (_w, _g, marker) => marker, out, kinds);
  out = applyRule("credentials in URL", URL_USERINFO, (_w, g, marker) => (g[0] ?? "") + marker + (g[2] ?? ""), out, kinds);
  out = applyRule("password in command", CLI_SECRET, (_w, g, marker) => (g[0] ?? "") + marker, out, kinds);
  out = applyRule("password in command", DATABASE_PASSWORD, (_w, g, marker) => (g[0] ?? "") + marker, out, kinds);
  out = applyRule("key header", KEY_HEADER, (_w, g, marker) => (g[0] ?? "") + marker, out, kinds);
  out = applyRule("credential value", PAIR, pairReplacement, out, kinds);
  return { text: out, kinds };
}

export { canonical, checkPath, exclusionGlobs, isProtected, isUnder, maskResult, policyDenied, realpathLenient };
export type { CanonicalPath, MaskOutcome };
