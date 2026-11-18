// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kontroli ścieżek i maskowania podsystemu git. Odpowiada za kanonizację ścieżek,
// rozpoznanie ścieżek chronionych oraz maskowanie poświadczeń w treściach dla modelu.

import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { ToolError } from "../tool.ts";
import type { GitSettings } from "./settings.ts";

// --- Kanonizacja ścieżki ---
/** Para ścieżek: postać leksykalna (po normalizacji) i postać rozwiązana (po dowiązaniach). */
interface CanonicalPath {
  lexical: string;
  real: string;
}

/** Rozwiązuje dowiązania najdłuższego istniejącego przedrostka; brakujący ogon dokleja. */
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

/** Rozwija wiodące `~` katalogiem domowym z ustawień; bez katalogu ścieżka wraca bez zmian. */
function expandUser(path: string, home: string): string {
  if (home.length === 0 || !(path === "~" || path.startsWith("~/"))) return path;
  return (home.replace(/\/+$/, "") || "/") + path.slice(1);
}

/**
 * Kanonizuje ścieżkę: odrzuca pustą albo ze znakiem zerowym (`protected_path`), rozwija `~`,
 * ścieżkę względną wobec `cwd` i `..`, a następnie dowiązania symboliczne.
 */
function canonical(path: string, cwd: string, home: string): CanonicalPath {
  if (typeof path !== "string" || path.trim().length === 0 || path.includes("\0"))
    throw new ToolError("protected_path", "path is empty or contains a NUL character");
  const expanded = expandUser(path.trim(), home);
  const lexical = normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
  return { lexical, real: realpathLenient(lexical) };
}

// --- Reguły ochrony ścieżek ---
/** Człony ścieżki zawsze oznaczające katalog z poświadczeniami. */
const PROTECTED_SEGMENTS = [".sekrety", ".ssh", ".gnupg"];
/** Końcówki plików środowiska będących szablonami, które nie są chronione. */
const ENV_TEMPLATE_SUFFIXES = [".example", ".sample", ".template", ".dist", ".tpl"];
/** Drzewa systemowe chronione bez względu na ustawienia. */
const PROTECTED_TREES = ["/root", "/etc/shadow", "/etc/gshadow"];

/** Sprawdza, czy ścieżka leży pod korzeniem (albo jest nim); korzeń `/` obejmuje wszystko. */
function isUnder(path: string, root: string): boolean {
  const trimmed = root.replace(/\/+$/, "") || "/";
  return path === trimmed || path.startsWith(trimmed + "/") || trimmed === "/";
}

/** Czy nazwa pliku jest plikiem środowiska (`.env`, `*.env`, `.env.*` poza szablonami). */
function isEnvFile(name: string): boolean {
  if (name === ".env" || name.endsWith(".env")) return true;
  return name.startsWith(".env.") && !ENV_TEMPLATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** Czy ścieżka trafia w drzewo systemowe (`/root`, `/etc/shadow`, `/etc/gshadow`). */
function hitsSystemTree(path: string): boolean {
  return PROTECTED_TREES.some((tree) => path === tree || path.startsWith(tree + "/") || (tree.startsWith("/etc/") && path.startsWith(tree)));
}

/** Korzenie chronione z ustawień: każdy wpis w postaci bezwzględnej i rozwiązanej. */
function protectedRoots(settings: GitSettings, cwd: string): string[] {
  const roots: string[] = [];
  for (const entry of settings.protectedPaths) {
    const expanded = expandUser(entry.trim(), settings.home);
    const absolute = normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
    for (const item of [absolute, realpathLenient(absolute)]) if (!roots.includes(item)) roots.push(item);
  }
  return roots;
}

/**
 * Czy ścieżka (po kanonizacji) jest chroniona: korzeń z ustawień, człon z poświadczeniami, plik
 * środowiska albo drzewo systemowe. Ścieżka niekanonizowalna jest chroniona.
 */
function isProtected(path: string, cwd: string, settings: GitSettings): boolean {
  let pair: CanonicalPath;
  try {
    pair = canonical(path, cwd, settings.home);
  } catch {
    return true;
  }
  const candidates = pair.lexical === pair.real ? [pair.lexical] : [pair.lexical, pair.real];
  const roots = protectedRoots(settings, cwd);
  if (candidates.some((item) => roots.some((root) => isUnder(item, root)))) return true;
  if (candidates.some((item) => item.split("/").some((part) => PROTECTED_SEGMENTS.includes(part)))) return true;
  return candidates.some((item) => isEnvFile(basename(item)) || hitsSystemTree(item));
}

/** Zwraca ścieżkę rozwiązaną albo rzuca `protected_path` z operacją i nazwą narzędzia. */
function checkPath(op: string, path: string, cwd: string, settings: GitSettings, tool = ""): string {
  const pair = canonical(path, cwd, settings.home);
  if (isProtected(path, cwd, settings))
    throw new ToolError("protected_path", "path is protected by policy" + (tool ? " (" + tool + ", " + op + ")" : ""), "Choose a path outside the protected directories.");
  return pair.real;
}

/** Ścieżka względna wobec korzenia albo brak, gdy cel leży poza korzeniem. */
function relativeInside(root: string, target: string): string | undefined {
  const rel = relative(root, target);
  if (rel === "") return ".";
  if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return undefined;
  return rel;
}

// --- Maskowanie poświadczeń w tekście ---
/** Znacznik zastępujący zamaskowany fragment w komunikatach błędów. */
const MASK = "[MASKED]";
/** Najmniejsza długość wartości pary maskowanej w komunikacie. */
const MIN_VALUE = 8;
/** Długość wartości pary, do której wynik narzędzia nie jest maskowany. */
const MIN_RESULT_VALUE = 16;

/** Fragment nazwy niosącej poświadczenie, także w nazwach polskich. */
const FRAGMENT = "[A-Za-z0-9_]*(?:TOKEN|SECRET|SEKRET|KLUCZ|HASLO|HASŁO|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_KEY|AUTH(?:ORIZATION)?(?![A-Za-z]))[A-Za-z0-9_]*";
/** Blok klucza prywatnego PEM, także urwany. */
const BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
/** Wiersz nagłówka Authorization. */
const AUTH_HEADER = /^(\s*(?:proxy-)?authorization\s*:\s*)(?:(?:bearer|basic|token|digest)\s+)?\S+.*$/gim;
/** Token po słowie Bearer. */
const BEARER = /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
/** Znane formaty tokenów dostawców. */
const KNOWN = /\b(?:eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{5,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,})/g;
/** Hasło w części użytkownika adresu URL. */
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi;
/** Poświadczenie w opcji polecenia. */
const CLI_SECRET = /(--(?:password|passwd|pass|token|secret|api-?key|access-?token|auth-?token)(?:=|\s+))("[^"\n]*"|'[^'\n]*'|[^\s"']+)/gi;
/** Hasło po opcji `-p` klientów baz danych i sshpass. */
const DATABASE_PASSWORD = /(\b(?:mysql|mysqldump|mysqladmin|mariadb|sshpass)\b[^\n|;&]*?\s-p\s?)((?!-)[^\s'"]+)/gi;
/** Nagłówek `x-…` z kluczem, tokenem albo sekretem. */
const KEY_HEADER = /(\bx-[a-z0-9-]*(?:key|token|secret|auth)[a-z0-9-]*\s*:\s*)([^\s'"]{6,})/gi;
/** Para nazwa=wartość z nazwą niosącą poświadczenie. */
const PAIR = new RegExp("(\\b" + FRAGMENT + ")([\"']?\\s*[=:]\\s*)(\"[^\"\\n]*\"|'[^'\\n]*'|[^\\s\"',;]+)", "gi");
/** Końcówka nazwy zmiennej wskazującej ścieżkę, a nie poświadczenie. */
const PATH_SUFFIX = /(?:_FILE|_PATH|_PATHS|_DIR|_PLIK|_SCIEZKA|_KATALOG|_TOKENS|_SECRETS)(?:_[A-Z]+)?$/i;
/** Odwołanie z kropką w kodzie, np. `config.token`. */
const DOTTED = /^[A-Za-z_]\w*(?:\.\w+)+$/;

/** Funkcja dająca zamiennik dla rodzaju zamaskowanej treści. */
type Marker = (kind: string) => string;

/** Funkcja budująca zamiennik z zamiennika rodzaju i grup dopasowania (grupa 0 to całość). */
type Builder = (mark: string, groups: string[]) => string;

/**
 * Zamiennik pary nazwa=wartość. Tryb ścisły (wynik narzędzia) maskuje wartości dłuższe niż 16
 * znaków i pomija niecytowane wyrażenia kodu; zmienna ze ścieżką i krótka wartość zostają.
 */
function pairReplacement(groups: string[], marker: string, strict: boolean): string {
  const [match = "", name = "", sep = "", value = ""] = groups;
  const bare = value.replace(/^["']+|["']+$/g, "");
  const quoted = bare !== value;
  const tooShort = strict ? bare.length <= MIN_RESULT_VALUE : bare.length < MIN_VALUE;
  const codeExpression = strict && !quoted && (/[()$<>{}[\]]/.test(bare) || DOTTED.test(bare));
  if (tooShort || codeExpression || PATH_SUFFIX.test(name)) return match;
  return name + sep + marker;
}

/** Stosuje jedną regułę maskowania; rodzaj trafia do `found`, gdy treść została zmieniona. */
function applyRule(kind: string, pattern: RegExp, build: Builder, source: string, marker: Marker, found: string[] | undefined): string {
  return source.replace(pattern, (match: string, ...rest: unknown[]) => {
    const groups = [match, ...rest.slice(0, -2).map((item) => (typeof item === "string" ? item : ""))];
    const replacement = build(marker(kind), groups);
    if (replacement !== match && found !== undefined) found.push(kind);
    return replacement;
  });
}

/** Stosuje reguły maskowania w stałej kolejności; `found` zbiera rodzaje zamaskowanych treści. */
function masked(text: string, marker: Marker, strict: boolean, found: string[] | undefined): string {
  const head: Builder = (mark, groups) => (groups[1] ?? "") + mark;
  let result = applyRule("private key", BLOCK, (mark) => mark, text, marker, found);
  result = applyRule("authorization header", AUTH_HEADER, head, result, marker, found);
  result = applyRule("Bearer token", BEARER, (mark, groups) => (groups[1] ?? "") + " " + mark, result, marker, found);
  result = applyRule("provider token", KNOWN, (mark) => mark, result, marker, found);
  result = applyRule("URL credentials", URL_USERINFO, (mark, groups) => (groups[1] ?? "") + mark + (groups[3] ?? ""), result, marker, found);
  result = applyRule("command password", CLI_SECRET, head, result, marker, found);
  result = applyRule("command password", DATABASE_PASSWORD, head, result, marker, found);
  result = applyRule("key header", KEY_HEADER, head, result, marker, found);
  return applyRule("credential value", PAIR, (mark, groups) => pairReplacement(groups, mark, strict), result, marker, found);
}

/** Zastępuje poświadczenia znacznikiem `[MASKED]`; pusty tekst wraca bez zmian. */
function mask(text: string): string {
  if (!text) return text;
  return masked(text, () => MASK, false, undefined);
}

/**
 * Maskuje treść wyniku narzędzia znacznikiem `[MASKED: <rodzaj>]` z progiem 16 znaków dla
 * wartości zmiennych; zwraca tekst i rodzaje zamaskowanych fragmentów.
 */
function maskResult(text: string): { text: string; kinds: string[] } {
  if (!text) return { text, kinds: [] };
  const kinds: string[] = [];
  return { text: masked(text, (kind) => "[MASKED: " + kind + "]", true, kinds), kinds };
}

/** Maskuje rekurencyjnie każdy napis w wartości (tablice i obiekty); inne typy zostają. */
function maskValue<T>(value: T): T {
  if (typeof value === "string") return maskResult(value).text as T;
  if (Array.isArray(value)) return value.map((item) => maskValue(item)) as T;
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, maskValue(item)])) as T;
  return value;
}

export { canonical, isProtected, checkPath, relativeInside, mask, maskResult, maskValue, MASK };
export type { CanonicalPath };
