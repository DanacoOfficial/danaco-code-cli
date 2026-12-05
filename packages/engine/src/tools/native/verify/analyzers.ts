// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/analyzers.ts
// Responsibility:   Moduł analyzers.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — narzędzia analizy statycznej.
 *
 * Moduł wykrywa w katalogu projektu zewnętrzne narzędzia analizy statycznej właściwe dla jego
 * języków i konfiguracji — lintery, kontrole typów i narzędzia formatujące — oraz sprowadza ich
 * różne formaty wyniku do jednolitych ustaleń jakości z wagą, położeniem w pliku, regułą i treścią.
 * Narzędzie bez programu dostępnego w środowisku trafia do wykazu brakujących.
 *
 * Zależności: moduł systemu plików i ścieżek środowiska wykonawczego, warstwa rdzenia narzędzi oraz
 * moduły wspólny, definicji frameworków i metryk jakości programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { existsSync, readFileSync } from "node:fs";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import type { EnvSource } from "../core/index.ts";
import { findProgram } from "./common.ts";
import { hasAny, readPackage } from "./frameworks.ts";
import type { CheckKind, Finding, Severity } from "./metrics.ts";

const SCRIPT_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];
const PRETTIER_EXTENSIONS = [...SCRIPT_EXTENSIONS, ".json", ".css", ".scss", ".md", ".yaml", ".yml", ".html", ".vue"];
const PYTHON_EXTENSIONS = [".py", ".pyi"];

/** To wynik procesu narzędzia analizy przekazywany parserowi: treść obu strumieni i kod wyjścia. */
interface ProcessText {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/** To zewnętrzne narzędzie projektu przypisane do jednej kontroli. */
interface AnalyzerTool {
  check: CheckKind;
  tool: string;
  program: string;
  extensions: readonly string[];
  /** Fałsz, gdy narzędzie sprawdza cały projekt i nie przyjmuje wykazu plików. */
  acceptsPaths: boolean;
  argv(paths: readonly string[]): string[];
  parse(output: ProcessText, dir: string): Finding[];
  /** To wiersz poleceń formatujący treść ze standardowego wejścia; tylko narzędzia formatujące. */
  stdinArgv?(file: string): string[];
}

/** Sprowadza ścieżkę pliku z wyniku narzędzia do postaci względem katalogu projektu z ukośnikami. */
function localPath(file: string, dir: string): string {
  const local = isAbsolute(file) && (file === dir || file.startsWith(dir + sep)) ? relative(dir, file) : file;
  return local.split(sep).join("/").replace(/^\.\//, "");
}

function finding(check: CheckKind, tool: string, severity: Severity, file: string, line: number, column: number, rule: string, message: string): Finding {
  return { severity, check, tool, file, line, column, rule, message: message.trim().replace(/\s+/g, " ").slice(0, 300) };
}

/** To wiersze `plik:wiersz:kolumna: [waga:] komunikat` (go vet, mypy, clippy w formacie krótkim). */
function parseColonLines(text: string, dir: string, check: CheckKind, tool: string): Finding[] {
  const found: Finding[] = [];
  for (const line of text.split("\n")) {
    const match = /^(.+?):(\d+):(?:(\d+):)?\s*(?:(error|warning|note)(?:\[[^\]]*\])?:\s*)?(.+)$/.exec(line.trim());
    if (match === null || match[4] === "note" || (match[1] as string).startsWith("#")) continue;
    const rule = /\[([\w-]+)\]\s*$/.exec(match[5] as string)?.[1] ?? "";
    found.push(finding(check, tool, match[4] === "warning" ? "warning" : "error", localPath(match[1] as string, dir), Number(match[2]), Number(match[3] ?? "1"), rule, (match[5] as string).replace(/\s*\[[\w-]+\]\s*$/, "")));
  }
  return found;
}

/** Odczytuje ustalenia kontroli typów `tsc` z wierszy `plik(wiersz,kolumna): waga TSkod: komunikat`. */
function parseTsc(output: ProcessText, dir: string): Finding[] {
  const found: Finding[] = [];
  for (const line of (output.stdout + "\n" + output.stderr).split("\n")) {
    const match = /^(.+?)\((\d+),(\d+)\): (error|warning) (TS\d+): (.+)$/.exec(line.trim());
    if (match !== null) found.push(finding("types", "tsc", match[4] === "warning" ? "warning" : "error", localPath(match[1] as string, dir), Number(match[2]), Number(match[3]), match[5] as string, match[6] as string));
  }
  return found;
}

/** To wiersze reportera `github` (biome): `::error title=reguła,file=plik,line=1,col=2::komunikat`. */
function parseGithubLines(text: string, dir: string, check: CheckKind, tool: string): Finding[] {
  const found: Finding[] = [];
  for (const line of text.split("\n")) {
    const match = /^::(error|warning|notice) (.*?)::(.*)$/.exec(line.trim());
    if (match === null) continue;
    const fields: Record<string, string> = {};
    for (const part of (match[2] as string).split(",")) {
      const [key, ...rest] = part.split("=");
      if (key !== undefined) fields[key.trim()] = rest.join("=");
    }
    const severity: Severity = check === "format" ? "warning" : match[1] === "error" ? "error" : match[1] === "warning" ? "warning" : "info";
    found.push(finding(check, tool, severity, localPath(fields["file"] ?? "", dir), Number(fields["line"] ?? "0"), Number(fields["col"] ?? "1"), check === "format" ? "format" : (fields["title"] ?? ""), check === "format" ? "plik wymaga formatowania" : (match[3] as string)));
  }
  return found;
}

interface EslintFile {
  filePath?: string;
  messages?: Array<{ ruleId?: string | null; severity?: number; message?: string; line?: number; column?: number }>;
}

/** Odczytuje ustalenia lintera `eslint` z jego raportu w formacie JSON. */
function parseEslint(output: ProcessText, dir: string): Finding[] {
  let report: EslintFile[];
  try {
    report = JSON.parse(output.stdout) as EslintFile[];
  } catch {
    return [];
  }
  return report.flatMap((file) =>
    (file.messages ?? []).map((item) => finding("lint", "eslint", item.severity === 2 ? "error" : "warning", localPath(file.filePath ?? "", dir), item.line ?? 0, item.column ?? 1, item.ruleId ?? "", item.message ?? "")),
  );
}

interface RuffItem {
  code?: string | null;
  message?: string;
  filename?: string;
  location?: { row?: number; column?: number };
}

/** Odczytuje ustalenia lintera `ruff` z jego raportu w formacie JSON; reguły z grupy błędów oznacza jako błąd. */
function parseRuff(output: ProcessText, dir: string): Finding[] {
  let report: RuffItem[];
  try {
    report = JSON.parse(output.stdout) as RuffItem[];
  } catch {
    return [];
  }
  return report.map((item) => {
    const code = item.code ?? "syntax";
    const severity: Severity = /^(F|E9|syntax)/.test(code) ? "error" : "warning";
    return finding("lint", "ruff", severity, localPath(item.filename ?? "", dir), item.location?.row ?? 0, item.location?.column ?? 1, code, item.message ?? "");
  });
}

/** To wzorzec wierszy wyniku `ruff format --check` wskazujących pliki wymagające sformatowania. */
const RUFF_UNFORMATTED = /^(?:Would reformat:\s*(.+)|-->\s*(.+?):\d+:\d+)$/;

/** Wykaz plików wymagających formatowania: jeden plik w wierszu albo wiersz pasujący do wzorca z nazwą pliku w grupie. */
function parseFileList(tool: string, pattern: RegExp | null): (output: ProcessText, dir: string) => Finding[] {
  return (output, dir) => {
    const found = new Map<string, Finding>();
    for (const raw of (output.stdout + "\n" + output.stderr).split("\n")) {
      const line = raw.trim();
      const match = pattern === null ? null : pattern.exec(line);
      const named = pattern === null ? line : (match?.[1] ?? match?.[2] ?? "");
      if (named === "") continue;
      const file = localPath(named, dir);
      if (existsSync(join(dir, file))) found.set(file, finding("format", tool, "warning", file, 0, 1, "format", "plik wymaga formatowania"));
    }
    return [...found.values()];
  };
}

function orProject(paths: readonly string[]): string[] {
  return paths.length > 0 ? [...paths] : ["."];
}

function hasSection(dir: string, file: string, pattern: RegExp): boolean {
  const path = join(dir, file);
  return existsSync(path) && pattern.test(readFileSync(path, "utf8"));
}

const ESLINT_FILES = ["eslint.config.js", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.ts", ".eslintrc", ".eslintrc.json", ".eslintrc.js", ".eslintrc.cjs", ".eslintrc.yml"];
const PRETTIER_FILES = [".prettierrc", ".prettierrc.json", ".prettierrc.yml", ".prettierrc.yaml", ".prettierrc.js", ".prettierrc.cjs", ".prettierrc.mjs", "prettier.config.js", "prettier.config.mjs", "prettier.config.cjs"];

function scriptLintTools(dir: string, program: (name: string) => string): AnalyzerTool[] {
  const tools: AnalyzerTool[] = [];
  if (hasAny(dir, ["biome.json", "biome.jsonc"]))
    tools.push({
      check: "lint",
      tool: "biome",
      program: program("biome"),
      extensions: SCRIPT_EXTENSIONS,
      acceptsPaths: true,
      argv: (paths) => [program("biome"), "lint", "--reporter=github", ...orProject(paths)],
      parse: (output, base) => parseGithubLines(output.stdout + "\n" + output.stderr, base, "lint", "biome"),
    });
  if (hasAny(dir, ESLINT_FILES))
    tools.push({ check: "lint", tool: "eslint", program: program("eslint"), extensions: SCRIPT_EXTENSIONS, acceptsPaths: true, argv: (paths) => [program("eslint"), "-f", "json", ...orProject(paths)], parse: parseEslint });
  if (existsSync(join(dir, "tsconfig.json")))
    tools.push({ check: "types", tool: "tsc", program: program("tsc"), extensions: SCRIPT_EXTENSIONS, acceptsPaths: false, argv: () => [program("tsc"), "--noEmit", "-p", "tsconfig.json", "--pretty", "false"], parse: parseTsc });
  return tools;
}

function scriptFormatTools(dir: string, program: (name: string) => string): AnalyzerTool[] {
  if (hasAny(dir, PRETTIER_FILES) || readPackage(dir)?.prettier !== undefined)
    return [
      {
        check: "format",
        tool: "prettier",
        program: program("prettier"),
        extensions: PRETTIER_EXTENSIONS,
        acceptsPaths: true,
        argv: (paths) => [program("prettier"), "--list-different", ...orProject(paths)],
        parse: parseFileList("prettier", null),
        stdinArgv: (file) => [program("prettier"), "--stdin-filepath", file],
      },
    ];
  if (!hasAny(dir, ["biome.json", "biome.jsonc"])) return [];
  return [
    {
      check: "format",
      tool: "biome",
      program: program("biome"),
      extensions: SCRIPT_EXTENSIONS,
      acceptsPaths: true,
      argv: (paths) => [program("biome"), "format", "--reporter=github", ...orProject(paths)],
      parse: (output, base) => parseGithubLines(output.stdout + "\n" + output.stderr, base, "format", "biome"),
      stdinArgv: (file) => [program("biome"), "format", "--stdin-file-path=" + file],
    },
  ];
}

function pythonTools(dir: string): AnalyzerTool[] {
  const tools: AnalyzerTool[] = [
    { check: "lint", tool: "ruff", program: "ruff", extensions: PYTHON_EXTENSIONS, acceptsPaths: true, argv: (paths) => ["ruff", "check", "--output-format=json", "--no-cache", ...orProject(paths)], parse: parseRuff },
    {
      check: "format",
      tool: "ruff",
      program: "ruff",
      extensions: PYTHON_EXTENSIONS,
      acceptsPaths: true,
      argv: (paths) => ["ruff", "format", "--check", "--no-cache", ...orProject(paths)],
      parse: parseFileList("ruff", RUFF_UNFORMATTED),
      stdinArgv: (file) => ["ruff", "format", "--no-cache", "--stdin-filename", file, "-"],
    },
  ];
  if (hasAny(dir, ["mypy.ini", ".mypy.ini"]) || hasSection(dir, "pyproject.toml", /\[tool\.mypy\]/) || hasSection(dir, "setup.cfg", /\[mypy\]/))
    tools.push({
      check: "types",
      tool: "mypy",
      program: "mypy",
      extensions: PYTHON_EXTENSIONS,
      acceptsPaths: true,
      argv: (paths) => ["mypy", "--no-error-summary", "--show-column-numbers", "--no-color-output", ...orProject(paths)],
      parse: (output, base) => parseColonLines(output.stdout, base, "types", "mypy"),
    });
  return tools;
}

function goTools(): AnalyzerTool[] {
  return [
    { check: "lint", tool: "go vet", program: "go", extensions: [".go"], acceptsPaths: false, argv: () => ["go", "vet", "./..."], parse: (output, base) => parseColonLines(output.stderr.replace(/^vet: /gm, ""), base, "lint", "go vet") },
    { check: "format", tool: "gofmt", program: "gofmt", extensions: [".go"], acceptsPaths: true, argv: (paths) => ["gofmt", "-l", ...orProject(paths)], parse: parseFileList("gofmt", null), stdinArgv: () => ["gofmt"] },
  ];
}

function rustTools(): AnalyzerTool[] {
  return [
    { check: "lint", tool: "clippy", program: "cargo", extensions: [".rs"], acceptsPaths: false, argv: () => ["cargo", "clippy", "--quiet", "--message-format=short"], parse: (output, base) => parseColonLines(output.stderr, base, "lint", "clippy") },
    { check: "format", tool: "rustfmt", program: "cargo", extensions: [".rs"], acceptsPaths: false, argv: () => ["cargo", "fmt", "--all", "--", "--check", "-l"], parse: parseFileList("rustfmt", null), stdinArgv: () => ["rustfmt", "--emit", "stdout"] },
  ];
}

/**
 * To narzędzia analizy właściwe dla projektu: wybór po plikach konfiguracji i po rozszerzeniach
 * plików objętych analizą. Narzędzie bez programu w `PATH` trafia do wykazu brakujących.
 */
function detectTools(dir: string, env: EnvSource, files: readonly string[]): { tools: AnalyzerTool[]; missing: string[] } {
  const extensions = new Set(files.map((file) => extname(file).toLowerCase()));
  const present = (list: readonly string[]): boolean => list.some((extension) => extensions.has(extension));
  const program = (name: string): string => findProgram(env, name, dir) ?? name;
  const candidates: AnalyzerTool[] = [];
  if (present(SCRIPT_EXTENSIONS) || existsSync(join(dir, "package.json"))) candidates.push(...scriptLintTools(dir, program), ...scriptFormatTools(dir, program));
  if (present(PYTHON_EXTENSIONS)) candidates.push(...pythonTools(dir));
  if (existsSync(join(dir, "go.mod"))) candidates.push(...goTools());
  if (existsSync(join(dir, "Cargo.toml"))) candidates.push(...rustTools());
  const tools: AnalyzerTool[] = [];
  const missing: string[] = [];
  for (const tool of candidates) {
    if (tool.program.includes("/") || findProgram(env, tool.program) !== null) tools.push(tool);
    else missing.push(tool.check + ": brak programu " + tool.program);
  }
  return { tools, missing };
}

export { RUFF_UNFORMATTED, detectTools, parseColonLines, parseTsc, parseGithubLines, parseEslint, parseRuff, parseFileList, localPath };
export type { AnalyzerTool, ProcessText };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
