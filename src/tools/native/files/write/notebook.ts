// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/write/notebook (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie odczytu i edycji notebooków Jupyter w formacie
//   nbformat 4. Obsługuje odczyt zarysu i pełnej treści komórek, zmianę źródła, zamianę tekstu
//   w źródłach, wstawianie, usuwanie, przenoszenie, kopiowanie, czyszczenie wyjść, porządkowanie
//   oraz eksport, z kontrolą składni komórek kodu, alarmem rozbieżności wskazań i trybem
//   dwuetapowym dla zmian zbiorczych.
// Zależności: moduł `node:path`, funkcje definicji narzędzia, błędu i typy z sektora rdzenia
//   narzędzi, funkcje bezpieczeństwa i analizy zmian z programu bezpieczeństwa oraz moduły
//   `common`, `notebook-model` i `pycheck` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { basename } from "node:path";
import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { OUTSIDE_ELEMENTS, analyzeImpact, buildAlarm, checkSyntax, openSafety, sha256, splitLines } from "../../safety/index.ts";
import { DRY_RUN, EXPECT_SHA, INTENDED, PLAN_ID, VALIDATE, VERBOSITY, checkFresh, commit, loadFile, okLine, optionalService, outcomeResult, readWriteSettings, requireWrite, stringList, validateMode, contentFor } from "./common.ts";
import type { LoadedFile, ReadLedger, ValidateMode } from "./common.ts";
import { applyOp, danglingNames, describeCell, dumpNotebook, exportNotebook, faultyIds, locateCell, outputSummary, outputText, parseNotebook, sourceText, withoutImages } from "./notebook-model.ts";
import type { Cell, CellOp, Notebook, OpEffect } from "./notebook-model.ts";
import { syntaxRunner } from "./pycheck.ts";

/** Treść planu zmiany notebooka zapisana w sesji. */
interface NotebookPlan {
  path: string;
  ops: CellOp[];
  intended: string[];
  validate: ValidateMode;
  expected: string;
}

/** Wynik przygotowania zmiany notebooka: plik, model, nowa treść, skutki operacji oraz cel ochrony przed zmianą poza zakresem. */
interface Mutation {
  file: LoadedFile;
  notebook: Notebook;
  after: string;
  effects: OpEffect[];
  target: string[];
}

const TOOL = "NotebookEdit";
const SHIFTING: readonly string[] = ["insert", "delete", "move", "copy"];
const ROWS_SHOWN = 8;
const SOURCE_MAX = 2000;
const ETAG_LENGTH = 12;

const FILE_PATH: JsonSchemaProperty = { type: "string", minLength: 1, description: "Ścieżka pliku .ipynb. Domyślnie brak (wymagany poza apply)." };
const CELL_ID: JsonSchemaProperty = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$", description: "Identyfikator komórki (litery, cyfry, _ i -; do 64 znaków). Domyślnie brak." };
const INDEX: JsonSchemaProperty = { type: "integer", minimum: 0, description: "Numer komórki od 0; dla insert pozycja nowej komórki. Domyślnie brak." };
const NEW_INDEX: JsonSchemaProperty = { type: "integer", minimum: 0, description: "Docelowa pozycja komórki dla move i copy. Domyślnie brak (copy wstawia po oryginale)." };
const CELL_TYPE: JsonSchemaProperty = { type: "string", enum: ["code", "markdown", "raw"], description: "Typ komórki: code, markdown albo raw. Domyślnie code przy insert." };
const SOURCE: JsonSchemaProperty = { type: "string", description: "Nowa treść komórki; w zamianie z find tekst zastępczy. Domyślnie brak." };
const FIND: JsonSchemaProperty = { type: "string", minLength: 1, description: "Tekst wyszukiwany w komórkach: przy read filtr komórek, przy replace tekst zamieniany w źródłach na source. Domyślnie brak." };
const RESET_OUTPUTS: JsonSchemaProperty = { type: "boolean", description: "Czyści wyjścia i licznik wykonania zmienianej komórki kodu; bez tego pola wyjścia zostają. Domyślnie false." };
const WHOLE_IDENTIFIER: JsonSchemaProperty = { type: "boolean", description: "Zamiana z find obejmuje wyłącznie cały identyfikator. Domyślnie true." };
const INDEX_RANGE: JsonSchemaProperty = { type: "array", items: { type: "integer", minimum: 0 }, minItems: 2, maxItems: 2, description: "Zakres numerów komórek [od, do]. Domyślnie wszystkie komórki." };
const CELL_IDS: JsonSchemaProperty = { type: "array", items: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" }, minItems: 1, maxItems: 500, description: "Identyfikatory komórek. Domyślnie wszystkie komórki." };
const OP_ITEM: Record<string, JsonSchemaProperty> = {
  action: { type: "string", enum: ["replace", "insert", "delete", "move", "copy", "clear_outputs"], description: "Operacja pozycji: replace, insert, delete, move, copy albo clear_outputs. Domyślnie brak (wymagany)." },
  cell_id: CELL_ID,
  index: INDEX,
  new_index: NEW_INDEX,
  cell_type: CELL_TYPE,
  source: SOURCE,
  find: FIND,
  reset_outputs: RESET_OUTPUTS,
  whole_identifier: WHOLE_IDENTIFIER,
};
const CHANGE_COMMON: Record<string, JsonSchemaProperty> = { expect_sha256: EXPECT_SHA, intended: INTENDED, validate: VALIDATE, dry_run: DRY_RUN };

function openNotebook(input: Record<string, unknown>, context: ToolContext, access: "read" | "write"): { file: LoadedFile; notebook: Notebook } {
  const settings = readWriteSettings(context.env);
  if (typeof input["file_path"] !== "string") throw new ToolError("invalid_argument", "Pole file_path jest wymagane.");
  const file = loadFile(context, input["file_path"], settings, access);
  if (!file.exists) throw new ToolError("not_found", "Plik nie istnieje: " + file.path + ".");
  if (!file.path.endsWith(".ipynb")) throw new ToolError("invalid_argument", "Narzędzie obsługuje wyłącznie pliki .ipynb.", "Inne pliki zmieniają Edit i Write.");
  return { file, notebook: parseNotebook(file.path, file.text) };
}

/** Rozbieżność wskazań komórki: alarm z numerem komórki o podanym identyfikatorze, bez zapisu. */
function conflictAlarm(file: LoadedFile, notebook: Notebook, ops: readonly CellOp[], intended: readonly string[]): string | null {
  for (const op of ops) {
    if (op.cell_id === undefined || op.index === undefined || op.action === "insert") continue;
    const { position, conflict } = locateCell(notebook, op);
    const path = "cells[" + String(position) + "]";
    if (conflict === null || intended.includes(path)) continue;
    const target = "komórka cell_id=" + op.cell_id + " ma numer " + String(position) + ", a index=" + String(conflict) + " wskazuje inną komórkę; zmiana obejmie komórkę o podanym cell_id";
    return buildAlarm({ target, groups: [{ file: file.path, items: [{ path, kind: "item", line: 0, endLine: 0, effect: "changed", weight: 0 }] }] });
  }
  return null;
}

function sanitizeCell(source: string): string | null {
  if (source.trimStart().startsWith("%%")) return null;
  return source.split("\n").map((line) => (/^\s*[%!?]|\?\s*$/.test(line) ? line.replace(/\S.*$/, "pass") : line)).join("\n");
}

/** Błędy składni Pythona w komórkach kodu zmienionych albo dodanych przez operację. */
async function cellProblems(context: ToolContext, before: Notebook, after: Notebook): Promise<string[]> {
  const known = new Set(before.data.cells.map((cell) => sourceText(cell)));
  const rows: string[] = [];
  for (const [index, cell] of after.data.cells.entries()) {
    const source = sourceText(cell);
    const code = cell.cell_type === "code" && !known.has(source) ? sanitizeCell(source) : null;
    if (code === null) continue;
    for (const problem of await checkSyntax("cell-" + String(index) + ".py", code, syntaxRunner(context))) rows.push("komórka " + String(index) + " wiersz " + String(problem.line) + ": " + problem.message);
  }
  return rows;
}

/** Cel dla analizy wpływu: przy operacjach bez przesunięć wyłącznie wskazane komórki, przy przesunięciach wszystkie pozycje zmienione numeracją. */
function mutationTarget(file: LoadedFile, after: string, ops: readonly CellOp[], effects: readonly OpEffect[]): string[] {
  if (ops.some((op) => SHIFTING.includes(op.action))) return [OUTSIDE_ELEMENTS, ...analyzeImpact({ path: file.path, before: file.text, after }).touched.map((item) => item.path)];
  const target: string[] = [];
  effects.forEach((effect, order) => {
    const op = ops[order];
    for (const position of effect.positions) {
      const cell = "cells[" + String(position) + "]";
      if (effect.action === "clear_outputs") target.push(cell + ".outputs", cell + ".execution_count");
      else if (effect.action === "normalize" || op?.cell_type !== undefined || op?.reset_outputs === true) target.push(cell);
      else target.push(cell + ".source");
    }
  });
  return target;
}

/**
 * Wykonuje serie operacji na modelu notebooka wczytanym z pliku i składa przygotowaną zmianę.
 *
 * @param file Wczytany plik notebooka.
 * @param ops Lista operacji na komórkach.
 * @returns Przygotowana zmiana notebooka z nową treścią i skutkami operacji.
 * @throws Błąd narzędzia wskazujący numer pozycji, gdy operacja zakończy się niepowodzeniem.
 */
function mutate(file: LoadedFile, ops: readonly CellOp[]): Mutation {
  const notebook = parseNotebook(file.path, file.text);
  const effects = ops.map((op, index) => {
    try {
      return applyOp(notebook, op);
    } catch (failure) {
      if (failure instanceof ToolError && ops.length > 1) throw new ToolError(failure.code, "ops[" + String(index) + "]: " + failure.message, failure.hint);
      throw failure;
    }
  });
  const after = dumpNotebook(notebook);
  return { file, notebook, after, effects, target: mutationTarget(file, after, ops, effects) };
}

function effectRows(effects: readonly OpEffect[]): string[] {
  const rows = effects.flatMap((effect) => effect.cells.map((cell) => "  " + effect.action + " " + cell));
  return rows.length <= ROWS_SHOWN ? rows : [...rows.slice(0, ROWS_SHOWN), "  … i " + String(rows.length - ROWS_SHOWN) + " kolejnych"];
}

function extraRows(mutation: Mutation): string[] {
  const dangling = danglingNames(mutation.notebook, mutation.effects.flatMap((effect) => effect.removedNames));
  const faulty = faultyIds(mutation.notebook).length;
  return [...(dangling.length > 0 ? ["POZOSTAŁE UŻYCIA nazw usuniętych definicji: " + dangling.join("; ")] : []), ...(faulty > 0 ? ["błędne identyfikatory komórek: " + String(faulty) + " (action=normalize)"] : [])];
}

function cellCount(effects: readonly OpEffect[]): number {
  return effects.reduce((sum, effect) => sum + effect.cells.length, 0);
}

async function writeMutation(context: ToolContext, mutation: Mutation, intended: readonly string[], validate: ValidateMode, preview: boolean, summary: string): Promise<ToolResult> {
  const { file } = mutation;
  const result = await commit(context, { summary, edits: [{ path: file.path, content: contentFor(file, mutation.after), target: mutation.target }], before: new Map([[file.path, file.text]]), intended, validate, preview });
  const operation = result.outcome.operation;
  const record = operation?.files[0];
  if (result.outcome.status !== "applied" || operation === null || record === undefined) return outcomeResult(result, file.path);
  const lines = [okLine(record, operation) + " komórek=" + String(cellCount(mutation.effects)), ...extraRows(mutation), ...effectRows(mutation.effects)];
  return { text: lines.join("\n"), data: { status: "applied", operation: operation.id, path: file.path, sha256: record.afterHash, cells: cellCount(mutation.effects) } };
}

/** Wspólny przebieg zmiany notebooka: kontrola świeżości, alarm rozbieżności, kontrola składni komórek, plan albo zapis. */
async function change(input: Record<string, unknown>, context: ToolContext, ops: CellOp[], twoStep: boolean): Promise<ToolResult> {
  const settings = readWriteSettings(context.env);
  const { file, notebook } = openNotebook(input, context, "write");
  checkFresh(context, file, input["expect_sha256"], settings);
  const intended = stringList(input["intended"]) ?? [];
  const alarm = conflictAlarm(file, notebook, ops, intended);
  if (alarm !== null) return { text: alarm, isError: true, data: { status: "blocked" } };
  const mutation = mutate(file, ops);
  if (mutation.after === file.text) return { text: "OK " + file.path + " bez zmian", data: { status: "unchanged" } };
  const validate = validateMode(input, settings);
  const problems = validate === "off" ? [] : await cellProblems(context, notebook, mutation.notebook);
  if (problems.length > 0 && validate === "reject") return { text: "ODRZUCONO przed zapisem: błąd składni Pythona w komórce kodu, plik bez zmian.\n" + problems.map((row) => "  " + row).join("\n"), isError: true, data: { status: "rejected", problems } };
  const summary = ops.map((op) => op.action).join(", ");
  if (!twoStep) {
    if (input["dry_run"] !== true) await requireWrite(context, [file.path], settings);
    const result = await writeMutation(context, mutation, intended, validate, input["dry_run"] === true, summary);
    return problems.length > 0 ? { ...result, text: result.text + "\nUWAGA składnia: " + problems.join("; ") } : result;
  }
  const lines = mutation.effects.reduce((sum, effect) => sum + effect.sourceLines, 0);
  const plan = openSafety(context).plans.create<NotebookPlan>({ tool: TOOL, kind: "notebook", summary, files: [file.path], payload: { path: file.path, ops, intended, validate, expected: sha256(mutation.after) } });
  const head = plan.id + ": komórek " + String(cellCount(mutation.effects)) + (lines > 0 ? ", usuwane wiersze źródła " + String(lines) : "") + "; nic nie zapisano — wykonanie: action=apply plan_id=" + plan.id;
  return { text: [head, ...extraRows(mutation), ...effectRows(mutation.effects)].join("\n"), data: { status: "planned", plan_id: plan.id, cells: cellCount(mutation.effects) } };
}

/**
 * Wykonuje zapisany plan zmiany notebooka: ponownie wylicza zmianę, porównuje ją z podglądem i zapisuje.
 *
 * @param input Wartości wejściowe wywołania narzędzia zawierające identyfikator planu.
 * @param context Kontekst wywołania narzędzia.
 * @returns Obietnica rozwiązywana wynikiem narzędzia opisującym rezultat zapisu.
 * @throws Błąd narzędzia, gdy wynik planu różni się od podglądu.
 */
async function applyPlan(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readWriteSettings(context.env);
  const plan = openSafety(context).plans.redeem<NotebookPlan>(String(input["plan_id"]), TOOL);
  const file = loadFile(context, plan.payload.path, settings);
  const mutation = mutate(file, plan.payload.ops);
  if (sha256(mutation.after) !== plan.payload.expected) throw new ToolError("plan_stale", "Wynik planu " + plan.id + " różni się od podglądu.", "Wykonaj podgląd ponownie.");
  await requireWrite(context, [file.path], settings);
  return writeMutation(context, mutation, plan.payload.intended, plan.payload.validate, false, "wykonanie " + plan.id + ": " + plan.summary);
}

function cellOp(action: CellOp["action"], input: Record<string, unknown>): CellOp {
  const op: CellOp = { action };
  for (const name of ["cell_id", "cell_type", "source", "find"] as const) if (typeof input[name] === "string") op[name] = input[name];
  for (const name of ["index", "new_index"] as const) if (typeof input[name] === "number") op[name] = input[name];
  for (const name of ["reset_outputs", "whole_identifier"] as const) if (typeof input[name] === "boolean") op[name] = input[name];
  return op;
}

function singleCell(input: Record<string, unknown>): boolean {
  return input["cell_id"] !== undefined || input["index"] !== undefined;
}

function replaceOps(input: Record<string, unknown>): { ops: CellOp[]; twoStep: boolean } {
  if (input["find"] === undefined) return { ops: [cellOp("replace", input)], twoStep: false };
  return { ops: [cellOp("substitute", input)], twoStep: !singleCell(input) };
}

/** Operacje usunięcia dla wskazań pojedynczych, listy identyfikatorów i zakresu numerów; kolejność od końca chroni numerację. */
function deleteOps(input: Record<string, unknown>, context: ToolContext): CellOp[] {
  const { notebook } = openNotebook(input, context, "write");
  const positions = new Set<number>();
  if (singleCell(input)) positions.add(locateCell(notebook, cellOp("delete", input)).position);
  for (const id of stringList(input["cell_ids"]) ?? []) positions.add(locateCell(notebook, { cell_id: id }).position);
  const range = input["index_range"] as number[] | undefined;
  if (range !== undefined) for (let index = range[0] ?? 0; index <= Math.min(range[1] ?? -1, notebook.data.cells.length - 1); index += 1) positions.add(index);
  if (positions.size === 0) throw new ToolError("invalid_argument", "Wskaż komórki do usunięcia: cell_id, index, cell_ids albo index_range.");
  return [...positions].sort((a, b) => b - a).map((index) => ({ action: "delete", index }));
}

function batchOps(input: Record<string, unknown>): CellOp[] {
  const items = input["ops"];
  if (!Array.isArray(items) || items.length === 0) throw new ToolError("invalid_argument", "Pole ops musi być niepustą listą operacji.");
  return items.map((item) => {
    const raw = item as Record<string, unknown>;
    const action = raw["action"] === "replace" && raw["find"] !== undefined ? "substitute" : (raw["action"] as CellOp["action"]);
    return cellOp(action, raw);
  });
}

function selectCells(input: Record<string, unknown>, notebook: Notebook): number[] {
  const cells = notebook.data.cells;
  let chosen = cells.map((_cell, index) => index);
  if (singleCell(input)) chosen = [locateCell(notebook, cellOp("replace", input)).position];
  const ids = stringList(input["cell_ids"]);
  if (ids !== undefined) chosen = chosen.filter((index) => ids.includes(String(cells[index]?.id)));
  const range = input["index_range"] as number[] | undefined;
  if (range !== undefined) chosen = chosen.filter((index) => index >= (range[0] ?? 0) && index <= (range[1] ?? 0));
  const find = input["find"];
  if (typeof find !== "string") return chosen;
  const inOutputs = input["scope"] === "outputs";
  return chosen.filter((index) => {
    const cell = cells[index] as Cell;
    return inOutputs ? (cell.outputs ?? []).some((output) => outputText(output).includes(find)) : sourceText(cell).includes(find);
  });
}

function outputRows(cell: Cell, mode: unknown): string[] {
  const outputs = cell.outputs ?? [];
  if (outputs.length === 0 || mode === "none") return [];
  if (mode === "text") return outputs.map((output) => "  out: " + outputText(output).trimEnd());
  if (mode === "full") return ["  out: " + JSON.stringify(outputs.map(withoutImages))];
  return outputs.map((output) => "  out: " + outputSummary(output));
}

function fullRows(cell: Cell, index: number, input: Record<string, unknown>): string[] {
  const limit = typeof input["source_max_chars"] === "number" ? input["source_max_chars"] : SOURCE_MAX;
  const source = sourceText(cell);
  const shown = limit > 0 && source.length > limit ? source.slice(0, limit) + "\n… [+" + String(source.length - limit) + " zn.]" : source;
  const head = describeCell(cell, index).split(" | ")[0] ?? "";
  return [head, shown.trimEnd(), ...outputRows(cell, input["outputs"])].filter((row) => row !== "");
}

/** Odczyt notebooka: zarys wszystkich komórek albo pełne źródło komórek wskazanych; odczyt trafia do rejestru odczytów sesji. */
async function readNotebook(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { file, notebook } = openNotebook(input, context, "read");
  const etag = (file.sha256 ?? "").slice(0, ETAG_LENGTH);
  optionalService<ReadLedger>(context, "reads")?.note(file.path, file.sha256 ?? "");
  if (input["unchanged_since"] === etag) return { text: "bez zmian etag=" + etag, data: { etag, unchanged: true } };
  const chosen = selectCells(input, notebook);
  const cells = notebook.data.cells;
  const selective = singleCell(input) || ["cell_ids", "index_range", "find"].some((name) => input[name] !== undefined);
  const view = input["view"] ?? (selective ? "full" : "outline");
  const data = { etag, nbformat: String(notebook.data.nbformat) + "." + String(notebook.data.nbformat_minor), cells: chosen.map((index) => ({ index, id: cells[index]?.id ?? null, cell_type: cells[index]?.cell_type, source: sourceText(cells[index] as Cell), outputs: cells[index]?.outputs?.length ?? 0 })) };
  if (input["format"] === "json") return { text: JSON.stringify(data), data };
  const head = "komórek " + String(cells.length) + (chosen.length === cells.length ? "" : " pokazano " + String(chosen.length)) + " etag=" + etag;
  const rows = chosen.flatMap((index) => (view === "outline" ? [describeCell(cells[index] as Cell, index)] : fullRows(cells[index] as Cell, index, input)));
  return { text: [head, ...rows].join("\n"), data };
}

/**
 * Eksportuje notebook do skryptu albo dokumentu i zapisuje wynik w katalogu roboczym sesji.
 *
 * @param input Wartości wejściowe wywołania narzędzia zawierające format eksportu.
 * @param context Kontekst wywołania narzędzia.
 * @returns Obietnica rozwiązywana wynikiem narzędzia z treścią eksportu i ścieżką zapisu.
 */
async function exportCells(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { file, notebook } = openNotebook(input, context, "read");
  const format = input["export_format"] === "md" ? "md" : "py";
  const text = exportNotebook(notebook, format);
  const saved = context.session.write("files/export/" + basename(file.path, ".ipynb") + "." + format, text);
  return { text: "OK eksport " + format + " komórek " + String(notebook.data.cells.length) + " wierszy " + String(splitLines(text).length) + ": " + saved + "\n" + text, data: { path: saved, format } };
}

const TARGET_CELL = { cell_id: CELL_ID, index: INDEX };

/** Definicja narzędzia `NotebookEdit` udostępniającego odczyt i edycję notebooków Jupyter w formacie nbformat 4. */
const notebookEdit = defineCommandTool({
  name: TOOL,
  description:
    "Odczytuje i zmienia notebook Jupyter (nbformat 4): komórki, wyjścia, eksport. Komórki nietknięte wracają do pliku znak w znak. Usunięcie komórek, czyszczenie wyjść wszystkich komórek, zamiana w wielu komórkach i lista ops zwracają podgląd z plan_id; wykonanie: action=apply. Błąd składni Pythona w zmienionej komórce odrzuca zmianę.",
  sideEffects: "write",
  annotations: { destructiveHint: true },
  shared: { file_path: FILE_PATH, verbosity: VERBOSITY },
  commands: {
    read: {
      description: "odczyt: zarys komórek albo pełne źródło wskazanych",
      sideEffects: "read",
      properties: {
        ...TARGET_CELL,
        find: FIND,
        index_range: INDEX_RANGE,
        cell_ids: CELL_IDS,
        view: { type: "string", enum: ["full", "outline"], description: "Widok odczytu: full albo outline (zarys). Domyślnie outline; full, gdy wskazano komórki albo find." },
        outputs: { type: "string", enum: ["none", "summary", "text", "full"], description: "Wyjścia w odczycie pełnym: none, summary, text albo full. Domyślnie summary." },
        scope: { type: "string", enum: ["source", "outputs"], description: "Miejsce wyszukiwania find: source albo outputs. Domyślnie source." },
        source_max_chars: { type: "integer", minimum: 0, description: "Najwyższa liczba znaków źródła komórki w odczycie; 0 oznacza brak limitu. Domyślnie 2000." },
        unchanged_since: { type: "string", description: "Etag poprzedniego odczytu; zgodny daje odpowiedź bez treści. Domyślnie brak." },
        format: { type: "string", enum: ["text", "json"], description: "Postać wyniku: text albo json. Domyślnie text." },
      },
      required: ["file_path"],
      run: readNotebook,
    },
    replace: {
      description: "zmiana źródła komórki albo zamiana tekstu find w źródłach",
      properties: { ...TARGET_CELL, cell_type: CELL_TYPE, source: SOURCE, find: FIND, reset_outputs: RESET_OUTPUTS, whole_identifier: WHOLE_IDENTIFIER, ...CHANGE_COMMON },
      required: ["file_path", "source"],
      run: (input, context) => {
        const { ops, twoStep } = replaceOps(input);
        return change(input, context, ops, twoStep);
      },
    },
    insert: {
      description: "nowa komórka po cell_id albo na pozycji index",
      properties: { ...TARGET_CELL, cell_type: CELL_TYPE, source: SOURCE, ...CHANGE_COMMON },
      required: ["file_path"],
      run: (input, context) => change(input, context, [cellOp("insert", input)], false),
    },
    delete: {
      description: "usunięcie komórek, zwraca plan_id",
      properties: { ...TARGET_CELL, cell_ids: CELL_IDS, index_range: INDEX_RANGE, expect_sha256: EXPECT_SHA, intended: INTENDED },
      required: ["file_path"],
      run: (input, context) => change(input, context, deleteOps(input, context), true),
    },
    move: {
      description: "przeniesienie komórki na new_index",
      properties: { ...TARGET_CELL, new_index: NEW_INDEX, ...CHANGE_COMMON },
      required: ["file_path", "new_index"],
      run: (input, context) => change(input, context, [cellOp("move", input)], false),
    },
    copy: {
      description: "kopia komórki po oryginale albo na new_index",
      properties: { ...TARGET_CELL, new_index: NEW_INDEX, ...CHANGE_COMMON },
      required: ["file_path"],
      run: (input, context) => change(input, context, [cellOp("copy", input)], false),
    },
    clear_outputs: {
      description: "czyszczenie wyjść komórki; bez wskazania komórki wszystkich, wtedy zwraca plan_id",
      properties: { ...TARGET_CELL, ...CHANGE_COMMON },
      required: ["file_path"],
      run: (input, context) => change(input, context, [cellOp("clear_outputs", input)], !singleCell(input)),
    },
    normalize: {
      description: "nadanie brakujących identyfikatorów i pól nbformat 4",
      properties: { ...CHANGE_COMMON },
      required: ["file_path"],
      run: (input, context) => change(input, context, [{ action: "normalize" }], false),
    },
    export: {
      description: "eksport do skryptu py albo md w katalogu sesji",
      sideEffects: "read",
      properties: { export_format: { type: "string", enum: ["py", "md"], description: "Format eksportu: py albo md. Domyślnie py." } },
      required: ["file_path"],
      run: exportCells,
    },
    ops: {
      description: "lista operacji w jednym zapisie, zwraca plan_id",
      properties: {
        ops: { type: "array", minItems: 1, maxItems: 200, items: { type: "object", properties: OP_ITEM, required: ["action"], additionalProperties: false }, description: "Operacje wykonywane kolejno w jednym zapisie, gdy action=ops. Domyślnie brak (wymagany)." },
        expect_sha256: EXPECT_SHA,
        intended: INTENDED,
        validate: VALIDATE,
      },
      required: ["file_path", "ops"],
      run: (input, context) => change(input, context, batchOps(input), true),
    },
    apply: {
      description: "wykonanie planu z podglądu",
      properties: { plan_id: PLAN_ID },
      required: ["plan_id"],
      run: applyPlan,
    },
  },
});

export { notebookEdit };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
