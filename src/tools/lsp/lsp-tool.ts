// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Lsp. Odpowiada za schemat wejścia, odczyt argumentów, wspólną pulę serwerów,
// bramkę uprawnień na uruchamianie procesów oraz złożenie wyniku: dane, tekst zapasowy i widok.

import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import type { EnvSource } from "../../config/index.ts";
import { panel, viewModel } from "../../view/index.ts";
import { maskResult } from "./guard.ts";
import { OPERATIONS, runOperation } from "./operation.ts";
import type { OperationDeps, OperationResult } from "./operation.ts";
import { Pool } from "./pool.ts";
import { hits, itemsTable, renderItems, resultView } from "./render.ts";
import type { Item } from "./render.ts";
import { LANGUAGE_NAMES, whichIn } from "./servers.ts";
import type { WhichFunction } from "./servers.ts";
import { readLspSettings } from "./settings.ts";
import type { LspSettings } from "./settings.ts";

// --- Wspólne zasoby narzędzi podsystemu ---
/** Opcje budowy narzędzi: pula (testy), wyszukiwanie poleceń i środowisko granic schematu. */
interface LspToolOptions {
  env?: EnvSource;
  pool?: Pool;
  which?: WhichFunction;
}

/** Wskazówki MCP narzędzi tylko do odczytu. */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** Wspólna pula serwerów tworzona przy pierwszym wywołaniu na zegarze kontekstu. */
let sharedPool: Pool | null = null;

/** Zwraca pulę z opcji albo wspólną pulę modułu. */
function poolFor(options: LspToolOptions, context: ToolContext): Pool {
  if (options.pool !== undefined) return options.pool;
  if (sharedPool === null) {
    const env = context.env;
    const base = { clock: context.clock, env, settings: () => readLspSettings(env) };
    sharedPool = new Pool(options.which === undefined ? base : { ...base, which: options.which });
  }
  return sharedPool;
}

/** Zamyka wspólną pulę (na koniec sesji); kolejne wywołanie utworzy nową. */
async function shutdownSharedPool(): Promise<void> {
  const pool = sharedPool;
  sharedPool = null;
  if (pool !== null) await pool.shutdown();
}

/**
 * Buduje zależności operacji: ustawienia ze środowiska, katalog roboczy kontekstu i bramkę
 * uprawnień `exec` pytaną najwyżej raz na wywołanie; tylko `allow` pozwala uruchomić proces.
 */
function buildDeps(tool: string, input: Record<string, unknown>, target: string, context: ToolContext, options: LspToolOptions, settings: LspSettings): OperationDeps {
  const pool = poolFor(options, context);
  const which = options.which ?? whichIn(context.env);
  let decision: Promise<boolean> | null = null;
  const execAllowed = (): Promise<boolean> => {
    decision ??= context.permission({ tool, sideEffects: "exec", input, target }).then((answer) => answer.behavior === "allow");
    return decision;
  };
  return { settings, cwd: context.cwd, env: context.env, pool, which, execAllowed };
}

/** Tekstowy argument: przycięty napis albo pusty, gdy brak. */
function text(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value.trim() : "";
}

// --- Narzędzie Lsp ---
/** Opis narzędzia Lsp dla modelu. */
const LSP_DESCRIPTION = `Performs a language server (LSP) operation on a code file: definition, references, hover, document and workspace symbols, diagnostics.

# Instructions
- operation: definition, references and hover require file, line and column (1-based); document_symbols and diagnostics require file; workspace_symbols requires query (file or root points at the project).
- The server is chosen by file extension among those present on the host: Python (pyright-langserver, pylsp), TypeScript and JavaScript (typescript-language-server), Go (gopls), Rust (rust-analyzer), C and C++ (clangd). Processes are shared and closed after idling.
- Without a language server the result comes from local analysis (field analysis: ast, ctags, regex, index, text): document and workspace symbols, definition by name, references as word occurrences, Python syntax; diagnostics for other languages are unavailable.
- The result lists positions (path, line, column, text) or symbols (name, kind, container); limit caps the number of positions, timeout_s the wait for the server.

Do NOT use it to find a symbol by name across the repository; use SearchCode. Do NOT use it to search text; use SearchContent.

Example: operation "definition", file "/project/src/preview.py", line 61, column 5.`;

/** Buduje definicję narzędzia Lsp; granice schematu pochodzą ze środowiska z opcji. */
function createLspTool(options: LspToolOptions = {}): ToolDefinition {
  const bounds = readLspSettings(options.env ?? {});
  return {
    name: "Lsp",
    title: "Language server (LSP)",
    description: LSP_DESCRIPTION,
    sideEffects: "read",
    annotations: { ...READ_ONLY },
    inputSchema: {
      type: "object",
      properties: {
        operation: { type: "string", enum: [...OPERATIONS], description: "Language server operation. Required." },
        file: { type: "string", description: "Code file (required except for workspace_symbols)." },
        line: { type: "integer", minimum: 1, maximum: bounds.LINE_MAX, description: "Line from 1 (definition, references, hover). Default 1." },
        column: { type: "integer", minimum: 1, maximum: bounds.COLUMN_MAX, description: "Column from 1 (definition, references, hover). Default 1." },
        query: { type: "string", description: "Symbol name fragment (workspace_symbols)." },
        language: { type: "string", enum: [...LANGUAGE_NAMES], description: "Language forced instead of the one detected by extension." },
        root: { type: "string", description: "Project root. Default: nearest directory with a project marker." },
        include_declaration: { type: "boolean", description: "References together with the declaration. Default true." },
        limit: { type: "integer", minimum: 1, maximum: bounds.LIMIT_MAX, description: "At most this many positions. Default " + bounds.DEFAULT_LIMIT + "." },
        timeout_s: { type: "number", minimum: 1, maximum: bounds.TIMEOUT_MAX_S, description: "Seconds to wait for the server. Default " + bounds.DEFAULT_TIMEOUT_S + "." },
      },
      required: ["operation"],
      additionalProperties: false,
    },
    async run(input, context): Promise<ToolResult> {
      const settings = readLspSettings(context.env);
      const operation = text(input, "operation");
      if (!operation) throw new ToolError("invalid_argument", "Field operation is required.");
      const target = text(input, "file") || text(input, "query") || "-";
      const deps = buildDeps("Lsp", input, target, context, options, settings);
      const result = await runOperation(
        {
          name: operation,
          file: text(input, "file"),
          line: typeof input["line"] === "number" ? input["line"] : 1,
          column: typeof input["column"] === "number" ? input["column"] : 1,
          query: text(input, "query"),
          language: text(input, "language"),
          root: text(input, "root"),
          include_declaration: typeof input["include_declaration"] === "boolean" ? input["include_declaration"] : true,
          limit: typeof input["limit"] === "number" ? input["limit"] : settings.DEFAULT_LIMIT,
          timeout_s: typeof input["timeout_s"] === "number" ? input["timeout_s"] : settings.DEFAULT_TIMEOUT_S,
        },
        deps,
      );
      return presentLsp(result, settings);
    },
  };
}

/** Składa wynik Lsp: tekst zapasowy (po maskowaniu), dane z skrótem trafień i widok. */
function presentLsp(result: OperationResult, settings: LspSettings): ToolResult {
  const items = (result.locations ?? result.symbols ?? result.diagnostics ?? []) as unknown as Item[];
  const hover = result.hover === undefined ? undefined : maskResult(result.hover).text;
  let body = result.operation === "hover" ? hover || "No hover information." : maskResult(renderItems(items, result.root)).text || "No results.";
  if (result.warning) body += "\nwarning: " + result.warning;
  const summary = result.operation === "hover" ? "hover (" + result.analysis + ")" : result.operation + ": " + items.length + " results (" + result.analysis + ")";
  const data = { ...result, ...(hover === undefined ? {} : { hover }), hits: hits(items, result.root, settings.PREVIEW_FIRST) };
  const node = result.operation === "hover" ? panel("Hover", hover || "No hover information.") : items.length > 0 ? itemsTable(items, result.root) : null;
  return { view: viewModel(resultView("Lsp " + result.operation, summary, node, result.warning ?? "")), data, text: body };
}

export { createLspTool, buildDeps, poolFor, shutdownSharedPool, text, READ_ONLY };
export type { LspToolOptions };
