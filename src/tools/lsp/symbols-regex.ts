// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł symboli z wyrażeń regularnych i ctags. Odpowiada za kształt symbolu, normalizację
// rodzaju, reguły regex dla JavaScript, TypeScript, Go, Rust, C i C++ oraz odczyt wyniku
// `ctags --output-format=json`.

import type { EnvSource } from "../../config/index.ts";
import { commandEnvironment } from "./settings.ts";
import type { LspSettings } from "./settings.ts";

// --- Kształt symbolu i rodzaje ---
/** Symbol kodu: nazwa, rodzaj, plik, wiersze, kontener i szczegół (np. sygnatura). */
interface CodeSymbol {
  name: string;
  kind: string;
  path: string;
  line: number;
  end_line: number;
  container: string;
  detail: string;
}

/** Rodzaje symboli przyjmowane przez pole `kind`. */
const KINDS: readonly string[] = ["class", "function", "method", "variable", "constant", "interface", "type", "enum", "module", "struct", "field"];

/** Aliasy rodzajów (m.in. z ctags) sprowadzane do listy `KINDS`. */
const KIND_ALIASES: Readonly<Record<string, string>> = {
  member: "method",
  func: "function",
  def: "function",
  var: "variable",
  const: "constant",
  namespace: "module",
  package: "module",
  typedef: "type",
  trait: "interface",
  macro: "constant",
  property: "field",
};

/** Sprowadza rodzaj do małych liter bez odstępów i rozwija aliasy; pusty napis zostaje pusty. */
function normalizeKind(kind: string): string {
  const text = (kind ?? "").trim().toLowerCase();
  return KIND_ALIASES[text] ?? text;
}

/** Buduje symbol; `end_line` równy 0 jest zastępowany wierszem początku. */
function makeSymbol(name: string, kind: string, filePath: string, line: number, endLine = 0, container = "", detail = ""): CodeSymbol {
  return { name, kind: normalizeKind(kind), path: filePath, line, end_line: endLine || line, container, detail };
}

// --- Reguły regex per język ---
/** Reguła: rodzaj symbolu i wzorzec z nazwą w pierwszej grupie, od początku wiersza. */
type RegexRule = readonly [kind: string, pattern: RegExp];

/** Reguły JavaScript: klasy, funkcje, funkcje strzałkowe przypisane do zmiennej, stałe. */
const JAVASCRIPT_RULES: readonly RegexRule[] = [
  ["class", /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/],
  ["function", /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/],
  ["function", /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/],
  ["constant", /^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*=/],
];

/** Reguły TypeScript dodawane do JavaScript: interfejsy, typy, wyliczenia. */
const TYPESCRIPT_ONLY_RULES: readonly RegexRule[] = [
  ["interface", /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/],
  ["type", /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/],
  ["enum", /^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/],
];

/** Reguły C: struktury, funkcje, makra. */
const C_RULES: readonly RegexRule[] = [
  ["struct", /^\s*(?:typedef\s+)?struct\s+([A-Za-z_]\w*)/],
  ["function", /^[A-Za-z_][\w\s*]*?\b([A-Za-z_]\w*)\s*\([^;]*\)\s*\{?\s*$/],
  ["constant", /^\s*#define\s+([A-Za-z_]\w*)/],
];

/** Język → reguły regex; język bez wpisu nie ma analizy regex. */
const REGEX_RULES: Readonly<Record<string, readonly RegexRule[]>> = {
  javascript: JAVASCRIPT_RULES,
  typescript: [...JAVASCRIPT_RULES, ...TYPESCRIPT_ONLY_RULES],
  go: [
    ["function", /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/],
    ["type", /^type\s+([A-Za-z_]\w*)\s+/],
    ["constant", /^(?:const|var)\s+([A-Za-z_]\w*)\b/],
  ],
  rust: [
    ["function", /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:const\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/],
    ["struct", /^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/],
    ["enum", /^\s*(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/],
    ["interface", /^\s*(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/],
    ["module", /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)/],
  ],
  c: C_RULES,
  cpp: [...C_RULES, ["class", /^\s*class\s+([A-Za-z_]\w*)/]],
};

/** Symbole z wierszy tekstu według reguł języka; pierwsza pasująca reguła wiersza wygrywa. */
function regexSymbols(filePath: string, text: string, language: string): CodeSymbol[] {
  const rules = REGEX_RULES[language] ?? [];
  const found: CodeSymbol[] = [];
  text.split(/\r\n|\r|\n/).forEach((line, index) => {
    for (const [kind, pattern] of rules) {
      const match = pattern.exec(line);
      if (match !== null) {
        found.push(makeSymbol(match[1]!, kind, filePath, index + 1));
        break;
      }
    }
  });
  return found;
}

// --- ctags ---
/** Ścieżka `ctags` w zmiennej PATH przekazanego środowiska albo `null`. */
function ctagsPath(env: EnvSource): string | null {
  return Bun.which("ctags", { PATH: env["PATH"] ?? "" });
}

/** Czy `ctags` jest dostępny w zmiennej PATH przekazanego środowiska. */
function ctagsAvailable(env: EnvSource): boolean {
  return ctagsPath(env) !== null;
}

/**
 * Symbole z `ctags --output-format=json` dla listy plików przekazanej na stdin; pusta lista plików,
 * brak narzędzia, błąd uruchomienia i przekroczenie czasu dają pustą listę. Wiersze nie-JSON oraz
 * wpisy inne niż `tag` są pomijane.
 */
function ctagsSymbols(paths: readonly string[], settings: LspSettings, env: EnvSource): CodeSymbol[] {
  const program = ctagsPath(env);
  if (paths.length === 0 || program === null) return [];
  let stdout: string;
  try {
    const done = Bun.spawnSync([program, "--output-format=json", "--fields=+nKSes", "--sort=no", "-f", "-", "-L", "-"], {
      env: commandEnvironment(env),
      stdin: new TextEncoder().encode(paths.join("\n")),
      stdout: "pipe",
      stderr: "pipe",
      timeout: settings.CTAGS_TIMEOUT_S * 1000,
      killSignal: "SIGKILL",
    });
    if (done.exitedDueToTimeout) return [];
    stdout = done.stdout.toString("utf-8");
  } catch {
    return [];
  }
  const found: CodeSymbol[] = [];
  for (const line of stdout.split("\n")) {
    let tag: Record<string, unknown>;
    try {
      tag = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (tag === null || typeof tag !== "object" || tag["_type"] !== "tag" || !tag["name"]) continue;
    found.push(
      makeSymbol(String(tag["name"]), String(tag["kind"] ?? ""), String(tag["path"] ?? ""), Number(tag["line"] ?? 1), Number(tag["end"] ?? 0) || 0, String(tag["scope"] ?? ""), String(tag["signature"] ?? "")),
    );
  }
  return found;
}

export { KINDS, KIND_ALIASES, REGEX_RULES, normalizeKind, makeSymbol, regexSymbols, ctagsAvailable, ctagsSymbols };
export type { CodeSymbol, RegexRule };
