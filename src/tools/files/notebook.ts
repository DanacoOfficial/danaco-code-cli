// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia NotebookEdit. Odpowiada za odczyt i eksport notatnika Jupyter, operacje na
// komórkach (pojedyncze i wsadowe `ops`) z kontrolą świeżości, nadawaniem id, metadanymi Danaco,
// kontrolą składni Pythona, podglądem dry_run, kopią oraz definicję narzędzia.

import { cards, keyValue } from "../../view/index.ts";
import type { Card, ViewNode } from "../../view/index.ts";
import type { ToolDefinition, ToolResult } from "../tool.ts";
import { ToolError } from "../tool.ts";
import { argumentError, booleanArgument, buildResult, choiceArgument, integerArgument, optionalInteger, prepare } from "./common.ts";
import type { FilesRun, ResultLink } from "./common.ts";
import { checkPath } from "./guard.ts";
import { CELL_ID, CELL_TYPES, NotebookError, applySpecs, assignCellIds, cellHeader, dumpNotebook, exportNotebook, faultyIdPositions, parseNotebook, renderCell, sourceText } from "./notebook-model.ts";
import type { Notebook, Spec } from "./notebook-model.ts";
import { sha256Hex } from "./paging.ts";
import { runProgram } from "./programs.ts";
import { prop } from "./read.ts";
import { resultLimit } from "./settings.ts";
import { checkResultSize, readFile } from "./write-doc.ts";
import { DANACO_META } from "./marking.ts";
import { backupPathFor, backupRequested, checkFresh, commitWrite, emitChange, register, requireWritePermission, resolveTarget, withPathLock } from "./write-io.ts";
import { hexArgument, rawString } from "./write.ts";

// --- Argumenty ---
/** Akcje narzędzia NotebookEdit. */
const NOTEBOOK_ACTIONS = ["read", "replace", "insert", "delete", "move", "clear_outputs", "normalize", "export", "copy", "ops"];
/** Akcje dopuszczone w liście operacji `ops`. */
const BATCH_ACTIONS = ["replace", "insert", "delete", "move", "clear_outputs", "copy"];
/** Tryby pokazywania wyjść komórek. */
const OUTPUT_MODES = ["none", "summary", "text", "full"];
/** Pola pojedynczej operacji na komórce. */
const NOTEBOOK_FIELDS = ["action", "cell_id", "index", "new_index", "cell_type", "source"];

/** Sprawdza specyfikację operacji; `label` poprzedza komunikaty błędów elementów `ops`. */
function validateSpec(spec: Record<string, unknown>, label = ""): Spec {
  try {
    const clean: Spec = { action: String(spec["action"]) };
    if (spec["cell_id"] !== undefined && spec["cell_id"] !== null) {
      if (typeof spec["cell_id"] !== "string" || !CELL_ID.test(spec["cell_id"])) throw argumentError("field cell_id must be a cell identifier.");
      clean.cell_id = spec["cell_id"];
    }
    for (const name of ["index", "new_index"] as const) if (spec[name] !== undefined && spec[name] !== null) clean[name] = integerArgument(spec, name, 0, 0, 1e7);
    if (spec["cell_type"] !== undefined && spec["cell_type"] !== null) clean.cell_type = choiceArgument(spec, "cell_type", CELL_TYPES, "code");
    if (spec["source"] !== undefined && spec["source"] !== null) clean.source = rawString(spec, "source")!;
    return clean;
  } catch (failure) {
    if (failure instanceof ToolError && failure.code === "invalid_argument") throw argumentError(label + failure.message);
    throw failure;
  }
}

/** Operacje do wykonania: jedna z pól wejścia albo lista `ops`. */
function notebookSpecs(run: FilesRun, arg: Record<string, unknown>, action: string): Spec[] {
  if (action === "ops") {
    const items = arg["ops"];
    if (!Array.isArray(items) || items.length < 1 || items.length > run.settings.EDIT_MAX_EDITS) throw argumentError("field ops must be a list of 1 to " + run.settings.EDIT_MAX_EDITS + " operations.");
    return items.map((item, number) => {
      if (typeof item !== "object" || item === null || Array.isArray(item) || Object.keys(item).some((key) => !NOTEBOOK_FIELDS.includes(key)) || !BATCH_ACTIONS.includes(String((item as Record<string, unknown>)["action"])))
        throw argumentError("element ops[" + (number + 1) + "] must be an object with the fields " + NOTEBOOK_FIELDS.join(", ") + " and action from: " + BATCH_ACTIONS.join(", ") + ".");
      return validateSpec(item as Record<string, unknown>, "ops[" + (number + 1) + "]: ");
    });
  }
  const single: Record<string, unknown> = { action };
  for (const name of NOTEBOOK_FIELDS) if (name !== "action") single[name] = arg[name];
  return [validateSpec(single)];
}

// --- Odczyt ---
/** Komórki wybrane przez `index_range`, `cell_ids` i `find`. */
function selectCells(notebook: Notebook, arg: Record<string, unknown>): number[] {
  let chosen = notebook.cells.map((_, index) => index);
  const range = arg["index_range"];
  if (range !== undefined && range !== null) {
    if (!Array.isArray(range) || range.length !== 2 || !range.every((v) => Number.isInteger(v)) || (range[0] as number) < 0 || (range[1] as number) < (range[0] as number)) throw argumentError("field index_range must be a pair of integers [from, to] with from <= to.");
    chosen = chosen.filter((i) => i >= (range[0] as number) && i <= (range[1] as number));
  }
  const ids = arg["cell_ids"];
  if (ids !== undefined && ids !== null) {
    if (!Array.isArray(ids) || !ids.every((i) => typeof i === "string")) throw argumentError("field cell_ids must be a list of strings.");
    chosen = chosen.filter((i) => ids.includes(notebook.cells[i]!["id"] as string));
  }
  const needle = rawString(arg, "find");
  if (needle !== undefined && needle !== "") chosen = chosen.filter((i) => sourceText(notebook.cells[i]!).includes(needle));
  return chosen;
}

/** Odczyt notatnika: wiersze komórek, dane i widok kart. */
function notebookRead(run: FilesRun, notebook: Notebook, arg: Record<string, unknown>, path: string): ToolResult {
  const view = choiceArgument(arg, "view", ["full", "outline"], "full");
  const outputsChosen = choiceArgument(arg, "outputs", OUTPUT_MODES, "");
  const outputs = outputsChosen !== "" ? outputsChosen : OUTPUT_MODES.includes(run.settings.NOTEBOOK_OUTPUTS) ? run.settings.NOTEBOOK_OUTPUTS : "summary";
  const limit = optionalInteger(arg, "source_max_chars", 0, 1e7) ?? run.settings.NOTEBOOK_SOURCE_MAX_CHARS;
  const chosen = selectCells(notebook, arg);
  const rows = chosen.flatMap((position) => renderCell(position, notebook.cells[position]!, view, outputs, limit));
  const text = rows.length > 0 ? rows.join("\n") : "0";
  const data: Record<string, unknown> = { count: notebook.cells.length, shown: chosen.length, items: chosen.map((i) => ({ index: i, cell_type: notebook.cells[i]!["cell_type"], id: notebook.cells[i]!["id"] ?? "", source: sourceText(notebook.cells[i]!) })) };
  const control: string[] = [];
  const links: ResultLink[] = [];
  if (text.length > resultLimit(run.settings)) links.push({ path, description: "notebook" });
  const missing = faultyIdPositions(notebook.cells, notebook.nbformat_minor).length;
  if (missing > 0) {
    data["ids_missing"] = missing;
    control.push("warn: cells without a valid id: " + missing + "; a write or normalize assigns ids");
  }
  const items: Card[] = chosen.map((i) => ({ title: cellHeader(i, notebook.cells[i]!), body: sourceText(notebook.cells[i]!) }));
  const node: ViewNode = cards(items);
  node.title = path;
  return buildResult(run, { text, control, data, view: node, links, unchangedSince: arg["unchanged_since"] });
}

/** Ostrzeżenia składni Pythona zmienionych komórek code (magic `%` i `!` jako `pass`). */
function syntaxWarnings(run: FilesRun, notebook: Notebook, positions: number[]): string[] {
  const language = ((notebook.metadata["language_info"] as Record<string, unknown> | undefined)?.["name"] ?? (notebook.metadata["kernelspec"] as Record<string, unknown> | undefined)?.["language"]) as string | undefined;
  if (language !== undefined && language !== "python") return [];
  const problems: string[] = [];
  for (const position of positions) {
    const cell = notebook.cells[position];
    if (cell === undefined || cell["cell_type"] !== "code") continue;
    const lines = sourceText(cell).split("\n").map((line) => (/^\s*[%!]/.test(line) ? "pass" : line));
    const script = "import ast, sys\ntry:\n    ast.parse(sys.stdin.read())\nexcept SyntaxError as e:\n    print(f'{e.lineno}:{e.msg}')\n";
    const done = runProgram(run.env, "python3", ["-I", "-c", script], run.settings.PROGRAM_TIMEOUT_S, Buffer.from(lines.join("\n"), "utf-8"));
    const out = Buffer.from(done.stdout).toString("utf-8").trim();
    if (done.code === 0 && out !== "") {
      const [line, ...rest] = out.split(":");
      problems.push("cell " + position + ": line " + line + ": " + rest.join(":"));
    }
  }
  return problems.length > 0 ? ["warn: " + problems.slice(0, 3).join("; ").slice(0, run.settings.HINT_MAX - 10)] : [];
}

/** Obsługa narzędzia NotebookEdit. */
async function runNotebookEdit(input: Record<string, unknown>, ctx: Parameters<ToolDefinition["run"]>[1]): Promise<ToolResult> {
  const run = prepare(ctx);
  const filePath = rawString(input, "file_path", true, true)!;
  const action = choiceArgument(input, "action", NOTEBOOK_ACTIONS, "");
  if (action === "") throw argumentError("field action is required.");
  const expectSha = hexArgument(input, "expect_sha256");
  const dryRun = booleanArgument(input, "dry_run", false);
  const exportFormat = choiceArgument(input, "export_format", ["py", "md"], "py");
  const reading = action === "read" || action === "export";
  const specs = reading ? [] : action === "normalize" ? [{ action: "normalize" } as Spec] : notebookSpecs(run, input, action);
  const path = reading ? checkPath(filePath, run.settings, run.cwd, run.env) : resolveTarget(run, filePath);
  return withPathLock(path, async () => {
    const loaded = readFile(path, run.settings.MAX_BYTES);
    if (loaded === undefined) throw new ToolError("not_found", "notebook does not exist.");
    const [raw, existingStat] = loaded;
    let notebook: Notebook;
    let style;
    let assigned = 0;
    let changed: number[] = [];
    try {
      [notebook, style] = parseNotebook(raw);
      if (reading) {
        register(run, path, raw, existingStat);
        if (action === "export") {
          const text = exportNotebook(notebook, exportFormat);
          return buildResult(run, { text, data: { count: notebook.cells.length, format: exportFormat }, view: { kind: "markdown", title: path, props: { text } }, unchangedSince: input["unchanged_since"] });
        }
        return notebookRead(run, notebook, input, path);
      }
      checkFresh(run, path, raw, expectSha);
      assigned = assignCellIds(notebook);
      changed = applySpecs(notebook, specs);
    } catch (failure) {
      if (failure instanceof NotebookError) throw new ToolError("invalid_argument", failure.message);
      throw failure;
    }
    notebook.metadata["danaco"] = { ...DANACO_META };
    const newRaw = dumpNotebook(notebook, style);
    checkResultSize(run, newRaw.length);
    let warnings = assigned > 0 ? ["warn: assigned cell ids: " + assigned + (dryRun ? " (preview, no write)" : "")] : [];
    const syntaxCheck = input["syntax_check"] === undefined || input["syntax_check"] === null ? run.settings.NOTEBOOK_SYNTAX_CHECK : booleanArgument(input, "syntax_check", false);
    if (syntaxCheck) warnings = [...warnings, ...syntaxWarnings(run, notebook, changed)];
    if (!dryRun) {
      await requireWritePermission(run, "NotebookEdit", input, path);
      warnings = [...warnings, ...commitWrite(run, { path, raw, existing: existingStat }, newRaw, backupRequested(run, input))];
    }
    const sha = sha256Hex(newRaw);
    emitChange(run, "NotebookEdit", path, Buffer.from(raw).toString("utf-8"), Buffer.from(newRaw).toString("utf-8"), dryRun);
    const data: Record<string, unknown> = { sha256: sha, bytes: newRaw.length, count: notebook.cells.length, changed_cells: [...new Set(changed)].sort((a, b) => a - b), dry_run: dryRun, path };
    if (assigned > 0) data["ids_assigned"] = assigned;
    const text = (dryRun ? "DRY" : "OK") + " " + (action === "ops" ? specs.length + "ops" : action) + " " + sha.slice(0, 8);
    const links: ResultLink[] = [{ path, description: dryRun ? "preview (dry_run)" : "saved: " + notebook.cells.length + " cells" }];
    if (!dryRun && backupRequested(run, input)) {
      const backup = backupPathFor(run, path, raw);
      if (backup !== "") links.push({ path: backup, description: "copy" });
    }
    const view = keyValue([{ key: "result", value: text }, { key: "cells", value: String(notebook.cells.length) }, { key: "changed", value: String(data["changed_cells"]) }]);
    view.title = path;
    return buildResult(run, { text, control: warnings, data, view, links });
  });
}

// --- Definicja narzędzia ---
/** Element listy `ops`. */
const OPERATION_ITEM = { type: "object" as const, additionalProperties: false, required: ["action"], properties: { action: { type: "string" as const, enum: BATCH_ACTIONS }, cell_id: { type: "string" as const }, index: { type: "integer" as const }, new_index: { type: "integer" as const }, cell_type: { type: "string" as const, enum: CELL_TYPES }, source: { type: "string" as const } } };

/** Narzędzie NotebookEdit: odczyt i zmiana notatnika Jupyter. */
const NOTEBOOK_EDIT: ToolDefinition = {
  name: "NotebookEdit",
  title: "Jupyter notebook",
  description: "Reads and changes a Jupyter notebook (nbformat 4): cells, outputs, export; atomic write.\n\n# Instructions\n- A cell is selected by cell_id or index (numbered from 0); insert adds after the cell cell_id or at position index.\n- action=read returns sources and an output summary (an image as a size marker); action=ops runs a list of operations in one write.\n- A change requires a read of the .ipynb file in the session (action=read) before the change or a matching expect_sha256.\n- Cells without a valid or with a duplicated id (nbformat_minor from 5) get new ids at write and at normalize.\n\nDo NOT use it to run cells or for files other than .ipynb; Bash, Read, Write and Edit do that. Do NOT change a notebook in a protected path.\n\nExample: file_path \"/path/analysis.ipynb\", action \"replace\", index 2, source \"print(1)\".",
  inputSchema: {
    type: "object",
    properties: {
      file_path: prop("string", "Path of the .ipynb file", "none (required)"),
      action: prop("string", "Operation: read, replace, insert, delete, move, copy, clear_outputs, normalize, export or ops", "none (required)", { enum: NOTEBOOK_ACTIONS }),
      cell_id: prop("string", "Cell identifier (letters, digits, _ and -; up to 64 characters)", "none"),
      index: prop("integer", "Cell number from 0; for insert the position of the new cell", "none", { minimum: 0 }),
      new_index: prop("integer", "Target cell position for move and copy", "none (copy inserts after the original)", { minimum: 0 }),
      cell_type: prop("string", "Cell type: code, markdown or raw", "code at insert", { enum: CELL_TYPES }),
      source: prop("string", "New cell content", "none"),
      view: prop("string", "Read view: full or outline", "full", { enum: ["full", "outline"] }),
      index_range: prop("array", "Cell number range [from, to] in a read", "all cells", { items: { type: "integer", minimum: 0 } }),
      cell_ids: prop("array", "Cell identifiers to read", "all cells", { items: { type: "string" } }),
      outputs: prop("string", "Outputs in a read: none, summary, text or full", "summary", { enum: OUTPUT_MODES }),
      find: prop("string", "Text searched in cell sources during a read; returns only cells containing the text", "none"),
      source_max_chars: prop("integer", "Maximum characters of a cell source in a read; 0 means no limit", "2000", { minimum: 0 }),
      ops: prop("array", "Operations run in one write when action=ops", "none", { items: OPERATION_ITEM }),
      expect_sha256: prop("string", "Expected file sha256 (8–64 hexadecimal characters); a mismatch refuses the change", "none"),
      export_format: prop("string", "Export format: py or md", "py", { enum: ["py", "md"] }),
      syntax_check: prop("boolean", "Checks the syntax of changed code cells", "false"),
      dry_run: prop("boolean", "Returns a preview of the change without writing", "false"),
      backup: prop("boolean", "Saves a copy of the file before the change in the backup directory", "false"),
      unchanged_since: prop("string", "Etag of the previous read result; a matching etag returns no content", "none"),
    },
    required: ["file_path", "action"],
    additionalProperties: false,
  },
  sideEffects: "write",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  run: runNotebookEdit,
};

export { NOTEBOOK_ACTIONS, NOTEBOOK_EDIT, runNotebookEdit };
