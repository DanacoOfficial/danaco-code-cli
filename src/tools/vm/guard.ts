// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ścieżek chronionych podsystemu vm. Odpowiada za kontrolę ścieżek po stronie serwera
// (źródło wysyłki, cel pobrania, plik zrzutu) według listy zapasowej polityki rdzenia.

import { realpathSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, resolve } from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { ToolError } from "../tool.ts";

// --- Zmienna listy chronionej i stałe listy zapasowej ---
/** Grupa zmiennych plików: lista ścieżek chronionych rozdzielonych dwukropkami. */
const TOOLS_FILES_PATHS = defineGroup("TOOLS_FILES", {
  PATHS_PROTECTED: { kind: "string", fallback: "" },
});

/** Człony ścieżki zawsze chronione. */
const PROTECTED_SEGMENTS: readonly string[] = [".sekrety", ".ssh", ".gnupg"];
/** Drzewa chronione listy zapasowej. */
const PROTECTED_TREES: readonly string[] = ["/root", "/etc/shadow", "/etc/gshadow"];
/** Końcówki plików środowiska będących szablonami, które nie są chronione. */
const TEMPLATE_SUFFIXES: readonly string[] = [".example", ".sample", ".template", ".dist", ".tpl"];

// --- Kanonizacja ścieżki ---
/** Katalog domowy: `HOME` z przekazanego środowiska, a bez niej wpis konta w systemie. */
function homeDir(env: EnvSource): string {
  return env["HOME"] || userInfo().homedir;
}

/** Rozwija `~` na katalog domowy użytkownika. */
function expandHome(path: string, env: EnvSource): string {
  if (path === "~") return homeDir(env);
  return path.startsWith("~/") ? join(homeDir(env), path.slice(2)) : path;
}

/**
 * Zwraca postać leksykalną i rozwiązaną ścieżki: `~`, ścieżka względna wobec `cwd`, `..` oraz
 * dowiązania symboliczne najdłuższego istniejącego przedrostka. Ścieżka pusta albo ze znakiem
 * zerowym jest odrzucana błędem `protected_path`.
 */
function canonical(path: string, env: EnvSource, cwd: string): { lexical: string; real: string } {
  if (path.trim() === "" || path.includes("\0")) throw new ToolError("protected_path", "path is empty or contains a NUL character");
  const expanded = expandHome(path.trim(), env);
  const lexical = normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
  return { lexical, real: resolveReal(lexical) };
}

/** Rozwiązuje dowiązania najdłuższego istniejącego przedrostka i dokleja brakującą resztę. */
function resolveReal(lexical: string): string {
  let head = lexical;
  const tail: string[] = [];
  for (;;) {
    try {
      return tail.length === 0 ? realpathSync(head) : join(realpathSync(head), ...tail.reverse());
    } catch {
      const parent = dirname(head);
      if (parent === head) return lexical;
      tail.push(basename(head));
      head = parent;
    }
  }
}

// --- Reguły ochrony ---
/** Czy ścieżka leży w drzewie `root` (albo jest nim). */
function isUnder(path: string, root: string): boolean {
  const base = root.replace(/\/+$/, "") || "/";
  return base === "/" || path === base || path.startsWith(base + "/");
}

/** Korzenie chronione z listy w zmiennej środowiska, w postaci leksykalnej i rozwiązanej. */
function protectedRoots(env: EnvSource, cwd: string): string[] {
  const entries = readGroup(TOOLS_FILES_PATHS, env).PATHS_PROTECTED.split(":").filter((entry) => entry.trim() !== "");
  const roots: string[] = [];
  for (const entry of entries) {
    const expanded = expandHome(entry.trim(), env);
    const absolute = normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
    for (const item of [absolute, resolveReal(absolute)]) if (!roots.includes(item)) roots.push(item);
  }
  return roots;
}

/**
 * Czy nazwa pliku jest plikiem środowiska z poświadczeniami (`.env`, `.env.*` poza szablonami,
 * `*.env`).
 */
function isEnvFile(name: string): boolean {
  if (name === ".env" || name.endsWith(".env")) return true;
  return name.startsWith(".env.") && !TEMPLATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** Czy ścieżka trafia w listę zapasową: plik środowiska, `/root` albo pliki haseł systemu. */
function fallbackHit(path: string): boolean {
  if (isEnvFile(basename(path))) return true;
  return PROTECTED_TREES.some((tree) => path === tree || path.startsWith(tree + "/") || (tree.startsWith("/etc/") && path.startsWith(tree)));
}

/**
 * Czy ścieżka jest chroniona: wpisy listy ze zmiennej, człony `.sekrety`, `.ssh`, `.gnupg`, pliki
 * środowiska i drzewa systemowe; sprawdzana jest postać leksykalna i rozwiązana.
 */
function isProtected(path: string, env: EnvSource, cwd: string): boolean {
  let forms: { lexical: string; real: string };
  try {
    forms = canonical(path, env, cwd);
  } catch {
    return true;
  }
  const candidates = forms.lexical === forms.real ? [forms.lexical] : [forms.lexical, forms.real];
  const roots = protectedRoots(env, cwd);
  if (candidates.some((item) => roots.some((root) => isUnder(item, root)))) return true;
  if (candidates.some((item) => item.split("/").some((segment) => PROTECTED_SEGMENTS.includes(segment)))) return true;
  return candidates.some(fallbackHit);
}

// --- Kontrola ścieżki pola wejścia ---
/**
 * Sprawdza ścieżkę po stronie serwera dla pola `field`; ścieżka chroniona kończy się błędem
 * `invalid_argument` bez ujawnienia, czy istnieje. Zwraca ścieżkę bez zmian.
 */
function checkServerPath(path: string, field: string, env: EnvSource, cwd: string): string {
  if (isProtected(path, env, cwd)) {
    throw new ToolError("invalid_argument", "field " + field + ": protected path, access denied by policy", "do not look for a workaround");
  }
  return path;
}

export { TOOLS_FILES_PATHS, homeDir, canonical, isProtected, checkServerPath };
