// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/safety/verify.ts
// Responsibility:   moduł sprawdza poprawność składniową treści pliku, uruchamiając kontrolery wbudowane oraz programy zewnętrzne właściwe dla języka, buforuje wynik kontroli w obrębie kontekstu wywołania, wyodrębnia problemy nowe względem stanu sprzed zmiany oraz opisuje problem tekstem dla agenta.
// Dependencies:     moduł korzysta z operacji ścieżki modułu node:path oraz z prymitywów modułów structure, syntax i text.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { basename, extname } from "node:path";
import { JsonSyntaxError, jsonElements } from "./structure.ts";
import { languageOf, maskNonCode, scanRegions } from "./syntax.ts";
import { lineAt, lineStarts } from "./text.ts";

/** Błąd składni albo pozycja diagnostyki z miejscem w pliku. */
interface SyntaxProblem {
  line: number;
  column: number;
  message: string;
  checker: string;
}

/** Wynik uruchomienia programu sprawdzającego: kod zakończenia oraz treść strumieni wyjścia standardowego i błędów. */
interface RunOutcome {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/** Uruchomienie programu zewnętrznego z treścią na wejściu standardowym; podaje je narzędzie wywołujące. */
type CommandRunner = (argv: string[], stdin: string) => Promise<RunOutcome>;

interface SpawnHost {
  spawn(request: { argv: string[]; stdin?: string; timeoutMs?: number }): Promise<RunOutcome>;
}

interface PositionedError {
  message?: string;
  position?: { line?: number; column?: number } | null;
}

const CHECK_TIMEOUT_MS = 20_000;
const PYTHON_CHECK = "import sys\ntry:\n    compile(sys.stdin.read(), '<stdin>', 'exec', 1024)\nexcept SyntaxError as e:\n    print(f'{e.lineno}:{e.offset}: {e.msg}')\n    sys.exit(1)\n";
/** Tryb izolowany bez modułu site: start interpretera o połowę krótszy, a katalog roboczy nie trafia na ścieżkę importu. */
const PYTHON_FLAGS = ["-I", "-S"];
/** Skrypt powłoki trafia do `bash -n` wejściem standardowym: ścieżka `/dev/stdin` nie otwiera się, gdy wejściem procesu jest gniazdo. */
const EXTERNAL: Readonly<Record<string, readonly string[]>> = {
  ".py": ["python3", ...PYTHON_FLAGS, "-c", PYTHON_CHECK],
  ".pyi": ["python3", ...PYTHON_FLAGS, "-c", PYTHON_CHECK],
  ".sh": ["bash", "-n"],
  ".bash": ["bash", "-n"],
  ".go": ["gofmt", "-e"],
  ".rb": ["ruby", "-c"],
  ".php": ["php", "-l"],
};
const LOADERS: Readonly<Record<string, "ts" | "tsx" | "js" | "jsx">> = { ".ts": "ts", ".mts": "ts", ".cts": "ts", ".tsx": "tsx", ".js": "js", ".mjs": "js", ".cjs": "js", ".jsx": "jsx" };
const BALANCED_LANGUAGES: readonly string[] = ["c", "go", "rust", "php", "css", "scss"];
const PAIRS: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

const hostRunners = new WeakMap<SpawnHost, CommandRunner>();
const checkedTexts = new WeakMap<CommandRunner, Map<string, Promise<SyntaxProblem[] | null>>>();

/** Uruchomienie programów sprawdzających przez `context.spawn`; jedno na kontekst wywołania, aby powtórzona kontrola tej samej treści nie startowała programu ponownie. */
function contextRunner(context: SpawnHost): CommandRunner {
  const known = hostRunners.get(context);
  if (known !== undefined) return known;
  const runner: CommandRunner = (argv, stdin) => context.spawn({ argv, stdin, timeoutMs: CHECK_TIMEOUT_MS });
  hostRunners.set(context, runner);
  return runner;
}

const PREFIX_ATTEMPTS_MAX = 300;

/** Przybliża wiersz błędu parsera bez pozycji: pierwszy wiersz po najdłuższym poprawnym początku treści. */
function lineByPrefix(parse: (text: string) => unknown, text: string): number {
  const lines = text.split("\n");
  for (let count = lines.length - 1; count >= Math.max(0, lines.length - PREFIX_ATTEMPTS_MAX); count -= 1) {
    try {
      parse(lines.slice(0, count).join("\n"));
      return count + 1;
    } catch {
      continue;
    }
  }
  return 1;
}

function fromError(failure: unknown, checker: string, parse: (text: string) => unknown, text: string): SyntaxProblem {
  const error = failure as PositionedError;
  const message = String(error.message ?? failure).replace(/^(?:JSON|TOML|YAML) Parse error: /, "");
  const position = error.position;
  if (position !== undefined && position !== null && position.line !== undefined) return { line: position.line, column: position.column ?? 1, message, checker };
  return { line: lineByPrefix(parse, text), column: 1, message, checker };
}

function checkJson(text: string): SyntaxProblem[] {
  try {
    jsonElements(text);
    return [];
  } catch (failure) {
    if (!(failure instanceof JsonSyntaxError)) throw failure;
    const starts = lineStarts(text);
    const line = lineAt(starts, failure.offset);
    return [{ line, column: failure.offset - (starts[line - 1] ?? 0) + 1, message: failure.message, checker: "json" }];
  }
}

function checkJsonLines(text: string): SyntaxProblem[] {
  const problems: SyntaxProblem[] = [];
  text.split("\n").forEach((line, row) => {
    if (line.trim() === "" || problems.length >= 5) return;
    for (const problem of checkJson(line)) problems.push({ ...problem, line: row + 1 });
  });
  return problems;
}

function checkParsed(parse: (text: string) => unknown, text: string, checker: string): SyntaxProblem[] {
  try {
    parse(text);
    return [];
  } catch (failure) {
    return [fromError(failure, checker, parse, text)];
  }
}

function checkYaml(text: string): SyntaxProblem[] {
  const yaml = (Bun as unknown as { YAML?: { parse(text: string): unknown } }).YAML;
  return yaml === undefined ? [] : checkParsed((source) => yaml.parse(source), text, "yaml");
}

function checkScript(text: string, loader: "ts" | "tsx" | "js" | "jsx"): SyntaxProblem[] {
  return checkParsed((source) => new Bun.Transpiler({ loader }).transformSync(source), text, "bun");
}

/** Kontrola poprawności znaczników XML: zamknięcie i zagnieżdżenie. */
function checkXml(text: string): SyntaxProblem[] {
  const starts = lineStarts(text);
  const open: { name: string; offset: number }[] = [];
  const problem = (offset: number, message: string): SyntaxProblem[] => {
    const line = lineAt(starts, offset);
    return [{ line, column: offset - (starts[line - 1] ?? 0) + 1, message, checker: "xml" }];
  };
  const body = text.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>/g, (part) => part.replace(/[^\n]/g, " "));
  for (const match of body.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*?)(\/?)>/g)) {
    if (match[4] === "/") continue;
    if (match[1] === "") {
      open.push({ name: match[2] as string, offset: match.index });
      continue;
    }
    const last = open.pop();
    if (last === undefined || last.name !== match[2]) return problem(match.index, "znacznik zamykający " + String(match[2]) + " bez pary" + (last === undefined ? "" : " (otwarty: " + last.name + ")"));
  }
  const unclosed = open[open.length - 1];
  return unclosed === undefined ? [] : problem(unclosed.offset, "niezamknięty znacznik " + unclosed.name);
}

/** Kontrola zrównoważenia nawiasów w kodzie z pominięciem komentarzy i napisów. */
function checkBalance(path: string, text: string): SyntaxProblem[] {
  const code = maskNonCode(text, scanRegions(text, languageOf(path)));
  const starts = lineStarts(text);
  const stack: { char: string; offset: number }[] = [];
  const problem = (offset: number, message: string): SyntaxProblem[] => {
    const line = lineAt(starts, offset);
    return [{ line, column: offset - (starts[line - 1] ?? 0) + 1, message, checker: "nawiasy" }];
  };
  for (let offset = 0; offset < code.length; offset += 1) {
    const char = code.charAt(offset);
    if ("([{".includes(char)) stack.push({ char, offset });
    const wanted = PAIRS[char];
    if (wanted === undefined) continue;
    const last = stack.pop();
    if (last === undefined || last.char !== wanted) return problem(offset, "nawias " + char + " bez pary");
  }
  const unclosed = stack[stack.length - 1];
  return unclosed === undefined ? [] : problem(unclosed.offset, "niezamknięty nawias " + unclosed.char);
}

function parseToolOutput(output: string, checker: string): SyntaxProblem[] {
  const problems: SyntaxProblem[] = [];
  for (const line of output.split("\n")) {
    const match = /(?:line |linia |:|^)(\d+)(?::(\d+))?:\s*(.+)$/.exec(line.trim());
    if (match !== null && problems.length < 5) problems.push({ line: Number(match[1]), column: Number(match[2] ?? 1), message: (match[3] as string).trim(), checker });
  }
  return problems;
}

/** Wynik kontroli zewnętrznej zapamiętany dla pary uruchomienie i treść: kontrola przed zapisem i po zapisie tej samej treści to jeden proces. */
async function checkExternal(argv: readonly string[], text: string, runner: CommandRunner): Promise<SyntaxProblem[] | null> {
  const cache = checkedTexts.get(runner) ?? new Map<string, Promise<SyntaxProblem[] | null>>();
  checkedTexts.set(runner, cache);
  const key = argv.join("\0") + "\0" + text;
  const pending = cache.get(key) ?? runExternal(argv, text, runner);
  cache.set(key, pending);
  const problems = await pending;
  return problems === null ? null : [...problems];
}

async function runExternal(argv: readonly string[], text: string, runner: CommandRunner): Promise<SyntaxProblem[] | null> {
  const checker = argv[0] as string;
  let outcome: RunOutcome;
  try {
    outcome = await runner([...argv], text);
  } catch {
    return null;
  }
  if (outcome.exitCode === 0) return [];
  if (outcome.exitCode === null || outcome.exitCode === 126 || outcome.exitCode === 127) return null;
  const problems = parseToolOutput(outcome.stderr + "\n" + outcome.stdout, checker);
  return problems.length > 0 ? problems : [{ line: 1, column: 1, message: (outcome.stderr || outcome.stdout).trim().split("\n")[0] ?? "błąd składni", checker }];
}

function checkBuiltin(extension: string, text: string): SyntaxProblem[] | null {
  if (extension === ".json" || extension === ".ipynb") return checkJson(text);
  if (extension === ".jsonl" || extension === ".ndjson") return checkJsonLines(text);
  if (extension === ".toml") return checkParsed((source) => Bun.TOML.parse(source), text, "toml");
  if (extension === ".yaml" || extension === ".yml") return checkYaml(text);
  if (extension === ".xml" || extension === ".svg") return checkXml(text);
  const loader = LOADERS[extension];
  return loader === undefined ? null : checkScript(text, loader);
}

/** Sprawdza składnię treści pliku parserem wbudowanym, programem zewnętrznym albo kontrolą nawiasów; format nieznany nie daje błędów. */
async function checkSyntax(path: string, text: string, runner?: CommandRunner): Promise<SyntaxProblem[]> {
  const extension = extname(basename(path).toLowerCase());
  const builtin = checkBuiltin(extension, text);
  if (builtin !== null) return builtin;
  const external = EXTERNAL[extension];
  if (external !== undefined && runner !== undefined) {
    const problems = await checkExternal(external, text, runner);
    if (problems !== null) return problems;
  }
  return BALANCED_LANGUAGES.includes(languageOf(path)) ? checkBalance(path, text) : [];
}

/** Problemy obecne po zmianie, których nie było przed zmianą (porównanie po treści komunikatu z uwzględnieniem krotności). */
function newProblems(before: readonly SyntaxProblem[], after: readonly SyntaxProblem[]): SyntaxProblem[] {
  const known = new Map<string, number>();
  for (const problem of before) known.set(problem.message, (known.get(problem.message) ?? 0) + 1);
  return after.filter((problem) => {
    const left = known.get(problem.message) ?? 0;
    if (left > 0) known.set(problem.message, left - 1);
    return left === 0;
  });
}

/**
 * Składa jednowierszowy opis błędu składni znalezionego w pliku.
 *
 * @param path Ścieżka sprawdzanego pliku.
 * @param problem Błąd składni z położeniem, komunikatem i nazwą sprawdzającego.
 * @returns Tekst w postaci „ścieżka:wiersz:kolumna komunikat [sprawdzający]”.
 */
function describeProblem(path: string, problem: SyntaxProblem): string {
  return path + ":" + String(problem.line) + ":" + String(problem.column) + " " + problem.message + " [" + problem.checker + "]";
}

export { contextRunner, checkSyntax, newProblems, describeProblem };
export type { SyntaxProblem, CommandRunner, RunOutcome };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
