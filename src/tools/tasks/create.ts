// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia TaskCreate. Odpowiada za tryb pojedynczy i wsad zadań, pole progress,
// deduplikację, bramkę uprawnień, tekst potwierdzenia `OK <numery>` i widok panelu.

import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, JsonSchemaProperty, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import type { KeyValueEntry } from "../../view/index.ts";
import { idListProperty, integerArgument, makeStore, optionalBoolean, requirePermission, settingsFor, textProperty, warnLines } from "./common.ts";
import { PRIORITIES, STATUSES } from "./graph.ts";
import type { TasksSettings } from "./settings.ts";
import { ASSIGNEE, CREATE_KEYS } from "./validation.ts";
import { confirmationView } from "./view-model.ts";

// --- Schemat wejścia ---
/** Pola wspólne zadania (tryb pojedynczy i element wsadu). */
const SHARED_FIELDS: Record<string, JsonSchemaProperty> = {
  description: textProperty("Task description: scope and completion criterion. Default: none."),
  activeForm: textProperty("Active form of the subject for the progress line (Writing tests). Default: none."),
  priority: { type: "string", enum: PRIORITIES, description: "Priority: low, normal, high or urgent. Default: normal." },
  tags: idListProperty("Task tags (letters, digits, . : / # + @ -). Default: none."),
  [ASSIGNEE]: textProperty("Task assignment: agent number or addressee name; an empty string clears it. Default: none."),
  metadata: { type: "object", description: "Additional data (JSON object); in a change null removes a key. Default: none." },
  done_when: textProperty("Completion criterion shown in the task card. Default: none."),
  due: textProperty("Due date YYYY-MM-DD or YYYY-MM-DDTHH:MM. Default: none."),
  estimate_min: { type: "integer", minimum: 0, description: "Work estimate in minutes. Default: none." },
  parent_id: textProperty("Parent task number (tree view). Default: none."),
};

/** Element wsadu zadań. */
const TASK_ITEM: JsonSchemaProperty = {
  type: "object",
  additionalProperties: false,
  properties: {
    ref: { type: "string" },
    subject: { type: "string" },
    description: { type: "string" },
    activeForm: { type: "string" },
    status: { type: "string", enum: STATUSES },
    priority: { type: "string", enum: PRIORITIES },
    tags: { type: "array", items: { type: "string" } },
    blockedBy: { type: "array", items: { type: "string" } },
    blocks: { type: "array", items: { type: "string" } },
    [ASSIGNEE]: { type: "string" },
    metadata: { type: "object" },
    done_when: { type: "string" },
    due: { type: "string" },
    estimate_min: { type: "integer" },
    parent_id: { type: "string" },
    progress: { type: ["integer", "string"] },
  },
};

/** Schemat wejścia TaskCreate. */
const CREATE_SCHEMA: JsonSchemaObject = {
  type: "object",
  additionalProperties: false,
  properties: {
    subject: textProperty("Task subject in single mode. Default: none (required when tasks is omitted)."),
    description: SHARED_FIELDS["description"]!,
    activeForm: SHARED_FIELDS["activeForm"]!,
    status: { type: "string", enum: STATUSES, description: "Initial task status. Default: pending." },
    priority: SHARED_FIELDS["priority"]!,
    tags: SHARED_FIELDS["tags"]!,
    blockedBy: idListProperty("Numbers of blocking tasks (this task waits for them to close). Default: none."),
    blocks: idListProperty("Numbers of tasks waiting for this task to close. Default: none."),
    [ASSIGNEE]: SHARED_FIELDS[ASSIGNEE]!,
    metadata: SHARED_FIELDS["metadata"]!,
    ref: textProperty("Local task name in a batch (letter, then letters, digits, _ . -). Default: none."),
    tasks: { type: "array", items: TASK_ITEM, description: "Batch of tasks with the same fields as single mode. Default: none." },
    dedupe: { type: "boolean", description: "Returns the existing open task with the same subject instead of a copy. Default: false." },
    done_when: SHARED_FIELDS["done_when"]!,
    due: SHARED_FIELDS["due"]!,
    estimate_min: SHARED_FIELDS["estimate_min"]!,
    parent_id: SHARED_FIELDS["parent_id"]!,
    progress: { type: ["integer", "string"], description: "Task progress in percent (0-100); 100 does not change the status. Default: none." },
  },
};

/** Opis narzędzia TaskCreate dla modelu. */
const CREATE_DESCRIPTION =
  "Creates a task or a batch of tasks on the session list with dependencies, priority, tags and assignment; returns the task number or a list of numbers.\n\n" +
  "# Instructions\n" +
  "- Single task: subject (with optional description). Batch: tasks; blockedBy, blocks and parent_id of an element point to a ref from the batch or the number of an existing task.\n" +
  "- The batch is atomic: an error in one task creates none; a dependency forming a cycle is rejected.\n\n" +
  "Do NOT use it to change an existing task; TaskUpdate does that. Do NOT create tasks for actions done in a single call and do NOT put confidential content in metadata.\n\n" +
  'Example: subject "Add the contract test", priority "high", tags ["tests"].';

// --- Przygotowanie wsadu ---
/** Wsad zadań z wejścia: `tasks` albo jedno zadanie z pól trybu pojedynczego. */
function buildCreateSpecs(arg: Record<string, unknown>, settings: TasksSettings): unknown[] {
  const single: Record<string, unknown> = {};
  for (const key of CREATE_KEYS) if (arg[key] !== undefined && arg[key] !== null) single[key] = arg[key];
  const batch = arg["tasks"];
  if (batch !== undefined && batch !== null) {
    if (Object.keys(single).length > 0) throw new ToolError("invalid_argument", "Field tasks excludes single-task fields (" + Object.keys(single).join(", ") + ").");
    if (!Array.isArray(batch) || batch.length === 0) throw new ToolError("invalid_argument", "Field tasks must be a non-empty list of tasks.");
    if (batch.length > settings.BATCH_MAX) throw new ToolError("invalid_argument", "Field tasks may have at most " + settings.BATCH_MAX + " tasks; " + batch.length + " given.");
    return batch;
  }
  if (!single["subject"]) throw new ToolError("invalid_argument", "Give subject or tasks.", 'Example: subject="Write tests", description="…".');
  return [single];
}

/** Pole progress wsadu jako liczba 0–100 (napis cyfrowy przyjęty, reszta to błąd argumentu). */
function createProgressSpecs(specs: unknown[], settings: TasksSettings): unknown[] {
  return specs.map((spec) => {
    if (typeof spec !== "object" || spec === null || Array.isArray(spec)) return spec;
    const record = spec as Record<string, unknown>;
    if (record["progress"] === undefined || record["progress"] === null) return spec;
    return { ...record, progress: integerArgument(record, "progress", 0, 0, settings.PROGRESS_MAX) };
  });
}

// --- Wykonanie ---
/** Wykonuje TaskCreate: walidacja, uprawnienia, zapis, potwierdzenie i widok. */
async function runCreate(arg: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const settings = settingsFor(ctx);
  const specs = createProgressSpecs(buildCreateSpecs(arg, settings), settings);
  const explicit = optionalBoolean(arg, "dedupe");
  await requirePermission(ctx, "TaskCreate", "write", arg, typeof arg["subject"] === "string" ? arg["subject"] : "batch");
  const store = makeStore(ctx, settings);
  const outcome = await store.create(specs, explicit ?? settings.DEDUPE);
  const ids = [...outcome.created, ...outcome.duplicates.map((d) => d.id)];
  const views = ids.length > 0 ? store.get(ids) : [];
  const names = views.map((v) => ({ id: v.id, subject: v.subject }));
  const data: Record<string, unknown> = { created: outcome.created, rev: outcome.rev };
  if (specs.length === 1 && names.length === 1) data["task"] = names[0];
  else data["tasks"] = names;
  if (Object.keys(outcome.refs).length > 0) data["refs"] = outcome.refs;
  if (outcome.duplicates.length > 0) data["duplicates"] = outcome.duplicates.map((d) => d.id);
  const shown = ids.length <= settings.SHOWN_IDS_MAX ? ids.join(",") : String(ids.length);
  const confirm = "OK " + shown + (outcome.duplicates.length > 0 ? " dup=" + outcome.duplicates.length : "");
  const warnings = warnLines(outcome.warnings, settings);
  const count = outcome.created.length;
  const digest = count ? (count === 1 ? "Created a task" : "Created " + count + " tasks") : "The task already exists";
  const entries: KeyValueEntry[] = names.map((n) => ({ key: n.id, value: n.subject, severity: outcome.created.includes(n.id) ? "success" : "notice" }));
  return { view: confirmationView("TaskCreate", digest, entries, warnings), data, text: [confirm, ...warnings].join("\n") };
}

/** Definicja narzędzia TaskCreate. */
const TASK_CREATE: ToolDefinition = {
  name: "TaskCreate",
  title: "Create task",
  description: CREATE_DESCRIPTION,
  inputSchema: CREATE_SCHEMA,
  sideEffects: "write",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  run: runCreate,
};

export { TASK_CREATE, SHARED_FIELDS, TASK_ITEM, buildCreateSpecs, createProgressSpecs };
