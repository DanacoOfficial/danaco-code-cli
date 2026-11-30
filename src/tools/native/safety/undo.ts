// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie cofania operacji na plikach.
// Odpowiedzialność: moduł definiuje narzędzie, które cofa operacje zmieniające pliki wykonane w sesji —
// ostatnią, wskazaną identyfikatorem albo wszystkie zmiany pliku od wskazanego momentu — oraz prowadzi
// cofnięcie wieloetapowe jako operację dwukrokową z podglądem i wykonaniem.
// Zależności: moduł korzysta z definicji narzędzia rdzenia oraz z magazynów operacji i planów modułów
// store i plans.

import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../core/index.ts";
import { PlanStore } from "./plans.ts";
import { ChangeStore } from "./store.ts";
import type { FileChange, OperationRecord, UndoPlan, UndoSelector, UndoStep } from "./store.ts";

interface UndoPayload {
  selector: UndoSelector;
  force: boolean;
}

const TOOL = "Undo";
const LIST_LIMIT = 20;
const STEP_LABELS: Readonly<Record<UndoStep["restore"], string>> = { write: "przywrócenie treści", remove: "usunięcie do kosza sesji", revive: "przywrócenie z kosza sesji", none: "bez zmiany" };
const ACTION_LABELS: Readonly<Record<FileChange["action"], string>> = { create: "utworzono", modify: "zmieniono", delete: "usunięto" };

const UNDO_PROPERTIES: Record<string, JsonSchemaProperty> = {
  force: { type: "boolean", description: "Cofa mimo konfliktu z późniejszą zmianą pliku; bieżąca treść trafia do migawki i daje się przywrócić. Domyślnie false." },
  dry_run: { type: "boolean", description: "Zwraca podgląd z identyfikatorem planu bez zmiany plików. Domyślnie false." },
  plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu; wykonuje cofnięcie opisane planem. Domyślnie brak." },
};
const OPERATION_ID: JsonSchemaProperty = { type: "string", pattern: "^op-[0-9]+$", description: "Identyfikator operacji z wykazu (op-N). Domyślnie brak (wymagany)." };
const FILE_PATH: JsonSchemaProperty = { type: "string", minLength: 1, description: "Ścieżka pliku. Domyślnie brak." };

function stamp(at: number): string {
  return new Date(at).toISOString().slice(11, 19);
}

function stateLabel(record: OperationRecord): string {
  if (record.state === "rolled_back") return " [wycofana samoczynnie]";
  const undone = record.files.filter((file) => file.undoneBy !== null);
  if (undone.length === 0) return "";
  const by = [...new Set(undone.map((file) => file.undoneBy))].join(", ");
  return undone.length === record.files.length ? " [cofnięta: " + by + "]" : " [częściowo cofnięta: " + by + "]";
}

function operationLine(record: OperationRecord): string {
  const files = record.files.length === 1 ? (record.files[0]?.path ?? "") : "plików " + String(record.files.length);
  return [record.id, stamp(record.at), record.tool, files].filter((part) => part !== "").join(" ") + stateLabel(record) + (record.summary === "" ? "" : " — " + record.summary);
}

function selectorOf(input: Record<string, unknown>, context: ToolContext): UndoSelector {
  const command = context.call.command;
  if (command === "operation") return { kind: "operation", id: String(input["operation_id"]) };
  if (command !== "file") return { kind: "last" };
  const path = context.guard.check("write", input["file_path"], context.cwd);
  const since = input["since"];
  return typeof since === "string" ? { kind: "file", path, since } : { kind: "file", path };
}

function planLines(plan: UndoPlan): string[] {
  const lines = plan.steps.map((step) => "  " + STEP_LABELS[step.restore] + " " + step.path);
  for (const conflict of plan.conflicts) lines.push("  KONFLIKT " + conflict.path + " — " + conflict.reason);
  return lines;
}

/** Uwaga o plikach operacji wieloplikowych, których cofnięcie zmian jednego pliku nie obejmuje. */
function partialNote(changes: ChangeStore, plan: UndoPlan): string[] {
  const touched = new Set(plan.marks.map((mark) => mark.operation + "\n" + mark.path));
  const notes: string[] = [];
  for (const id of plan.operations) {
    const others = changes.get(id).files.filter((file) => file.undoneBy === null && !touched.has(id + "\n" + file.path));
    if (others.length > 0) notes.push("  uwaga: " + id + " obejmuje także pliki pozostawione bez zmian: " + others.map((file) => file.path).join(", "));
  }
  return notes;
}

function needsPreview(plan: UndoPlan): boolean {
  return plan.steps.length > 1 || plan.steps.some((step) => step.restore === "remove");
}

function preview(context: ToolContext, changes: ChangeStore, plan: UndoPlan, force: boolean, requested: UndoSelector): ToolResult {
  const selector: UndoSelector = requested.kind === "last" ? { kind: "operation", id: plan.operations[0] as string } : requested;
  const saved = new PlanStore(context).create<UndoPayload>({ tool: TOOL, kind: "undo", summary: "cofnięcie " + plan.operations.join(", "), files: plan.steps.map((step) => step.path), payload: { selector, force } });
  const blocked = plan.conflicts.length > 0 && !force;
  const lines = ["PODGLĄD " + saved.id + ": cofnięcie " + plan.operations.join(", ") + ", plików " + String(plan.steps.length), ...planLines(plan), ...partialNote(changes, plan)];
  lines.push(blocked ? "Konflikt wstrzymuje cofnięcie; wykonanie wymaga force=true w podglądzie." : "Wykonanie: Undo z plan_id=" + saved.id + " (plan traci ważność po zmianie plików).");
  return { text: lines.join("\n"), data: { plan: saved.id, operations: plan.operations, steps: plan.steps, conflicts: plan.conflicts } };
}

async function execute(context: ToolContext, changes: ChangeStore, selector: UndoSelector, force: boolean, input: Record<string, unknown>): Promise<ToolResult> {
  const planned = changes.planUndo(selector);
  for (const step of planned.steps) context.guard.check("write", step.path, context.cwd);
  const decision = await context.permission({ tool: TOOL, sideEffects: "write", input, target: planned.steps.map((step) => step.path).join(", ") });
  if (decision.behavior !== "allow") throw new ToolError("permission_denied", "Brak zgody na cofnięcie zmian" + (decision.reason === undefined ? "." : ": " + decision.reason + "."));
  const notes = partialNote(changes, planned);
  const outcome = changes.undo(selector, { force, tool: TOOL });
  const head = (outcome.operation?.id ?? "bez zmian") + ": cofnięto " + outcome.plan.operations.join(", ") + ", plików " + String(outcome.plan.steps.length);
  const lines = [head, ...planLines(outcome.plan).map((line) => line.replace("  KONFLIKT", "  nadpisano późniejszą zmianę:")), ...notes];
  return { text: lines.join("\n"), data: { operation: outcome.operation?.id ?? null, undone: outcome.plan.operations, files: outcome.plan.steps.map((step) => step.path) } };
}

/** Wspólny przebieg poleceń cofających: wykonanie planu, podgląd operacji wieloplikowej albo usuwającej, cofnięcie pojedyncze. */
async function runUndo(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const changes = new ChangeStore(context);
  const planId = input["plan_id"];
  if (typeof planId === "string") {
    const plan = new PlanStore(context).redeem<UndoPayload>(planId, TOOL);
    return execute(context, changes, plan.payload.selector, plan.payload.force, input);
  }
  const force = input["force"] === true;
  const selector = selectorOf(input, context);
  const planned = changes.planUndo(selector);
  for (const step of planned.steps) context.guard.check("write", step.path, context.cwd);
  if (input["dry_run"] === true || needsPreview(planned)) return preview(context, changes, planned, force, selector);
  return execute(context, changes, selector, force, input);
}

async function runList(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const changes = new ChangeStore(context);
  const limit = typeof input["limit"] === "number" ? input["limit"] : LIST_LIMIT;
  const filter = typeof input["file_path"] === "string" ? { path: context.guard.check("read", input["file_path"], context.cwd) } : {};
  const all = changes.list(input["deleted"] === true ? { ...filter, deleted: true } : filter);
  if (all.length === 0) return { text: "Brak operacji w tej sesji.", data: { operations: [] } };
  const lines = all.slice(0, limit).map(operationLine);
  if (all.length > limit) lines.push("… oraz " + String(all.length - limit) + " starszych (parametr limit)");
  return { text: lines.join("\n"), data: { operations: all.slice(0, limit).map((record) => record.id), total: all.length } };
}

async function runShow(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const changes = new ChangeStore(context);
  const record = changes.get(String(input["operation_id"]));
  const lines = [operationLine(record)];
  if (record.reason !== null) lines.push("  przyczyna wycofania: " + record.reason);
  if (record.undoes.length > 0) lines.push("  cofa: " + record.undoes.join(", "));
  for (const file of record.files) lines.push("  " + ACTION_LABELS[file.action] + " " + file.path + " +" + String(file.added) + " −" + String(file.removed) + (file.undoneBy === null ? "" : " [cofnięto: " + file.undoneBy + "]"));
  const diff = changes.diff(record.id).trimEnd();
  return { text: diff === "" ? lines.join("\n") : lines.join("\n") + "\n" + diff, data: { operation: record } };
}

/** Narzędzie `Undo`: cofanie operacji zmieniających pliki zapisanych w dzienniku sesji. */
const undo: ToolDefinition = defineCommandTool({
  name: TOOL,
  description:
    "Cofa operacje zmieniające pliki wykonane w tej sesji: ostatnią, wskazaną identyfikatorem albo wszystkie zmiany pliku od wskazanego momentu; obejmuje operacje wieloplikowe i usunięcia (przywrócenie z kosza sesji). Konflikt z późniejszą zmianą pliku przerywa cofnięcie. Cofnięcie wielu plików albo usuwające plik jest dwukrokowe: podgląd z identyfikatorem planu, potem wykonanie z plan_id. Każde cofnięcie jest operacją dziennika i samo daje się cofnąć.",
  sideEffects: "write",
  annotations: { destructiveHint: true, idempotentHint: false },
  defaultCommand: "last",
  commands: {
    last: { description: "cofa ostatnią operację sesji (operacje cofające są pomijane)", properties: UNDO_PROPERTIES, run: runUndo },
    operation: { description: "cofa operację o podanym identyfikatorze, także operację cofającą (ponowienie)", properties: { ...UNDO_PROPERTIES, operation_id: OPERATION_ID }, required: ["operation_id"], run: runUndo },
    file: {
      description: "cofa wszystkie zmiany jednego pliku od wskazanego momentu",
      properties: { ...UNDO_PROPERTIES, file_path: FILE_PATH, since: { type: "string", minLength: 1, description: "Początek zakresu: identyfikator operacji (op-N) albo czas ISO 8601. Domyślnie początek sesji." } },
      required: ["file_path"],
      run: runUndo,
    },
    list: {
      description: "wykaz operacji od najnowszej",
      sideEffects: "read",
      control: true,
      properties: {
        file_path: FILE_PATH,
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Najwyższa liczba operacji w wykazie. Domyślnie 20." },
        deleted: { type: "boolean", description: "Zawęża wykaz do operacji z usunięciami (zawartość kosza sesji). Domyślnie false." },
      },
      run: runList,
    },
    show: { description: "szczegóły operacji z różnicą treści", sideEffects: "read", control: true, properties: { operation_id: OPERATION_ID }, required: ["operation_id"], run: runShow },
  },
});

export { undo };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
