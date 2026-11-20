// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/write/edit (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie edycji pliku z ochroną przed zmianą poza celem.
//   Obsługuje zamianę fragmentu odporną na różnice białych znaków, zmianę zakresu wierszy,
//   wstawienie przy kotwicy, cel strukturalny oraz tryby podglądu, zapisu transakcyjnego,
//   planu zmiany wielu plików i jego wykonania, a także cofnięcie operacji. Zapis jest
//   wstrzymywany alarmem, gdy zmiana wykracza poza cel, i wycofywany przy nowym błędzie składni.
// Zależności: funkcje definicji narzędzia, błędu i typy z sektora rdzenia narzędzi, funkcje
//   bezpieczeństwa i różnicy z programu bezpieczeństwa oraz moduły `common`, `compute`, `plan`
//   i `steps` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { openSafety, unifiedDiff } from "../../safety/index.ts";
import type { UndoSelector } from "../../safety/index.ts";
import { DIFF, DRY_RUN, EXPECT_SHA, INTENDED, PLAN_ID, VALIDATE, VERBOSITY, changedRange, checkFresh, commit, diffSample, loadFile, okLine, outcomeResult, readWriteSettings, requireWrite, serialized, stringList, validateMode, contentFor } from "./common.ts";
import type { CommitResult, LoadedFile, WriteSettings } from "./common.ts";
import { changedNames, computeChange, leftoverReferences, removedNames, stepNotes } from "./compute.ts";
import type { FileComputation } from "./compute.ts";
import { applyEdit, planEdit } from "./plan.ts";
import { CHANGE_PROPERTIES, parseSpec } from "./steps.ts";
import type { ChangeSpec } from "./steps.ts";

const VERBOSE_DIFF_LINES = 40;

const FILE_PATH: JsonSchemaProperty = { type: "string", minLength: 1, description: "Ścieżka pliku do edycji. Domyślnie brak (wymagany w edit)." };
const EDITS: JsonSchemaProperty = {
  type: "array",
  minItems: 1,
  maxItems: 200,
  items: { type: "object", properties: { ...CHANGE_PROPERTIES, file_path: FILE_PATH }, required: ["new_string"], additionalProperties: false },
  description: "Zmiany wykonywane transakcyjnie (wszystkie albo żadna); wyklucza pola pojedynczej zmiany. W poleceniu plan pozycja może wskazać własny file_path. Domyślnie brak.",
};
const EDIT_PROPERTIES: Record<string, JsonSchemaProperty> = {
  file_path: FILE_PATH,
  ...CHANGE_PROPERTIES,
  edits: EDITS,
  intended: INTENDED,
  validate: VALIDATE,
};

/** Zmiany wywołania: lista `edits` albo pola pojedynczej zmiany. */
function editSpecs(input: Record<string, unknown>, settings: WriteSettings): ChangeSpec[] {
  const items = input["edits"];
  if (!Array.isArray(items)) return [parseSpec(input)];
  if (["old_string", "new_string", "line_range", "insert_after", "insert_before"].some((name) => input[name] !== undefined)) throw new ToolError("invalid_argument", "Lista edits wyklucza pola pojedynczej zmiany.");
  if (items.length > settings.maxEdits) throw new ToolError("invalid_argument", "Lista edits ma " + String(items.length) + " pozycji, limit to " + String(settings.maxEdits) + ".");
  return items.map((item, index) => {
    const raw = item as Record<string, unknown>;
    if (raw["file_path"] !== undefined) throw new ToolError("invalid_argument", "edits[" + String(index) + "]: zmiana wielu plików wymaga dwóch kroków.", "Wywołaj action=plan, a potem action=apply z plan_id.");
    return parseSpec(raw, "edits[" + String(index) + "]: ");
  });
}

/** Utworzenie pliku: dozwolone wyłącznie pustym old_string w pojedynczej zmianie. */
function creation(file: LoadedFile, specs: readonly ChangeSpec[]): FileComputation {
  const spec = specs[0];
  const plain = spec !== undefined && specs.length === 1 && (spec.old_string ?? "") === "" && spec.line_range === undefined && spec.insert_after === undefined && spec.insert_before === undefined && spec.target === undefined;
  if (!plain || spec === undefined) throw new ToolError("not_found", "Plik nie istnieje: " + file.path + ".", "Plik tworzy pusty old_string albo narzędzie Write.");
  const step = { text: spec.new_string, replaced: 1, targets: [], skippedRegions: 0, skippedPartial: 0, rename: null, removed: [], mode: "exact" as const };
  return { file, after: spec.new_string, step, target: null };
}

/**
 * Cofa wskazaną operację zapisu, przywracając poprzednią treść objętych nią plików.
 *
 * @param reference Identyfikator operacji w postaci `op-N` albo wartość `last`.
 * @param context Kontekst wywołania narzędzia dostarczający warstwę bezpieczeństwa i kontrolę zapisu.
 * @param settings Ustawienia narzędzi zapisu.
 * @returns Obietnica rozwiązywana wynikiem narzędzia opisującym rezultat cofnięcia.
 * @throws Błąd argumentu, gdy wskazanie operacji ma niepoprawną postać.
 */
async function undoOperation(reference: string, context: ToolContext, settings: WriteSettings): Promise<ToolResult> {
  if (reference !== "last" && !/^op-\d+$/.test(reference)) throw new ToolError("invalid_argument", "undo przyjmuje identyfikator operacji op-N albo last.", "Pełne cofanie daje narzędzie Undo.");
  const changes = openSafety(context).changes;
  const selector: UndoSelector = reference === "last" ? { kind: "last" } : { kind: "operation", id: reference };
  const plan = changes.planUndo(selector);
  await requireWrite(context, plan.steps.map((step) => step.path), settings);
  const done = changes.undo(selector, { tool: context.call.tool });
  const undone = done.plan.operations.join(", ");
  if (done.operation === null) return { text: "OK bez zmian: stan plików odpowiada stanowi sprzed " + undone };
  return { text: "OK cofnięto " + undone + " plików " + String(done.operation.files.length) + " op=" + done.operation.id, data: { status: "undone", operation: done.operation.id } };
}

/**
 * Składa wiersze różnicy do wyniku zmiany zgodnie z żądanym trybem i poziomem szczegółowości.
 *
 * @param input Wartości wejściowe wywołania narzędzia (tryb różnicy, poziom szczegółowości).
 * @param change Wyliczona zmiana pliku z treścią przed i po.
 * @param settings Ustawienia narzędzi zapisu.
 * @param diffPath Ścieżka pliku z pełną różnicą albo wartość `null`.
 * @returns Wiersze różnicy albo lista pusta, gdy różnica nie jest pokazywana.
 */
function diffRows(input: Record<string, unknown>, change: FileComputation, settings: WriteSettings, diffPath: string | null): string[] {
  if (input["verbosity"] === "quiet" || input["diff"] === "none") return [];
  if (input["diff"] === "unified") return [unifiedDiff(change.file.text, change.after, change.file.path, typeof input["context_lines"] === "number" ? input["context_lines"] : 0).trimEnd()];
  return diffSample(change.file.text, change.after, input["verbosity"] === "verbose" ? VERBOSE_DIFF_LINES : settings.diffLines, diffPath);
}

/** Wynik zapisanej zmiany: wiersz rozstrzygający, próbka różnic, noty dopasowania, pozostawione odwołania i ostrzeżenia. */
async function appliedResult(input: Record<string, unknown>, context: ToolContext, change: FileComputation, result: CommitResult, settings: WriteSettings): Promise<ToolResult> {
  const operation = result.outcome.operation;
  const record = operation?.files[0];
  if (operation === null || record === undefined) return outcomeResult(result, change.file.path);
  const head = okLine(record, operation, changedRange(change.file.text, change.after)) + (change.step.replaced > 1 ? " zamian=" + String(change.step.replaced) : "");
  const leftovers = await leftoverReferences(context, [...changedNames([change.step]), ...removedNames(change.file.path, change.file.text, change.after)], [change.file.path]);
  const lines = [head, ...leftovers, ...diffRows(input, change, settings, operation.diffPath)];
  if (input["verbosity"] !== "quiet") lines.push(...stepNotes(change.step));
  if (result.warnings.length > 0) lines.push("UWAGA składnia: " + result.warnings.join("; "));
  const data = { status: "applied", operation: operation.id, path: record.path, sha256: record.afterHash, added: record.added, removed: record.removed, replaced: change.step.replaced, diffPath: operation.diffPath };
  return { text: lines.join("\n"), data };
}

/**
 * Składa wynik podglądu zmiany bez zapisu pliku wraz z różnicą i notami dopasowania.
 *
 * @param input Wartości wejściowe wywołania narzędzia (tryb różnicy, liczba wierszy kontekstu).
 * @param change Wyliczona zmiana pliku z treścią przed i po.
 * @returns Wynik narzędzia opisujący podgląd zmiany.
 */
function previewResult(input: Record<string, unknown>, change: FileComputation): ToolResult {
  const context = typeof input["context_lines"] === "number" ? input["context_lines"] : 3;
  const body = input["diff"] === "none" ? "" : "\n" + unifiedDiff(change.file.text, change.after, change.file.path, context).trimEnd();
  const notes = stepNotes(change.step);
  return { text: "PODGLĄD " + change.file.path + changedRange(change.file.text, change.after) + " zamian=" + String(change.step.replaced) + " (nic nie zapisano)" + (notes.length > 0 ? "\n" + notes.join("\n") : "") + body, data: { status: "preview", replaced: change.step.replaced } };
}

/** Zmiana jednego pliku: wyliczenie, alarm przed zapisem, zapis z kontrolą i samoczynnym wycofaniem. */
async function runEdit(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readWriteSettings(context.env);
  if (typeof input["undo"] === "string") return undoOperation(input["undo"], context, settings);
  if (typeof input["file_path"] !== "string") throw new ToolError("invalid_argument", "Pole file_path jest wymagane.");
  return serialized(context, [input["file_path"]], () => editFile(input, context, settings));
}

/**
 * Realizuje zmianę jednego pliku: wczytuje plik, wylicza zmianę, wykrywa brak zmian, a następnie
 * zapisuje ją transakcyjnie albo zwraca podgląd, z kontrolą składni i obsługą utworzenia pliku.
 *
 * @param input Wartości wejściowe wywołania narzędzia.
 * @param context Kontekst wywołania narzędzia.
 * @param settings Ustawienia narzędzi zapisu.
 * @returns Obietnica rozwiązywana wynikiem narzędzia opisującym rezultat zmiany.
 */
async function editFile(input: Record<string, unknown>, context: ToolContext, settings: WriteSettings): Promise<ToolResult> {
  const file = loadFile(context, input["file_path"], settings);
  const specs = editSpecs(input, settings);
  checkFresh(context, file, input["expect_sha256"], settings);
  const change = file.exists ? computeChange(file, specs, { allowRemoval: false, massElements: settings.massElements }) : creation(file, specs);
  if (change.step.replaced === 0 || (file.exists && change.after === file.text)) return { text: "OK " + file.path + " bez zmian" + (change.step.replaced === 0 ? ": brak dopasowania (on_missing=skip)" : ""), data: { status: "unchanged" } };
  const preview = input["dry_run"] === true;
  if (!preview) await requireWrite(context, [file.path], settings);
  const result = await commit(context, {
    summary: "zmiana " + String(change.step.replaced) + " fragmentów",
    edits: [{ path: file.path, content: contentFor(file, change.after), target: change.target, ...(specs.some((spec) => spec.target !== undefined) ? { nested: true } : {}) }],
    before: new Map([[file.path, file.exists ? file.text : null]]),
    intended: stringList(input["intended"]),
    validate: validateMode(input, settings),
    preview,
  });
  if (result.outcome.status === "preview") return previewResult(input, change);
  if (result.outcome.status !== "applied") return outcomeResult(result, file.path);
  return appliedResult(input, context, change, result, settings);
}

/** Definicja narzędzia `Edit` udostępniającego edycję plików z ochroną przed zmianą poza celem. */
const edit = defineCommandTool({
  name: "Edit",
  description:
    "Zmienia treść pliku z ochroną przed zmianą poza celem: zamiana fragmentu odporna na różnice wcięć, białych znaków i końców wierszy, zakres wierszy, wstawienie przy kotwicy, cel strukturalny (funkcja, klucz, sekcja, komórka). Zmiana wykraczająca poza cel wstrzymuje zapis alarmem; nowy błąd składni wycofuje zapis. Zmiana wielu plików i zamiana masowa: action=plan, potem action=apply.",
  sideEffects: "write",
  annotations: { destructiveHint: true },
  defaultCommand: "edit",
  shared: { verbosity: VERBOSITY },
  commands: {
    edit: {
      description: "zmiana jednego pliku",
      properties: {
        ...EDIT_PROPERTIES,
        dry_run: DRY_RUN,
        expect_sha256: EXPECT_SHA,
        diff: DIFF,
        context_lines: { type: "integer", minimum: 0, maximum: 50, description: "Liczba wierszy kontekstu różnicy unified, 0–50. Domyślnie 0 (3 przy dry_run=true)." },
        undo: { type: "string", description: "Identyfikator operacji z wyniku (op-N) albo last; przywraca poprzednią treść tak jak narzędzie Undo. Domyślnie brak." },
      },
      run: runEdit,
    },
    plan: {
      description: "podgląd zamiany masowej albo zmiany wielu plików, zwraca plan_id; każdy zmieniany plik wymaga wcześniejszego odczytu albo zgodnej sumy",
      sideEffects: "read",
      properties: {
        ...EDIT_PROPERTIES,
        files: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: 500, description: "Pliki objęte zmianą. Domyślnie brak." },
        glob: { type: "string", minLength: 1, description: "Wzorzec nazw plików objętych zmianą (na przykład src/**/*.ts), względem path. Domyślnie brak." },
        path: { type: "string", minLength: 1, description: "Katalog, względem którego rozwijany jest glob. Domyślnie katalog roboczy." },
        expect_sha256: EXPECT_SHA,
        known: { type: "object", description: "Sumy kontrolne zmienianych plików {ścieżka: początek sha256, 8–64 znaki}; zgodna suma zastępuje odczyt pliku narzędziem Read. Domyślnie brak." },
      },
      run: planEdit,
    },
    apply: {
      description: "wykonanie planu z podglądu jedną transakcją",
      properties: { plan_id: PLAN_ID },
      required: ["plan_id"],
      run: applyEdit,
    },
  },
});

export { edit };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
