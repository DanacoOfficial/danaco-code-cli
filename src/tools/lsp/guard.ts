// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ochrony ścieżek i maskowania podsystemu lsp. Odpowiada za kanonizację ścieżki,
// rozpoznanie ścieżek chronionych (lista operatora i reguły zapasowe) oraz maskowanie poświadczeń
// w tekście wyniku, jak `mcp_guard` pierwowzoru.

import * as fs from "node:fs";
import * as path from "node:path";
import { ToolError } from "../tool.ts";
import { readProtectedEntries } from "./settings.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Stałe reguł ochrony ---
/** Człony ścieżki zawsze chronione (katalogi kluczy i sekretów). */
const PROTECTED_SEGMENTS = [".sekrety", ".ssh", ".gnupg"] as const;
/** Przyrostki plików środowiska będących szablonami, które nie są chronione. */
const ENV_TEMPLATE_SUFFIXES = [".example", ".sample", ".template", ".dist", ".tpl"] as const;
/** Drzewa i pliki systemowe chronione bez listy operatora. */
const PROTECTED_TREES = ["/root", "/etc/shadow", "/etc/gshadow"] as const;
/** Komunikat odmowy; nie ujawnia, czy ścieżka istnieje. */
const DENIED_MESSAGE = "Protected path: access denied by policy.";

// --- Kanonizacja ścieżki ---
/**
 * Zwraca postać leksykalną i rozwiązaną ścieżki (`~` według HOME z przekazanego środowiska,
 * ścieżka względna wobec `cwd`, `..`, dowiązania). Pusta ścieżka albo znak zerowy dają `null`.
 */
function canonical(value: string, cwd: string, env: EnvSource): { lexical: string; real: string } | null {
  if (value.trim().length === 0 || value.includes("\0")) return null;
  const trimmed = value.trim();
  const home = env["HOME"] ?? "";
  const expanded = home !== "" && (trimmed === "~" || trimmed.startsWith("~/")) ? path.join(home, trimmed.slice(1)) : trimmed;
  const lexical = path.normalize(path.isAbsolute(expanded) ? expanded : path.join(cwd, expanded));
  let real = lexical;
  try {
    real = fs.realpathSync(lexical);
  } catch {
    real = lexical;
  }
  return { lexical, real };
}

/** Czy `candidate` leży w drzewie `root` (albo jest nim); korzeń `/` obejmuje wszystko. */
function isUnder(candidate: string, root: string): boolean {
  const trimmed = root.replace(/\/+$/, "") || "/";
  return trimmed === "/" || candidate === trimmed || candidate.startsWith(trimmed + "/");
}

/** Chronione korzenie z listy operatora w postaci leksykalnej i rozwiązanej. */
function protectedRoots(cwd: string, env: EnvSource): string[] {
  const roots: string[] = [];
  for (const entry of readProtectedEntries(env)) {
    const forms = canonical(entry, cwd, env);
    if (forms === null) continue;
    for (const item of [forms.lexical, forms.real]) if (!roots.includes(item)) roots.push(item);
  }
  return roots;
}

/** Czy nazwa pliku jest plikiem środowiska (`.env`, `*.env`, `.env.*` poza szablonami). */
function isEnvFile(name: string): boolean {
  if (name === ".env" || name.endsWith(".env")) return true;
  return name.startsWith(".env.") && !ENV_TEMPLATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** Reguły zapasowe: człony chronione, pliki środowiska, drzewa systemowe. */
function fallbackHit(candidate: string): boolean {
  if (candidate.split("/").some((part) => (PROTECTED_SEGMENTS as readonly string[]).includes(part))) return true;
  if (isEnvFile(path.basename(candidate))) return true;
  return PROTECTED_TREES.some((tree) => candidate === tree || candidate.startsWith(tree + "/") || (tree.startsWith("/etc/") && candidate.startsWith(tree)));
}

// --- Decyzje o ścieżce ---
/** Czy ścieżka (po kanonizacji) jest chroniona; ścieżka niepoprawna liczy się jako chroniona. */
function isProtected(value: string, cwd: string, env: EnvSource): boolean {
  const forms = canonical(value, cwd, env);
  if (forms === null) return true;
  const candidates = forms.lexical === forms.real ? [forms.lexical] : [forms.lexical, forms.real];
  const roots = protectedRoots(cwd, env);
  if (candidates.some((item) => roots.some((root) => isUnder(item, root)))) return true;
  return candidates.some(fallbackHit);
}

/**
 * Zwraca ścieżkę rozwiązaną albo rzuca `ToolError protected_path`; komunikat nie zdradza
 * istnienia ani treści pliku.
 */
function checkPath(value: string, cwd: string, env: EnvSource): string {
  const forms = canonical(value, cwd, env);
  if (forms === null || isProtected(value, cwd, env)) throw new ToolError("protected_path", DENIED_MESSAGE);
  return forms.real;
}

// --- Maskowanie poświadczeń w tekście wyniku ---
/** Próg długości wartości pary nazwa=wartość, powyżej którego wartość jest maskowana. */
const MIN_RESULT_VALUE = 16;
/** Blok klucza prywatnego PEM. */
const BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
/** Nagłówek Authorization z wartością. */
const AUTH_HEADER = /(authorization\s*[:=]\s*)(?:basic|bearer|token)?\s*[^\s"']+/gi;
/** Token Bearer poza nagłówkiem. */
const BEARER = /\b(bearer)\s+[A-Za-z0-9\-._~+/]{16,}=*/gi;
/** Znane formaty tokenów dostawców. */
const KNOWN = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9\-_]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g;
/** Dane logowania w adresie URL. */
const URL_USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s@/]+(@)/gi;
/** Para nazwa=wartość dla nazw niosących poświadczenie. */
const PAIR = /\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|AUTH)[A-Za-z0-9_]*)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi;
/** Nazwy zmiennych ze ścieżką, których wartości nie są sekretem. */
const PATH_SUFFIX = /(?:_PATH|_FILE|_DIR)$/i;
/** Wyrażenie z kropkami w stylu odwołania w kodzie. */
const DOTTED = /^[A-Za-z_]\w*(?:\.\w+)+$/;

/** Buduje znacznik maskowania dla rodzaju treści. */
function marker(kind: string): string {
  return "[MASKED: " + kind + "]";
}

/**
 * Maskuje poświadczenia w tekście wyniku narzędzia w stałej kolejności reguł; zwraca tekst
 * i listę rodzajów zamaskowanych fragmentów. Krótkie wartości i wyrażenia kodu zostają.
 */
function maskResult(text: string): { text: string; found: string[] } {
  if (text.length === 0) return { text, found: [] };
  const found: string[] = [];
  const apply = (kind: string, pattern: RegExp, source: string, build: (match: RegExpExecArray) => string | null): string =>
    source.replace(pattern, (...parts) => {
      const match = parts as unknown as RegExpExecArray;
      const replacement = build(match);
      if (replacement === null) return match[0];
      found.push(kind);
      return replacement;
    });
  let output = apply("private key", BLOCK, text, () => marker("private key"));
  output = apply("authorization header", AUTH_HEADER, output, (m) => String(m[1]) + marker("authorization header"));
  output = apply("bearer token", BEARER, output, (m) => String(m[1]) + " " + marker("bearer token"));
  output = apply("provider token", KNOWN, output, () => marker("provider token"));
  output = apply("credentials in URL", URL_USERINFO, output, (m) => String(m[1]) + marker("credentials in URL") + String(m[2]));
  output = apply("credential value", PAIR, output, (m) => {
    const name = String(m[1]);
    const value = String(m[3]);
    const bare = value.replace(/^["']|["']$/g, "");
    const quoted = bare !== value;
    const codeExpression = !quoted && (/[()$<>{}[\]]/.test(bare) || DOTTED.test(bare));
    if (bare.length <= MIN_RESULT_VALUE || codeExpression || PATH_SUFFIX.test(name)) return null;
    return name + String(m[2]) + marker("credential value");
  });
  return { text: output, found };
}

export { canonical, isProtected, checkPath, maskResult, DENIED_MESSAGE };
