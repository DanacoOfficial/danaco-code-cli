// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł operacji narzędzia Lsp. Odpowiada za rozwiązanie pliku, języka i korzenia projektu,
// wykonanie operacji przez serwer języka z puli (z przejściem do analizy lokalnej po awarii)
// oraz analizę lokalną: indeks symboli, wystąpienia słowa i kontrola składni Pythona.

import * as fs from "node:fs";
import * as path from "node:path";
import { ToolError } from "../tool.ts";
import type { EnvSource } from "../../config/index.ts";
import { checkPath, isProtected } from "./guard.ts";
import type { LspClient } from "./client.ts";
import { hoverText, lineOf, normalizeDiagnostics, normalizeLocations, normalizeSymbols, toLspColumn } from "./normalize.ts";
import type { Diagnostic, Location } from "./normalize.ts";
import type { Pool } from "./pool.ts";
import { LspError, uriToPath } from "./protocol.ts";
import type { Message } from "./protocol.ts";
import { LANGUAGES, LANGUAGE_NAMES, SUPPORTED_EXTENSIONS, findServer, isDirectory, languageFor, languageId, projectRoot } from "./servers.ts";
import type { WhichFunction } from "./servers.ts";
import { commandEnvironment } from "./settings.ts";
import type { LspSettings } from "./settings.ts";
import { ctagsAvailable } from "./symbols-regex.ts";
import type { CodeSymbol } from "./symbols-regex.ts";
import { fileSymbols, findUses, readText, search, wordAt } from "./symbols-index.ts";
import type { LocalContext } from "./symbols-index.ts";

// --- Operacje i parametry ---
/** Nazwy operacji narzędzia Lsp. */
const OPERATIONS = ["definition", "references", "hover", "document_symbols", "workspace_symbols", "diagnostics"] as const;

/** Nazwa operacji. */
type OperationName = (typeof OPERATIONS)[number];

/** Parametry jednej operacji po walidacji schematu. */
interface OperationParams {
  name: string;
  file?: string;
  line?: number;
  column?: number;
  query?: string;
  language?: string;
  root?: string;
  include_declaration?: boolean;
  limit?: number;
  timeout_s?: number;
}

/**
 * Zależności operacji: ustawienia, katalog roboczy, środowisko, pula serwerów, wyszukiwanie
 * poleceń i pytanie o zgodę na uruchamianie procesów zewnętrznych.
 */
interface OperationDeps {
  settings: LspSettings;
  cwd: string;
  env: EnvSource;
  pool: Pool;
  which: WhichFunction;
  execAllowed: () => Promise<boolean>;
}

/** Wynik operacji w kształcie danych narzędzia pierwowzoru. */
interface OperationResult {
  operation: string;
  analysis: string;
  server: string;
  language: string;
  file: string;
  root: string;
  locations?: Location[];
  symbols?: CodeSymbol[];
  diagnostics?: Diagnostic[];
  hover?: string;
  count?: number;
  total?: number;
  warning?: string;
  word?: string;
}

/** Skrypt kontroli składni Pythona uruchamiany przez `python3 -I`. */
const PYTHON_SYNTAX_SCRIPT = [
  "import ast, json, sys",
  "source = sys.stdin.read()",
  "try:",
  "    ast.parse(source)",
  "    print(json.dumps({'ok': True}))",
  "except SyntaxError as error:",
  "    print(json.dumps({'ok': False, 'line': error.lineno or 1, 'column': error.offset or 1, 'msg': error.msg}))",
  "except ValueError as error:",
  "    print(json.dumps({'ok': False, 'line': 1, 'column': 1, 'msg': str(error)}))",
].join("\n");

// --- Rozwiązanie pliku, języka i korzenia ---
/** Rozwiązuje plik: ścieżka chroniona → `protected_path`, brak zwykłego pliku → `not_found`. */
function resolveFile(file: string, deps: OperationDeps): string {
  const real = checkPath(file, deps.cwd, deps.env);
  let isFile = false;
  try {
    isFile = fs.statSync(real).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) throw new ToolError("not_found", "File does not exist: " + real + ".");
  return real;
}

/** Rozwiązuje język: podany albo po rozszerzeniu; brak i nieznana nazwa → `invalid_argument`. */
function resolveLanguage(file: string, requested: string): string {
  const language = requested || (file ? languageFor(file) ?? "" : "");
  if (file && !language) throw new ToolError("invalid_argument", "Unsupported file extension: " + (path.extname(file) || "(none)") + ".", "Supported: " + SUPPORTED_EXTENSIONS.join(", ") + ".");
  if (language && !(language in LANGUAGES)) throw new ToolError("invalid_argument", "Unknown language: " + language + ".", "Available: " + LANGUAGE_NAMES.join(", ") + ".");
  return language;
}

/** Rozwiązuje korzeń: podany katalog, korzeń projektu pliku albo katalog roboczy. */
function resolveRoot(root: string, file: string, deps: OperationDeps): string {
  if (root) {
    const real = checkPath(root, deps.cwd, deps.env);
    if (!isDirectory(real)) throw new ToolError("not_found", "Directory does not exist: " + real + ".");
    return real;
  }
  return checkPath(file ? projectRoot(file) : deps.cwd, deps.cwd, deps.env);
}

// --- Wykonanie operacji ---
/** Stan jednej operacji po rozwiązaniu wejścia. */
interface Resolved {
  name: OperationName;
  file: string;
  language: string;
  root: string;
  line: number;
  column: number;
  query: string;
  includeDeclaration: boolean;
  limit: number;
  timeoutS: number;
}

/** Przycina listę do limitu i dokłada `count` oraz `total`. */
function limited<T>(key: string, items: T[], limit: number): Record<string, unknown> {
  return { [key]: items.slice(0, limit), count: Math.min(items.length, limit), total: items.length };
}

/** Czy definicja symbolu pod pozycją leży w pliku chronionym (serwer z `definitionProvider`). */
async function definitionIsProtected(connection: LspClient, params: Message, resolved: Resolved, deps: OperationDeps): Promise<boolean> {
  if (!connection.capabilities["definitionProvider"]) return false;
  const result = await connection.request("textDocument/definition", params, resolved.timeoutS);
  for (const item of Array.isArray(result) ? result : [result]) {
    if (item === null || typeof item !== "object") continue;
    const record = item as Message;
    if (isProtected(uriToPath(String(record["targetUri"] ?? record["uri"] ?? "")), deps.cwd, deps.env)) return true;
  }
  return false;
}

/** Wysyła właściwe żądanie do serwera i normalizuje odpowiedź. */
async function ask(connection: LspClient, resolved: Resolved, deps: OperationDeps, local: LocalContext): Promise<Record<string, unknown>> {
  const timeout = resolved.timeoutS;
  if (resolved.name === "workspace_symbols") {
    const found = normalizeSymbols(await connection.request("workspace/symbol", { query: resolved.query }, timeout), resolved.file, local);
    return limited("symbols", found, resolved.limit);
  }
  const uri = connection.syncDocument(resolved.file, languageId(resolved.file, resolved.language));
  if (resolved.name === "diagnostics") return limited("diagnostics", normalizeDiagnostics(await connection.diagnostics(uri, timeout), resolved.file, local), resolved.limit);
  if (resolved.name === "document_symbols") {
    const found = normalizeSymbols(await connection.request("textDocument/documentSymbol", { textDocument: { uri } }, timeout), resolved.file, local);
    return limited("symbols", found, resolved.limit);
  }
  const params: Message = { textDocument: { uri }, position: { line: Math.max(resolved.line - 1, 0), character: toLspColumn(lineOf(resolved.file, resolved.line, local), resolved.column) } };
  if (resolved.name === "hover") {
    if (await definitionIsProtected(connection, params, resolved, deps)) return { hover: "" };
    return { hover: hoverText(await connection.request("textDocument/hover", params, timeout)) };
  }
  if (resolved.name === "references") {
    params["context"] = { includeDeclaration: resolved.includeDeclaration };
    return limited("locations", normalizeLocations(await connection.request("textDocument/references", params, timeout), local), resolved.limit);
  }
  return limited("locations", normalizeLocations(await connection.request("textDocument/definition", params, timeout), local), resolved.limit);
}

/** Kontrola składni Pythona przez `python3 -I`; brak interpretera → `not_found`. */
function syntaxDiagnostics(text: string, resolved: Resolved, deps: OperationDeps, allowed: boolean): Record<string, unknown> {
  if (resolved.language !== "python") throw new ToolError("not_found", "No language server for " + (resolved.language || "this file") + "; diagnostics unavailable.", "Run the compiler or linter through Bash.");
  const python = Bun.which("python3", { PATH: deps.env["PATH"] ?? "" });
  if (python === null || !allowed) throw new ToolError("not_found", "No Python interpreter available for the syntax check.", "Run python3 -m py_compile through Bash.");
  const done = Bun.spawnSync([python, "-I", "-c", PYTHON_SYNTAX_SCRIPT], { env: commandEnvironment(deps.env), stdin: new TextEncoder().encode(text), stdout: "pipe", stderr: "pipe", timeout: deps.settings.PYTHON_TIMEOUT_S * 1000, killSignal: "SIGKILL" });
  let parsed: Message = {};
  try {
    parsed = JSON.parse(done.stdout.toString("utf-8").trim() || "{}") as Message;
  } catch {
    parsed = {};
  }
  if (parsed["ok"] === true || done.exitedDueToTimeout) return { analysis: "ast", diagnostics: [], count: 0, total: 0 };
  const item: Diagnostic = { line: Number(parsed["line"] ?? 1), column: Number(parsed["column"] ?? 1), severity: "error", message: String(parsed["msg"] ?? "syntax error"), source: "ast", code: "" };
  return { analysis: "ast", diagnostics: [item], count: 1, total: 1 };
}

/** Analiza lokalna bez serwera; zwraca etykietę analizy i ładunek wyniku. */
async function fallback(resolved: Resolved, deps: OperationDeps, local: LocalContext): Promise<[string, Record<string, unknown>]> {
  if (resolved.name === "workspace_symbols") {
    const found = search(resolved.root, resolved.query, local, { language: resolved.language, limit: resolved.limit });
    return ["index", { symbols: found.symbols, count: found.symbols.length, total: found.total }];
  }
  const text = readText(resolved.file, local);
  if (text === null) throw new ToolError("too_large", "File is unreadable or larger than " + deps.settings.MAX_FILE_BYTES + " bytes.");
  if (resolved.name === "document_symbols") {
    const found = fileSymbols(resolved.file, local, text);
    return [found.source, limited("symbols", found.symbols, resolved.limit)];
  }
  if (resolved.name === "diagnostics") {
    const { analysis, ...payload } = syntaxDiagnostics(text, resolved, deps, local.execAllowed);
    return [String(analysis), payload];
  }
  const word = wordAt(text, resolved.line, resolved.column);
  if (!word) throw new ToolError("no_match", "No identifier at line " + resolved.line + ", column " + resolved.column + ".");
  if (resolved.name === "references") {
    const uses = findUses(resolved.root, word, local, { language: resolved.language, limit: resolved.limit });
    return ["text", { locations: uses, count: uses.length, total: uses.length, word }];
  }
  const definitions = search(resolved.root, word, local, { mode: "exact", language: resolved.language, limit: resolved.limit }).symbols;
  if (definitions.length === 0) throw new ToolError("not_found", "Definition of " + word + " not found in local index.", "No language server; use SearchContent or SearchCode.");
  if (resolved.name === "hover") {
    const first = definitions[0]!;
    return ["index", { hover: first.kind + " " + (first.detail || first.name) + " — " + first.path + ":" + first.line, word }];
  }
  const locations: Location[] = definitions.map((item) => ({ path: item.path, line: item.line, column: 1, end_line: item.end_line, end_column: 1, text: lineOf(item.path, item.line, local).trim().slice(0, deps.settings.TEXT_PREVIEW_CHARS) }));
  return ["index", { locations, count: locations.length, total: locations.length, word }];
}

/**
 * Wykonuje operację Lsp: walidacja, rozwiązanie wejścia, próba przez serwer języka (z puli), a po
 * braku serwera, odmowie zgody albo awarii analiza lokalna z ostrzeżeniem w wyniku.
 */
async function runOperation(params: OperationParams, deps: OperationDeps): Promise<OperationResult> {
  if (!(OPERATIONS as readonly string[]).includes(params.name)) throw new ToolError("invalid_argument", "Unknown operation: " + params.name + ".", "Available: " + OPERATIONS.join(", ") + ".");
  const name = params.name as OperationName;
  const file = params.file ? resolveFile(params.file, deps) : "";
  const language = resolveLanguage(file, params.language ?? "");
  const root = resolveRoot(params.root ?? "", file, deps);
  if (name !== "workspace_symbols" && !file) throw new ToolError("invalid_argument", "Operation " + name + " requires field file.");
  if (name === "workspace_symbols" && !params.query) throw new ToolError("invalid_argument", "Operation workspace_symbols requires field query.");
  const resolved: Resolved = {
    name, file, language, root,
    line: params.line ?? 1,
    column: params.column ?? 1,
    query: params.query ?? "",
    includeDeclaration: params.include_declaration ?? true,
    limit: params.limit ?? deps.settings.DEFAULT_LIMIT,
    timeoutS: params.timeout_s ?? deps.settings.DEFAULT_TIMEOUT_S,
  };
  let warning = "";
  let analysis = "";
  let server = "";
  let payload: Record<string, unknown> | null = null;
  const hasServer = language !== "" && findServer(language, deps.settings, deps.which) !== null;
  let execAllowed: boolean | null = null;
  const gate = async (): Promise<boolean> => {
    if (execAllowed === null) execAllowed = await deps.execAllowed();
    return execAllowed;
  };
  const local: LocalContext = { settings: deps.settings, cwd: deps.cwd, env: deps.env, execAllowed: false };
  if (hasServer) {
    if (!(await gate())) warning = "Language server start not permitted by policy; local analysis used.";
    else {
      try {
        const connection = await deps.pool.acquire(language, root);
        payload = await ask(connection, resolved, deps, local);
        analysis = "lsp";
        server = connection.name;
      } catch (error) {
        if (!(error instanceof LspError)) throw error;
        if (error.code === "invalid_argument") throw new ToolError("invalid_argument", error.message);
        warning = "Language server unavailable (" + error.message + "); local analysis used.";
      }
    }
  }
  if (payload === null) {
    const needsExec = ctagsAvailable(deps.env) || (name === "diagnostics" && language === "python");
    local.execAllowed = needsExec ? await gate() : false;
    [analysis, payload] = await fallback(resolved, deps, local);
  }
  const result: OperationResult = { operation: name, analysis, server: analysis === "lsp" ? server : "", language, file, root, ...payload };
  if (warning) result.warning = warning;
  return result;
}

export { OPERATIONS, runOperation };
export type { OperationName, OperationParams, OperationDeps, OperationResult };
