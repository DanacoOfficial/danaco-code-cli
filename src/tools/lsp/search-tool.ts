// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia SearchCode. Odpowiada za wyszukiwanie definicji symboli po nazwie: najpierw przez
// serwer języka (gdy podano język i serwer jest dostępny), inaczej przez indeks lokalny, z filtrem
// rodzaju, wzorcem plików, limitem i tekstem zapasowym jak w pierwowzorze.

import * as fs from "node:fs";
import * as path from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolDefinition, ToolResult } from "../tool.ts";
import { viewModel } from "../../view/index.ts";
import { checkPath, isProtected, maskResult } from "./guard.ts";
import { runOperation } from "./operation.ts";
import type { OperationDeps } from "./operation.ts";
import { hits, itemsTable, renderItems, resultView } from "./render.ts";
import type { Item } from "./render.ts";
import { LANGUAGE_NAMES, findServer } from "./servers.ts";
import { readLspSettings } from "./settings.ts";
import { ctagsAvailable, normalizeKind } from "./symbols-regex.ts";
import type { CodeSymbol } from "./symbols-regex.ts";
import { search } from "./symbols-index.ts";
import type { LocalContext, MatchMode } from "./symbols-index.ts";
import { buildDeps, READ_ONLY, text } from "./lsp-tool.ts";
import type { LspToolOptions } from "./lsp-tool.ts";

// --- Stałe narzędzia ---
/** Tryby dopasowania nazwy. */
const MATCH_MODES = ["substring", "prefix", "exact", "regex"] as const;

/** Opis narzędzia SearchCode dla modelu. */
const SEARCH_DESCRIPTION = `Finds symbol definitions (classes, functions, methods, constants, types) in the repository by name and returns file, line, kind and container.

# Instructions
- query matches the symbol name: match=substring (default, case-insensitive), prefix, exact or regex; results are ordered from exact matches.
- path points at a directory or file (default: working directory); kind narrows the kind (class, function, method, variable, constant, interface, type, enum, module, struct, field); glob and language narrow the files.
- The index is built locally: ast for Python, ctags (when available) or regular expressions for other languages. With language given and a language server available the query goes to the server first (workspace/symbol); field analysis names the source.
- Directories .git, node_modules, __pycache__, venv and protected paths are skipped.

Do NOT use it to search text in file contents; use SearchContent. Do NOT use it for definition at a usage site or for references; use Lsp.

Example: query "Server", kind "class", path "/project/core".`;

// --- Wyszukiwanie przez serwer ---
/**
 * Zapytanie `workspace/symbol` przez operację Lsp; `null`, gdy serwera brak, brak zgody na
 * uruchomienie, operacja zgłosiła błąd albo nic nie zwróciła.
 */
async function serverSearch(root: string, query: string, language: string, kind: string, limit: number, deps: OperationDeps): Promise<CodeSymbol[] | null> {
  if (!language || findServer(language, deps.settings, deps.which) === null) return null;
  if (!(await deps.execAllowed())) return null;
  let found: CodeSymbol[];
  try {
    const result = await runOperation({ name: "workspace_symbols", query, language, root, limit: deps.settings.LIMIT_MAX }, deps);
    found = result.symbols ?? [];
  } catch (error) {
    if (error instanceof ToolError) return null;
    throw error;
  }
  const wanted = normalizeKind(kind);
  const filtered = found.filter((item) => (!wanted || item.kind === wanted) && !isProtected(item.path, deps.cwd, deps.env));
  return filtered.length > 0 ? filtered.slice(0, limit) : null;
}

// --- Narzędzie SearchCode ---
/** Buduje definicję narzędzia SearchCode; granice schematu pochodzą ze środowiska z opcji. */
function createSearchCodeTool(options: LspToolOptions = {}): ToolDefinition {
  const bounds = readLspSettings(options.env ?? {});
  return {
    name: "SearchCode",
    title: "Symbol search in code",
    description: SEARCH_DESCRIPTION,
    sideEffects: "read",
    annotations: { ...READ_ONLY },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Symbol name or its fragment. Required." },
        path: { type: "string", description: "Directory or file to search. Default: working directory." },
        kind: { type: "string", description: "Symbol kind: class, function, method, variable, constant, interface, type, enum, module, struct, field. Default: all." },
        match: { type: "string", enum: [...MATCH_MODES], description: "Name matching: substring, prefix, exact or regex. Default substring." },
        glob: { type: "string", description: "File pattern, e.g. *.py. Default: all source files." },
        language: { type: "string", description: "Language (python, typescript, javascript, go, rust, c, cpp); with a language server the query goes to it. Default: all." },
        limit: { type: "integer", minimum: 1, maximum: bounds.LIMIT_MAX, description: "At most this many symbols. Default " + bounds.SEARCH_DEFAULT_LIMIT + "." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    async run(input, context): Promise<ToolResult> {
      const settings = readLspSettings(context.env);
      const query = text(input, "query");
      if (!query) throw new ToolError("invalid_argument", "Field query is required.");
      if (query.length > settings.QUERY_MAX_CHARS) throw new ToolError("invalid_argument", "Field query must have between 1 and " + settings.QUERY_MAX_CHARS + " characters; got " + query.length + ".");
      const mode = (text(input, "match") || "substring") as MatchMode;
      const limit = typeof input["limit"] === "number" ? input["limit"] : settings.SEARCH_DEFAULT_LIMIT;
      const kind = text(input, "kind");
      const language = text(input, "language");
      if (language && !LANGUAGE_NAMES.includes(language)) throw new ToolError("invalid_argument", "Unknown language: " + language + ".", "Available: " + LANGUAGE_NAMES.join(", ") + ".");
      const root = checkPath(text(input, "path") || context.cwd, context.cwd, context.env);
      if (!fs.existsSync(root)) throw new ToolError("not_found", "Path does not exist: " + root + ".");
      const base = fs.statSync(root).isDirectory() ? root : path.dirname(root);
      const deps = buildDeps("SearchCode", input, query, context, options, settings);
      let analysis = "index";
      let total = 0;
      let sources: Record<string, number> = {};
      let truncated = false;
      let found = mode === "substring" ? await serverSearch(base, query, language, kind, limit, deps) : null;
      if (found !== null) {
        analysis = "lsp";
        total = found.length;
      } else {
        const local: LocalContext = { settings, cwd: context.cwd, env: context.env, execAllowed: ctagsAvailable(context.env) ? await deps.execAllowed() : false };
        let result;
        try {
          result = search(root, query, local, { kind, mode, glob: text(input, "glob"), language, limit });
        } catch (error) {
          if (error instanceof SyntaxError) throw new ToolError("invalid_argument", "Invalid regular expression: " + error.message + ".");
          throw error;
        }
        found = result.symbols;
        total = result.total;
        sources = result.sources;
        truncated = result.filesCapped;
      }
      const items = found as unknown as Item[];
      let body = maskResult(renderItems(items, base)).text || "No symbols.";
      if (total > found.length) body += "\n…showing " + found.length + " of " + total + "; narrow query, kind or path or raise limit.";
      if (truncated) body += "\nwarning: only " + settings.MAX_FILES + " files were searched.";
      const data = { symbols: found, count: found.length, total, root: base, analysis, sources, hits: hits(items, base, settings.PREVIEW_FIRST) };
      const summary = total + " symbols for „" + query + "” (" + analysis + ")";
      const node = items.length > 0 ? itemsTable(items, base) : null;
      return { view: viewModel(resultView("SearchCode", summary, node, truncated ? "only " + settings.MAX_FILES + " files were searched" : "")), data, text: body };
    },
  };
}

export { createSearchCodeTool, MATCH_MODES };
