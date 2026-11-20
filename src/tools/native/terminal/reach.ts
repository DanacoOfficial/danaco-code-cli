// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: reach (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wykrywa ścieżki chronione, które polecenie mogłoby osiągnąć w głąb drzewa
//   katalogu, przez napis złożony w treści polecenia albo przez wzorzec nazw rozwijany na dysku.
// Zależności: funkcja foldCode oraz typy GuardRules i PathGuard z modułu wspólnego narzędzi natywnych,
//   a także moduły systemu plików i ścieżek środowiska wykonawczego (node:fs, node:path).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readdirSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { foldCode } from "../core/index.ts";
import type { GuardRules, PathGuard } from "../core/index.ts";

const ENTRIES_MAX = 5000;
const DEPTH_MAX = 8;
const MATCHES_MAX = 500;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules"]);
const NAME_PATTERN = /[*?[\]{}]/;

/** Nazwy i człony chronione z reguł strażnicy: nazwy dosłowne w zbiorze, wzorce skompilowane jeden raz. */
class NameMatcher {
  readonly empty: boolean;
  readonly #literal: Set<string>;
  readonly #globs: Bun.Glob[];

  constructor(rules: GuardRules) {
    const names = [...rules.names, ...rules.segments];
    this.#literal = new Set(names.filter((name) => !NAME_PATTERN.test(name)));
    this.#globs = names.filter((name) => NAME_PATTERN.test(name)).map((name) => new Bun.Glob(name));
    this.empty = names.length === 0;
  }

  matches(name: string): boolean {
    return this.#literal.has(name) || (name.includes(".") && this.#globs.some((glob) => glob.match(name)));
  }
}

/** Pierwsza ścieżka chroniona w drzewie katalogu; `null`, gdy do granicy liczby wpisów żadnej nie ma. */
function protectedInTree(root: string, paths: PathGuard, matcher: NameMatcher, external: boolean): string | null {
  let budget = ENTRIES_MAX;
  const walk = (directory: string, depth: number): string | null => {
    let entries: Array<{ name: string; isDirectory(): boolean }>;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      budget -= 1;
      if (budget < 0) return null;
      const path = join(directory, entry.name);
      if ((external || matcher.matches(entry.name)) && paths.isProtected(path)) return path;
      const found = entry.isDirectory() && depth < DEPTH_MAX && !SKIPPED_DIRECTORIES.has(entry.name) ? walk(path, depth + 1) : null;
      if (found !== null) return found;
    }
    return null;
  };
  return walk(root, 0);
}

/** Ścieżka chroniona nazwana w treści po połączeniu napisów (`'.e'+'nv'`); `null`, gdy treść żadnej nie wymienia. */
function protectedToken(texts: readonly string[], directories: readonly string[], paths: PathGuard, matcher: NameMatcher): string | null {
  if (matcher.empty) return null;
  const seen = new Set<string>();
  for (const text of texts) {
    for (const match of foldCode(text).matchAll(/[\w.~-]+(?:\/[\w.~-]+)*/g)) {
      const token = match[0];
      if (seen.has(token) || !token.split("/").some((part) => matcher.matches(part))) continue;
      seen.add(token);
      const hit = directories.map((directory) => resolve(directory, token)).find((path) => paths.isProtected(path));
      if (hit !== undefined) return hit;
    }
  }
  return null;
}

/** Ścieżka chroniona wśród nazw pasujących do wzorca na dysku; wzorzec z `**` ocenia kontrola drzewa. */
function protectedMatch(pattern: string, directory: string, paths: PathGuard): string | null {
  if (pattern.includes("**")) return null;
  const base = isAbsolute(pattern) ? "/" : directory;
  const dot = pattern.split("/").some((part) => part.startsWith("."));
  let count = 0;
  try {
    for (const match of new Bun.Glob(isAbsolute(pattern) ? pattern.slice(1) : pattern).scanSync({ cwd: base, onlyFiles: false, dot })) {
      count += 1;
      if (count > MATCHES_MAX) return null;
      if (paths.isProtected(join(base, match))) return join(base, match);
    }
  } catch {
    return null;
  }
  return null;
}

export { NameMatcher, protectedInTree, protectedToken, protectedMatch };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
