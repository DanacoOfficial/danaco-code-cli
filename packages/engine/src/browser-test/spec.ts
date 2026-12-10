// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/browser-test/spec.ts
// Responsibility:   Format pliku specyfikacji testu przeglądarki: nazwy plików, nagłówek front matter, tytuł, kroki, kryteria „Passes when”, znacznik {run} oraz kontrola poprawności z ostrzeżeniami.
// Dependencies:     biblioteka standardowa (node:fs, node:path, node:crypto).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Katalog specyfikacji względem katalogu projektu. */
const SPECS_DIR = join(".danaco-test", "specs");
/** Domyślny budżet czasu jednej specyfikacji (około 3 minut). */
const DEFAULT_TIMEOUT_MS = 180_000;
/** Znacznik wartości własnej dla uruchomienia. */
const RUN_PLACEHOLDER = "{run}";

/** Jedno kryterium sekcji „Passes when”. */
interface Criterion {
  readonly kind: "must" | "must-not";
  readonly text: string;
}

/** Wczytana specyfikacja. */
interface Spec {
  readonly file: string;
  readonly id: string | null;
  readonly title: string;
  readonly steps: string;
  readonly criteria: readonly Criterion[];
  readonly allowNavigation: boolean;
  readonly timeoutMs: number | null;
  readonly tags: readonly string[];
  readonly area: string | null;
  /** Pozostałe klucze nagłówka: zachowane i ignorowane. */
  readonly extra: Readonly<Record<string, string>>;
  /** Czy treść używa znacznika {run}. */
  readonly usesRun: boolean;
}

/** Wynik wczytania: specyfikacja z ostrzeżeniami albo lista błędów. */
type SpecResult = { readonly ok: true; readonly spec: Spec; readonly warnings: readonly string[] } | { readonly ok: false; readonly errors: readonly string[] };

const FILE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*\.md$/;
const ID_PATTERN = /^dt_[a-z0-9]{8}$/;
const VAGUE_CRITERION = /^(the )?(page|app|site|screen) (loads|renders|opens)( (fine|correctly|successfully))?\.?$|^no errors?\.?$|^without errors?\.?$/i;

/** Czy plik w katalogu specyfikacji jest specyfikacją: kończy się `.md`, nie zaczyna się od `_` i nie jest README. */
function isSpecFileName(name: string): boolean {
  return name !== "README.md" && !name.startsWith("_") && name.endsWith(".md");
}

/** Nazwa pliku dla tytułu: małe słowa połączone łącznikami i `.md`. */
function specFileNameFor(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (slug === "" ? "spec" : slug) + ".md";
}

/** Nowy identyfikator specyfikacji `dt_` i 8 znaków; wpisuje go pomocnik uruchomienia, nie autor ręczny. */
function mintSpecId(random: (size: number) => Uint8Array = randomBytes): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  return "dt_" + Array.from(random(8), (byte) => alphabet[byte % alphabet.length]).join("");
}

/** Znacznik czasu uruchomienia w postaci `MMDD-HHMMSS` (czas lokalny), podstawiany za {run}. */
function runStamp(date: Date): string {
  const two = (value: number): string => String(value).padStart(2, "0");
  return two(date.getMonth() + 1) + two(date.getDate()) + "-" + two(date.getHours()) + two(date.getMinutes()) + two(date.getSeconds());
}

/** Podstawia znacznik uruchomienia za każde wystąpienie {run}. */
function expandRun(text: string, stamp: string): string {
  return text.split(RUN_PLACEHOLDER).join(stamp);
}

function stripComment(value: string): string {
  const match = /\s#/.exec(value);
  return (match === null ? value : value.slice(0, match.index)).trim();
}

function parseFrontMatter(lines: string[]): { values: Map<string, string>; rest: string[]; errors: string[] } {
  const values = new Map<string, string>();
  const errors: string[] = [];
  if (lines[0]?.trim() !== "---") return { values, rest: lines, errors };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end < 0) return { values, rest: lines, errors: ["front matter is not closed with ---"] };
  for (const line of lines.slice(1, end)) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const match = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (match === null) {
      errors.push("front matter line is not key: value: " + line.trim());
      continue;
    }
    values.set(match[1] as string, stripComment(match[2] as string));
  }
  return { values, rest: lines.slice(end + 1), errors };
}

function parseTags(raw: string): string[] | null {
  const inner = /^\[(.*)\]$/.exec(raw);
  if (inner === null) return raw === "" ? [] : null;
  return (inner[1] as string).split(",").map((tag) => tag.trim()).filter((tag) => tag !== "");
}

/** Reguły użycia {run}: nie w tytule i nie w ścieżce, nie przed cyfrą ani myślnikiem z cyfrą. */
function runPlaceholderProblems(title: string, steps: string, criteria: readonly Criterion[]): string[] {
  const problems: string[] = [];
  if (title.includes(RUN_PLACEHOLDER)) problems.push("{run} must not appear in the # heading");
  const text = [steps, ...criteria.map((criterion) => criterion.text)].join("\n");
  if (/(^|\s)\/[^\s]*\{run\}/.test(text) || /\{run\}[^\s]*\//.test(text)) problems.push("{run} must not appear in a path");
  if (/\{run\}(-?\d)/.test(text)) problems.push("{run} must not be followed by a digit or by a dash and a digit");
  return problems;
}

/**
 * Wczytuje specyfikację z tekstu pliku. Wymagane: tytuł `# …` w jednym wierszu, kroki pod nim i sekcja `## Passes when`
 * z co najmniej jednym wierszem `- Must: …` albo `- Must not: …`. Adres URL w specyfikacji jest błędem (adres pochodzi
 * z `baseUrl`). Ostrzeżenia: kryterium niesprawdzalne z ekranu końcowego ("the page loads", "no error"), {run} użyte
 * tylko po jednej stronie, {run} bez znacznika `creates-data`.
 */
function parseSpec(text: string, file: string): SpecResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!FILE_NAME.test(file.split("/").pop() ?? file)) errors.push("file name must be lower-case words joined by hyphens, ending in .md");
  const front = parseFrontMatter(text.replace(/\r\n?/g, "\n").split("\n"));
  errors.push(...front.errors);
  const extra: Record<string, string> = {};
  let id: string | null = null;
  let allowNavigation = false;
  let timeoutMs: number | null = null;
  let tags: string[] = [];
  let area: string | null = null;
  for (const [key, value] of front.values) {
    if (key === "id") {
      if (!ID_PATTERN.test(value)) errors.push("id must look like dt_ and 8 lower-case letters or digits");
      else id = value;
    } else if (key === "allow_navigation") {
      if (value !== "true" && value !== "false") errors.push("allow_navigation must be true or false");
      else allowNavigation = value === "true";
    } else if (key === "timeout_ms") {
      const number = Number(value);
      if (!Number.isInteger(number) || number <= 0) errors.push("timeout_ms must be a positive integer");
      else timeoutMs = number;
    } else if (key === "tags") {
      const parsed = parseTags(value);
      if (parsed === null) errors.push("tags must be a list like [creates-data]");
      else tags = parsed;
    } else if (key === "area") {
      if (!/^[a-z]+$/.test(value)) errors.push("area must be one lower-case word");
      else area = value;
    } else extra[key] = value;
  }
  const body = front.rest;
  const titleIndex = body.findIndex((line) => /^# \S/.test(line));
  if (titleIndex < 0) errors.push("the spec needs a # heading with its label");
  const passesIndex = body.findIndex((line) => /^##\s+Passes when\s*$/i.test(line));
  if (passesIndex < 0) errors.push("the spec needs a ## Passes when section");
  const title = titleIndex < 0 ? "" : (body[titleIndex] as string).slice(2).trim();
  const stepLines = body.slice(titleIndex < 0 ? 0 : titleIndex + 1, passesIndex < 0 ? body.length : passesIndex).filter((line) => !/^##\s+Steps\s*$/i.test(line));
  const steps = stepLines.join("\n").trim();
  if (steps === "" && titleIndex >= 0) errors.push("the spec needs steps: the goal and the data under the heading");
  const criteria: Criterion[] = [];
  if (passesIndex >= 0) {
    for (const line of body.slice(passesIndex + 1)) {
      const match = /^-\s+(Must not|Must):\s*(.*)$/.exec(line.trim());
      if (match === null) continue;
      const criterion: Criterion = { kind: match[1] === "Must" ? "must" : "must-not", text: (match[2] as string).trim() };
      if (criterion.text === "") errors.push("a Must line has no text");
      else if (VAGUE_CRITERION.test(criterion.text)) warnings.push('"' + criterion.text + '" is not checkable from the end screen: quote what must be visible');
      criteria.push(criterion);
    }
    if (criteria.length === 0) errors.push("## Passes when needs at least one - Must: or - Must not: line");
  }
  const whole = [title, steps, ...criteria.map((criterion) => criterion.text)].join("\n");
  if (/https?:\/\//i.test(whole)) errors.push("a spec holds no URL: the address comes from baseUrl, name pages by path");
  errors.push(...runPlaceholderProblems(title, steps, criteria));
  const usesRun = whole.includes(RUN_PLACEHOLDER);
  if (usesRun) {
    const inSteps = steps.includes(RUN_PLACEHOLDER);
    const inMust = criteria.some((criterion) => criterion.kind === "must" && criterion.text.includes(RUN_PLACEHOLDER));
    if (inSteps !== inMust) warnings.push("{run} should appear both in the value the steps type and in the Must line that quotes it");
    if (!tags.includes("creates-data")) warnings.push("a spec with {run} creates data: tag it creates-data");
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, spec: { file, id, title, steps, criteria, allowNavigation, timeoutMs, tags, area, extra, usesRun }, warnings };
}

/** Wczytuje wszystkie specyfikacje katalogu projektu; plik nieczytelny albo błędny trafia do `invalid` z listą błędów. */
function loadSpecs(projectDir: string): { specs: Spec[]; invalid: Array<{ file: string; errors: readonly string[] }> } {
  const dir = join(projectDir, SPECS_DIR);
  const specs: Spec[] = [];
  const invalid: Array<{ file: string; errors: readonly string[] }> = [];
  if (!existsSync(dir)) return { specs, invalid };
  for (const name of readdirSync(dir).filter(isSpecFileName).sort()) {
    let text: string;
    try {
      text = readFileSync(join(dir, name), "utf8");
    } catch (error) {
      invalid.push({ file: name, errors: [(error as Error).message] });
      continue;
    }
    const result = parseSpec(text, name);
    if (result.ok) specs.push(result.spec);
    else invalid.push({ file: name, errors: result.errors });
  }
  return { specs, invalid };
}

export { DEFAULT_TIMEOUT_MS, RUN_PLACEHOLDER, SPECS_DIR, expandRun, isSpecFileName, loadSpecs, mintSpecId, parseSpec, runStamp, specFileNameFor };
export type { Criterion, Spec, SpecResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
