// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia TaskUpdate. Odpowiada za zmianę pól, statusu i zależności jednego albo wielu
// zadań, usuwanie, kontrolę rewizji, wiersz unblocked, bramkę uprawnień i panel potwierdzenia.

import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import type { KeyValueEntry } from "../../view/index.ts";
import { idListProperty, integerArgument, makeStore, requirePermission, settingsFor, taskIds, textProperty, warnLines } from "./common.ts";
import { SHARED_FIELDS } from "./create.ts";
import { STATUSES } from "./graph.ts";
import type { UpdateOutcome } from "./store.ts";
import { ASSIGNEE, UPDATE_KEYS } from "./validation.ts";
import { confirmationView } from "./view-model.ts";

// --- Schemat i opis ---
/** Dopisek pola zmiany. */
const UNCHANGED = "Default: unchanged.";

/** Schemat wejścia TaskUpdate. */
const UPDATE_SCHEMA: JsonSchemaObject = {
  type: "object",
  additionalProperties: false,
  properties: {
    taskId: textProperty("Number of the task to change (up to 9 digits). Default: none (required)."),
    ids: idListProperty("Additional numbers of tasks changed the same way. Default: none."),
    status: { type: "string", enum: [...STATUSES, "deleted"], description: "New status; deleted removes the task. " + UNCHANGED },
    subject: textProperty("New subject (single task). " + UNCHANGED),
    description: { ...SHARED_FIELDS["description"]!, description: "New description (single task). " + UNCHANGED },
    activeForm: { ...SHARED_FIELDS["activeForm"]!, description: "New active form of the subject. " + UNCHANGED },
    priority: { ...SHARED_FIELDS["priority"]!, description: "Priority: low, normal, high or urgent. " + UNCHANGED },
    [ASSIGNEE]: { ...SHARED_FIELDS[ASSIGNEE]!, description: "New task assignment; an empty string clears it. " + UNCHANGED },
    metadata: { ...SHARED_FIELDS["metadata"]!, description: "Additional data (JSON object); null removes a key. " + UNCHANGED },
    tags: { ...SHARED_FIELDS["tags"]!, description: "New full list of tags. " + UNCHANGED },
    add_tags: idListProperty("Tags to add. Default: none."),
    remove_tags: idListProperty("Tags to remove. Default: none."),
    addBlockedBy: idListProperty("Numbers of blocking tasks to add. Default: none."),
    removeBlockedBy: idListProperty("Numbers of blocking tasks to remove. Default: none."),
    addBlocks: idListProperty("Numbers of tasks waiting for this task, to add. Default: none."),
    removeBlocks: idListProperty("Numbers of tasks waiting for this task, to remove. Default: none."),
    comment: textProperty("Comment for the task history. Default: none."),
    done_summary: textProperty("Completion summary. Default: none."),
    expect_rev: { type: "integer", minimum: 0, description: "Expected task revision (single task); another revision rejects the change. Default: none." },
    done_when: { ...SHARED_FIELDS["done_when"]!, description: "New completion criterion. " + UNCHANGED },
    due: { ...SHARED_FIELDS["due"]!, description: "Due date YYYY-MM-DD or YYYY-MM-DDTHH:MM. " + UNCHANGED },
    estimate_min: { ...SHARED_FIELDS["estimate_min"]!, description: "Work estimate in minutes, from 0. " + UNCHANGED },
    parent_id: { ...SHARED_FIELDS["parent_id"]!, description: "Parent task number (tree view). " + UNCHANGED },
    progress: { type: ["integer", "string"], description: "New task progress in percent, 0-100; 100 does not change the status and status completed does not change the progress. " + UNCHANGED },
  },
  required: ["taskId"],
};

/** Opis narzędzia TaskUpdate dla modelu. */
const UPDATE_DESCRIPTION =
  "Changes the status, fields and dependencies of one or many tasks or removes a task; returns a confirmation with the changed fields.\n\n" +
  "# Instructions\n" +
  "- ids adds further tasks changed the same way (without subject, description and expect_rev); status=deleted removes the task and detaches it from dependencies.\n" +
  "- Dependencies: addBlockedBy, removeBlockedBy, addBlocks, removeBlocks; a cycle is rejected. Tasks unblocked by the change are returned in the unblocked line.\n" +
  "- done_summary with completed goes to the board and the report.\n\n" +
  "Do NOT use it to create tasks; TaskCreate does that. Do NOT close a task without meeting its criterion and do NOT change tasks of other agents.\n\n" +
  'Example: taskId "3", status "completed", done_summary "Test added".';

// --- Pomocnicze ---
/** Krótki opis wyniku zmiany. */
function updateDigest(outcome: UpdateOutcome, changes: Record<string, unknown>): string {
  if (outcome.deleted.length > 0 && outcome.updated.length === 0) return outcome.deleted.length === 1 ? "Removed a task" : "Removed " + outcome.deleted.length + " tasks";
  const first = outcome.updated[0]!;
  let text: string;
  if (first.statusChange?.to === "completed") text = "Completed" + (changes["done_summary"] ? ": " + changes["done_summary"] : "");
  else if (first.statusChange) text = "Status: " + first.statusChange.from + " → " + first.statusChange.to;
  else if (first.fields.length > 0) text = "Changed: " + first.fields.join(", ");
  else text = "No changes";
  if (outcome.unblocked.length > 0) text += " (unblocked " + outcome.unblocked.length + ")";
  return text;
}

// --- Wykonanie ---
/** Wykonuje TaskUpdate: identyfikatory, zmiany, uprawnienia, zapis, potwierdzenie i widok. */
async function runUpdate(arg: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const settings = settingsFor(ctx);
  const ids = taskIds(arg, settings);
  const changes: Record<string, unknown> = {};
  for (const key of UPDATE_KEYS) if (arg[key] !== undefined && arg[key] !== null) changes[key] = arg[key];
  if (changes["progress"] !== undefined) changes["progress"] = integerArgument(changes, "progress", 0, 0, settings.PROGRESS_MAX);
  const expect = arg["expect_rev"] === undefined || arg["expect_rev"] === null ? null : integerArgument(arg, "expect_rev", 0, 0, settings.REV_MAX);
  await requirePermission(ctx, "TaskUpdate", "write", arg, ids.join(","));
  const store = makeStore(ctx, settings);
  const outcome = await store.update(ids, changes, expect);
  const data: Record<string, unknown> = { success: true, taskId: ids[0], updatedFields: [], updated: outcome.updated, deleted: outcome.deleted, rev: outcome.rev };
  const first = outcome.updated[0];
  if (first) {
    data["updatedFields"] = first.fields;
    if (first.statusChange) data["statusChange"] = first.statusChange;
  }
  const control = warnLines(outcome.warnings, settings);
  if (outcome.unblocked.length > 0 && settings.AUTO_UNBLOCK) {
    data["unblocked"] = outcome.unblocked;
    control.unshift("unblocked: " + outcome.unblocked.join(","));
  }
  const confirm = ids.length > 1 ? "OK " + ids.length : outcome.deleted.length > 0 ? "OK " + ids[0] + " deleted" : "OK " + ids[0] + " r" + first!.rev;
  const entries: KeyValueEntry[] = outcome.updated.map((item) => ({ key: item.id, value: item.subject + " · r" + item.rev + (item.fields.length > 0 ? " · " + item.fields.join(", ") : ""), severity: item.statusChange?.to === "completed" ? "success" : "info" }));
  for (const id of outcome.deleted) entries.push({ key: id, value: "deleted", severity: "notice" });
  return { view: confirmationView("TaskUpdate", updateDigest(outcome, changes), entries, control), data, text: [confirm, ...control].join("\n") };
}

/** Definicja narzędzia TaskUpdate. */
const TASK_UPDATE: ToolDefinition = {
  name: "TaskUpdate",
  title: "Change task",
  description: UPDATE_DESCRIPTION,
  inputSchema: UPDATE_SCHEMA,
  sideEffects: "write",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  run: runUpdate,
};

export { TASK_UPDATE, updateDigest };
