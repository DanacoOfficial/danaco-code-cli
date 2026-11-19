// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kanonizacja i ochrona ścieżek oraz maskowanie poświadczeń w wynikach podsystemu lsp.

import * as fs from "node:fs";
import * as path from "node:path";
import { ToolError } from "../tool.ts";
import { readProtectedEntries } from "./settings.ts";
import type { EnvSource } from "../../config/index.ts";

/** Człony ścieżki zawsze chronione. */
const PROTECTED_SEGMENTS = [".sekrety", ".ssh", ".gnupg"] as const;
/** Przyrostki szablonów plików środowiska (niechronione). */
const ENV_TEMPLATE_SUFFIXES = [".example", ".sample", ".template", ".dist", ".tpl"] as const;
/** Chronione drzewa i pliki systemowe. */
const PROTECTED_TREES = ["/root", "/etc/shadow", "/etc/gshadow"] as const;
/** Komunikat odmowy; nie ujawnia, czy ścieżka istnieje. */
const DENIED_MESSAGE = "Protected path: access denied by policy.";

/** Postać leksykalna i rozwiązana ścieżki (`~`, ścieżka względna, `..`, dowiązania); pusta ścieżka albo znak zerowy dają `null`. */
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

/** Czy `candidate` leży w drzewie `root` albo jest nim. */
function isUnder(candidate: string, root: string): boolean {
  const trimmed = root.replace(/\/+$/, "") || "/";
  return trimmed === "/" || candidate === trimmed || candidate.startsWith(trimmed + "/");
}

/** Chronione korzenie z listy operatora. */
function protectedRoots(cwd: string, env: EnvSource): string[] {
  const roots: string[] = [];
  for (const entry of readProtectedEntries(env)) {
    const forms = canonical(entry, cwd, env);
    if (forms === null) continue;
    for (const item of [forms.lexical, forms.real]) if (!roots.includes(item)) roots.push(item);
  }
  return roots;
}

/** Czy nazwa jest plikiem środowiska (poza szablonami). */
function isEnvFile(name: string): boolean {
  if (name === ".env" || name.endsWith(".env")) return true;
  return name.startsWith(".env.") && !ENV_TEMPLATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** Reguły zapasowe ochrony ścieżek. */
function fallbackHit(candidate: string): boolean {
  if (candidate.split("/").some((part) => (PROTECTED_SEGMENTS as readonly string[]).includes(part))) return true;
  if (isEnvFile(path.basename(candidate))) return true;
  return PROTECTED_TREES.some((tree) => candidate === tree || candidate.startsWith(tree + "/") || (tree.startsWith("/etc/") && candidate.startsWith(tree)));
}

/** Czy ścieżka jest chroniona; niepoprawna liczy się jako chroniona. */
function isProtected(value: string, cwd: string, env: EnvSource): boolean {
  const forms = canonical(value, cwd, env);
  if (forms === null) return true;
  const candidates = forms.lexical === forms.real ? [forms.lexical] : [forms.lexical, forms.real];
  const roots = protectedRoots(cwd, env);
  if (candidates.some((item) => roots.some((root) => isUnder(item, root)))) return true;
  return candidates.some(fallbackHit);
}

/** Zwraca ścieżkę rozwiązaną albo rzuca `ToolError protected_path` bez ujawniania pliku. */
function checkPath(value: string, cwd: string, env: EnvSource): string {
  const forms = canonical(value, cwd, env);
  if (forms === null || isProtected(value, cwd, env)) throw new ToolError("protected_path", DENIED_MESSAGE);
  return forms.real;
}

/** Wartości do tej długości nie są maskowane. */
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
/** Para nazwa=wartość z nazwą poświadczenia. */
const PAIR = /\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|AUTH)[A-Za-z0-9_]*)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi;
/** Nazwy zmiennych ze ścieżką (nie sekret). */
const PATH_SUFFIX = /(?:_PATH|_FILE|_DIR)$/i;
/** Odwołanie w kodzie z kropkami. */
const DOTTED = /^[A-Za-z_]\w*(?:\.\w+)+$/;

function marker(kind: string): string {
  return "[MASKED: " + kind + "]";
}

/** Maskuje poświadczenia w tekście wyniku (stała kolejność reguł); zwraca tekst i rodzaje zamaskowanych fragmentów. */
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
