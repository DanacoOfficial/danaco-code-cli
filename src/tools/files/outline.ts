// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zarysu pliku podsystemu files. Odpowiada za zarys (klasy i funkcje Pythona przez
// interpreter `python3`, nagłówki Markdown, klucze JSON, kolumny CSV, Universal Ctags, wzorce),
// wykaz symboli, odczyt ciała symbolu i nazwę funkcji obejmującej wiersz.

import type { EnvSource } from "../../config/index.ts";
import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { runProgram } from "./programs.ts";

// --- Węzły składni Pythona przez interpreter ---
/**
 * Węzeł klasy albo funkcji Pythona: zakres wierszy, głębokość, rodzaj, podpis i nazwa
 * kwalifikowana.
 */
interface PythonNode {
  start: number;
  end: number;
  depth: number;
  kind: string;
  signature: string;
  qualified: string;
}

/** Skrypt Pythona wypisujący węzły AST jako JSON; podpisy funkcji skracane do 80 znaków. */
const PYTHON_NODES_SCRIPT = `
import ast, json, sys
text = sys.stdin.read()
try:
    tree = ast.parse(text)
except SyntaxError as error:
    print(json.dumps({"error": error.msg, "lineno": error.lineno or 0}))
    sys.exit(0)
found = []
def signature(node):
    if isinstance(node, ast.ClassDef):
        bases = ", ".join(ast.unparse(b) for b in node.bases)
        return f"class {node.name}({bases})" if bases else f"class {node.name}"
    prefix = "async def" if isinstance(node, ast.AsyncFunctionDef) else "def"
    arguments = ast.unparse(node.args)
    if len(arguments) > 80:
        arguments = arguments[:77] + "…"
    return f"{prefix} {node.name}({arguments})"
def walk(body, depth, scope):
    for node in body:
        if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            start = min([node.lineno] + [d.lineno for d in node.decorator_list])
            qualified = f"{scope}.{node.name}" if scope else node.name
            found.append({"start": start, "end": node.end_lineno or node.lineno, "depth": depth,
                          "kind": "class" if isinstance(node, ast.ClassDef) else "def", "signature": signature(node), "qualified": qualified})
            walk(node.body, depth + 1, qualified)
walk(tree.body, 0, "")
print(json.dumps({"nodes": found}))
`;

/** Błąd składni Pythona zgłoszony przez interpreter. */
class PythonSyntaxError extends Error {
  readonly lineno: number;
  /** Tworzy błąd z komunikatem i numerem wiersza. */
  constructor(message: string, lineno: number) {
    super(message);
    this.name = "PythonSyntaxError";
    this.lineno = lineno;
  }
}

/** Interpreter jest niedostępny; wywołujący sięga po metodę zapasową. */
class PythonUnavailableError extends Error {
  /** Tworzy błąd ze stałym komunikatem o braku interpretera. */
  constructor() {
    super("python3 unavailable");
    this.name = "PythonUnavailableError";
  }
}

/**
 * Węzły klas i funkcji Pythona z interpretera; `PythonSyntaxError` albo `PythonUnavailableError`.
 */
function pythonNodes(text: string, timeoutS: number, env: EnvSource): PythonNode[] {
  const done = runProgram(env, "python3", ["-I", "-c", PYTHON_NODES_SCRIPT], timeoutS, Buffer.from(text, "utf-8"));
  if (done.code !== 0) throw new PythonUnavailableError();
  const parsed = JSON.parse(Buffer.from(done.stdout).toString("utf-8")) as { error?: string; lineno?: number; nodes?: PythonNode[] };
  if (parsed.error !== undefined) throw new PythonSyntaxError(parsed.error, parsed.lineno ?? 0);
  return parsed.nodes ?? [];
}

// --- Zarysy innych formatów ---
/** Wiersz zarysu: początek, koniec (albo brak), głębokość i etykieta. */
type OutlineRow = [number, number | undefined, number, string];

/** Wzorzec deklaracji dla języków bez parsera. */
const REGEX_OUTLINE = /^\s*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|protected\s+|static\s+|async\s+|abstract\s+|final\s+)*(?:(?:def|class|function|func|fn|fun|interface|struct|enum|trait|impl|module|namespace|type|object|record)\s+[\w$.<>]+|(?:const|let|var)\s+[\w$]+\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>)/;

/** Zarys przez wzorce: deklaracje z głębokością z wcięcia (po 4 spacje, do 6). */
function regexOutline(lines: readonly string[]): OutlineRow[] {
  const result: OutlineRow[] = [];
  lines.forEach((line, index) => {
    if (REGEX_OUTLINE.test(line)) result.push([index + 1, undefined, Math.min(Math.floor((line.length - line.trimStart().length) / 4), 6), line.trim().slice(0, 120)]);
  });
  return result;
}

/** Zarys Markdown: nagłówki poza blokami kodu, głębokość z liczby `#`. */
function markdownOutline(lines: readonly string[]): OutlineRow[] {
  const result: OutlineRow[] = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (line.trimStart().startsWith("```") || line.trimStart().startsWith("~~~")) fenced = !fenced;
    const match = fenced ? null : /^(#{1,6})\s+(.*\S)\s*$/.exec(line);
    if (match !== null) result.push([index + 1, undefined, match[1]!.length - 1, (match[1] + " " + match[2]).slice(0, 120)]);
  });
  return result;
}

/** Krótki opis kształtu wartości JSON: `object(N)`, `list(N)`, nazwa typu albo `null`. */
function shape(value: unknown): string {
  if (Array.isArray(value)) return "list(" + value.length + ")";
  if (typeof value === "object" && value !== null) return "object(" + Object.keys(value).length + ")";
  if (value === null) return "null";
  return typeof value === "number" ? (Number.isInteger(value) ? "int" : "float") : typeof value === "boolean" ? "bool" : "str";
}

/** Zarys JSON: klucze najwyższego poziomu z typem i rozmiarem (numer „wiersza” to kolejność). */
function jsonOutline(text: string): OutlineRow[] {
  const data = JSON.parse(text) as unknown;
  if (typeof data === "object" && data !== null && !Array.isArray(data))
    return Object.entries(data).map(([key, value], index): OutlineRow => [index + 1, undefined, 0, key + ": " + shape(value)]);
  return [[1, undefined, 0, shape(data)]];
}

/** Rozdziela wiersz CSV na pola z obsługą cudzysłowów. */
function splitCsv(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index++;
      } else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      fields.push(current);
      current = "";
    } else current += char;
  }
  fields.push(current);
  return fields;
}

/** Zarys CSV/TSV: kolumny nagłówka i liczba wierszy danych. */
function csvOutline(lines: readonly string[], delimiter: string): OutlineRow[] {
  if (lines.length === 0) return [];
  const header = splitCsv(lines[0]!, delimiter);
  return [[1, undefined, 0, "columns(" + header.length + "): " + header.join(", ").slice(0, 300)], [lines.length, undefined, 0, "data rows: " + Math.max(lines.length - 1, 0)]];
}

/** Znacznik Universal Ctags z wyjścia JSON. */
interface CtagsTag {
  name: string;
  line: number;
  end?: number | undefined;
  kind?: string | undefined;
  scope?: string | undefined;
}

/** Symbole z Universal Ctags; `undefined`, gdy program niedostępny albo zawiódł. */
function ctagsSymbols(path: string, timeoutS: number, env: EnvSource): CtagsTag[] | undefined {
  const done = runProgram(env, "ctags", ["--output-format=json", "--fields=+neKs", "-f", "-", path], timeoutS);
  if (done.code !== 0) return undefined;
  const result: CtagsTag[] = [];
  for (const line of Buffer.from(done.stdout).toString("utf-8").split("\n")) {
    try {
      const tag = JSON.parse(line) as Record<string, unknown>;
      if (tag["_type"] === "tag" && typeof tag["line"] === "number")
        result.push({ name: String(tag["name"] ?? ""), line: tag["line"], end: typeof tag["end"] === "number" ? tag["end"] : undefined, kind: typeof tag["kind"] === "string" ? tag["kind"] : undefined, scope: typeof tag["scope"] === "string" ? tag["scope"] : undefined });
    } catch {
      continue;
    }
  }
  return result;
}

/** Zarys z ctags posortowany po wierszu; głębokość z zasięgu. */
function ctagsOutline(path: string, timeoutS: number, env: EnvSource): OutlineRow[] | undefined {
  const tags = ctagsSymbols(path, timeoutS, env);
  if (tags === undefined) return undefined;
  return [...tags].sort((a, b) => a.line - b.line).map((tag): OutlineRow => {
    const depth = (tag.scope ?? "").split(".").length - 1 + (tag.scope !== undefined && tag.scope !== "" ? 1 : 0);
    return [tag.line, tag.end, Math.min(depth, 6), ((tag.kind ?? "") + " " + tag.name).trim()];
  });
}

/**
 * Zarys według rozszerzenia: `[wiersze, metoda]` (ast, markdown, json, csv, ctags albo patterns).
 */
function outlineFor(path: string, text: string, lines: readonly string[], timeoutS: number, env: EnvSource): [OutlineRow[], string] {
  const suffix = extname(path).toLowerCase();
  if (suffix === ".py" || suffix === ".pyi") {
    try {
      return [pythonNodes(text, timeoutS, env).map((node): OutlineRow => [node.start, node.end, node.depth, node.signature]), "ast"];
    } catch (failure) {
      if (!(failure instanceof PythonSyntaxError) && !(failure instanceof PythonUnavailableError)) throw failure;
    }
  } else if ([".md", ".markdown", ".rst"].includes(suffix)) return [markdownOutline(lines), "markdown"];
  else if (suffix === ".json") {
    try {
      return [jsonOutline(text), "json"];
    } catch {
      return [regexOutline(lines), "patterns"];
    }
  } else if (suffix === ".csv" || suffix === ".tsv") return [csvOutline(lines, suffix === ".tsv" ? "\t" : ","), "csv"];
  const tags = existsSync(path) ? ctagsOutline(path, timeoutS, env) : undefined;
  if (tags !== undefined && tags.length > 0) return [tags, "ctags"];
  return [regexOutline(lines), "patterns"];
}

/** Wiersze zarysu jako tekst: `start-end\t<wcięcie>etykieta` albo `start\t…`. */
function formatOutline(rows: readonly OutlineRow[]): string[] {
  return rows.map(([start, end, depth, label]) => (end !== undefined && end !== start ? start + "-" + end : String(start)) + "\t" + "  ".repeat(depth) + label);
}

/** Wiersze `<wiersz>: <rodzaj> <Klasa.metoda>(<argumenty>)` dla klas i funkcji Pythona. */
function pythonSymbolRows(text: string, timeoutS: number, env: EnvSource): string[] {
  return pythonNodes(text, timeoutS, env).map((node) => {
    const bracket = node.signature.indexOf("(");
    const head = bracket >= 0 ? node.signature.slice(0, bracket) : node.signature;
    const tail = bracket >= 0 ? node.signature.slice(bracket) : "";
    const name = node.qualified.split(".").pop() ?? "";
    return node.start + ": " + head.slice(0, head.length - name.length) + node.qualified + tail;
  });
}

/** Wykaz symboli (`syntax=symbols`): Python daje wiersze symboli, inne pliki dokładnie zarys. */
function symbolsFor(path: string, text: string, lines: readonly string[], timeoutS: number, env: EnvSource): [string[], string] {
  const suffix = extname(path).toLowerCase();
  if (suffix === ".py" || suffix === ".pyi") {
    try {
      return [pythonSymbolRows(text, timeoutS, env), "ast"];
    } catch (failure) {
      if (!(failure instanceof PythonSyntaxError) && !(failure instanceof PythonUnavailableError)) throw failure;
    }
  }
  const [rows, method] = outlineFor(path, text, lines, timeoutS, env);
  return [formatOutline(rows), method];
}

// --- Zakres symbolu i funkcja obejmująca ---
/** Koniec bloku rozpoczętego w wierszu `start` (od 1): nawiasy klamrowe albo wcięcie. */
function blockEnd(lines: readonly string[], start: number): number {
  const first = lines[start - 1] ?? "";
  if (first.includes("{") || (start < lines.length && (lines[start] ?? "").trim().startsWith("{"))) {
    let depth = 0;
    let seen = false;
    for (let number = start; number <= lines.length; number++) {
      for (const char of lines[number - 1]!) {
        if (char === "{") {
          depth++;
          seen = true;
        } else if (char === "}") depth--;
      }
      if (seen && depth <= 0) return number;
    }
    return lines.length;
  }
  const indent = first.length - first.trimStart().length;
  let end = start;
  for (let number = start + 1; number <= lines.length; number++) {
    const line = lines[number - 1]!;
    if (line.trim() !== "" && line.length - line.trimStart().length <= indent) break;
    if (line.trim() !== "") end = number;
  }
  return end;
}

/** Kandydaci symboli: `[start, end, nazwa kwalifikowana]` z AST Pythona albo ctags. */
function symbolCandidates(path: string, text: string, lines: readonly string[], timeoutS: number, env: EnvSource): [number, number, string][] {
  const suffix = extname(path).toLowerCase();
  if (suffix === ".py" || suffix === ".pyi") return pythonNodes(text, timeoutS, env).map((node): [number, number, string] => [node.start, node.end, node.qualified]);
  return (ctagsSymbols(path, timeoutS, env) ?? []).map((tag): [number, number, string] => [tag.line, tag.end ?? blockEnd(lines, tag.line), tag.scope !== undefined && tag.scope !== "" ? tag.scope + "." + tag.name : tag.name]);
}

/** Zakres wierszy symbolu `Klasa.metoda` albo `funkcja`; brak to `Error` z listą bliskich nazw. */
function findSymbol(path: string, text: string, lines: readonly string[], name: string, timeoutS: number, env: EnvSource): [number, number] {
  const candidates = symbolCandidates(path, text, lines, timeoutS, env);
  const exact = candidates.filter((c) => c[2] === name);
  const loose = exact.length > 0 ? exact : candidates.filter((c) => c[2].split(".").pop() === name);
  if (loose.length > 0) return [loose[0]![0], loose[0]![1]];
  const near = [...new Set(candidates.filter((c) => c[2].toLowerCase().includes(name.toLowerCase())).map((c) => c[2]))].sort().slice(0, 8);
  throw new Error("symbol " + name + " does not exist in the file." + (near.length > 0 ? " Similar: " + near.join(", ") + "." : ""));
}

/**
 * Funkcja (ścieżka, wiersz) → nazwa kwalifikowana najgłębszej klasy/funkcji Pythona obejmującej
 * wiersz.
 */
function pythonEnclosing(timeoutS: number, env: EnvSource): (file: string, line: number) => string {
  const cache = new Map<string, [number, number, string][]>();
  return (file, line) => {
    if (!file.endsWith(".py") && !file.endsWith(".pyi")) return "";
    let nodes = cache.get(file);
    if (nodes === undefined) {
      try {
        nodes = pythonNodes(readFileSync(file, "utf-8"), timeoutS, env).map((n): [number, number, string] => [n.start, n.end, n.qualified]);
      } catch {
        nodes = [];
      }
      cache.set(file, nodes);
    }
    let best = "";
    for (const [start, end, qualified] of nodes) if (start <= line && line <= end && qualified.length >= best.length) best = qualified;
    return best;
  };
}

export { PythonSyntaxError, PythonUnavailableError, blockEnd, ctagsSymbols, findSymbol, formatOutline, outlineFor, pythonEnclosing, pythonNodes, symbolsFor };
export type { OutlineRow, PythonNode };
