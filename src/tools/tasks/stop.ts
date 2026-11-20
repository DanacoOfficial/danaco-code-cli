// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzie TaskStop: zatrzymuje jedno albo wiele zadań, ustawiając status cancelled z opcjonalnym
// powodem w historii; domyka parytet rodziny Task* z referencją, w której TaskStop ma aliasy
// KillShell i KillBash (aliasy nie są tu rejestrowane).

import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import type { KeyValueEntry } from "../../view/index.ts";
import { idListProperty, makeStore, requirePermission, settingsFor, taskIds, textArgument, textProperty, warnLines } from "./common.ts";
import { confirmationView } from "./view-model.ts";

/** Schemat wejścia TaskStop: numer zadania, dodatkowe numery i powód. */
const STOP_SCHEMA: JsonSchemaObject = {
  type: "object",
  additionalProperties: false,
  properties: {
    taskId: textProperty("Number of the task to stop (up to 9 digits). Default: none (required)."),
    ids: idListProperty("Additional task numbers stopped the same way. Default: none."),
    reason: textProperty("Short reason recorded in the task history. Default: none."),
  },
  required: ["taskId"],
};

/** Opis narzędzia TaskStop dla modelu. */
const STOP_DESCRIPTION =
  "Stops one or many tasks by setting their status to cancelled and detaching them from open dependencies; returns a confirmation.\n\n" +
  "# Instructions\n" +
  "- ids stops further tasks the same way; reason is kept in the task history.\n" +
  "- Use it to abandon work that is no longer needed; TaskUpdate changes other fields.\n\n" +
  'Example: taskId "3", reason "superseded by task 7".';

/** Wykonuje TaskStop: identyfikatory, uprawnienia, zmiana statusu i potwierdzenie. */
async function runStop(arg: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const settings = settingsFor(ctx);
  const ids = taskIds(arg, settings);
  const reason = textArgument(arg, "reason");
  await requirePermission(ctx, "TaskStop", "write", arg, ids.join(","));
  const store = makeStore(ctx, settings);
  const changes: Record<string, unknown> = { status: "cancelled" };
  if (reason.length > 0) changes["comment"] = reason;
  const outcome = await store.update(ids, changes, null);
  const control = warnLines(outcome.warnings, settings);
  if (outcome.unblocked.length > 0 && settings.AUTO_UNBLOCK) control.unshift("unblocked: " + outcome.unblocked.join(","));
  const entries: KeyValueEntry[] = outcome.updated.map((item) => ({ key: item.id, value: item.subject + " · cancelled", severity: "notice" }));
  const digest = ids.length > 1 ? "Stopped " + ids.length + " tasks" : "Stopped task " + ids[0];
  const confirm = "OK " + (ids.length > 1 ? String(ids.length) + " stopped" : ids[0] + " stopped");
  const data: Record<string, unknown> = { success: true, taskId: ids[0], stopped: outcome.updated.map((item) => item.id), unblocked: outcome.unblocked };
  return { view: confirmationView("TaskStop", digest, entries, control), data, text: [confirm, ...control].join("\n") };
}

/** Definicja narzędzia TaskStop. */
const TASK_STOP: ToolDefinition = {
  name: "TaskStop",
  title: "Stop task",
  description: STOP_DESCRIPTION,
  inputSchema: STOP_SCHEMA,
  sideEffects: "write",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  run: runStop,
};

export { TASK_STOP, runStop };
