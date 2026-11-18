// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia TaskGet. Odpowiada za kartę jednego albo wielu zadań z wyborem historii,
// zadaniami blokującymi, ucięciem opisu, etagiem z `unchanged_since` i widokiem kart.

import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { keyValue, viewModel } from "../../view/index.ts";
import { choiceArgument, etag, idListProperty, integerArgument, makeStore, settingsFor, taskIds, textProperty, booleanArgument } from "./common.ts";
import { taskProgress } from "./filters.ts";
import { blocksMap, publicView } from "./graph.ts";
import type { HistoryEntry, TaskMap, TaskView } from "./graph.ts";
import { renderCard } from "./render.ts";
import type { BlockerInfo } from "./render.ts";
import type { TasksSettings } from "./settings.ts";
import { cardsView } from "./view-model.ts";

// --- Schemat i opis ---
/** Schemat wejścia TaskGet. */
const GET_SCHEMA: JsonSchemaObject = {
  type: "object",
  additionalProperties: false,
  properties: {
    taskId: textProperty("Task number (up to 9 digits). Default: none (required)."),
    ids: idListProperty("Additional task numbers in the same call. Default: none."),
    history: { type: "string", enum: ["none", "last", "full"], description: "History range: none, last (last entry) or full. Default: last." },
    since_rev: { type: "integer", minimum: 0, description: "Returns history entries newer than the given task revision; 0 disables the filter. Default: 0." },
    with_blockers: { type: "boolean", description: "Adds the status and subject of blocking tasks. Default: false." },
    description_max_chars: { type: "integer", minimum: 0, description: "Truncates the description to the given number of characters; 0 means no truncation. Default: 0." },
    unchanged_since: textProperty("Etag of a previous result; an equal etag returns only a no-change confirmation. Default: none."),
    format: { type: "string", enum: ["text", "compact", "markdown", "json"], description: "Text form: text, compact, markdown or json. Default: text." },
  },
  required: ["taskId"],
};

/** Opis narzędzia TaskGet dla modelu. */
const GET_DESCRIPTION =
  "Returns a task card: fields, description, blocking tasks and history entries.\n\n" +
  "# Instructions\n" +
  "- ids adds further tasks in the same call; history and since_rev select history entries.\n" +
  "- unchanged_since with the etag of a previous result returns only a no-change confirmation.\n\n" +
  "Do NOT read all tasks one by one; TaskList is for overviews.\n\n" +
  'Example: taskId "3", history "full".';

// --- Pomocnicze ---
/** Wpisy historii wg trybu albo nowsze niż `sinceRev`. */
function historySlice(entries: HistoryEntry[], mode: string, sinceRev: number): HistoryEntry[] {
  if (sinceRev) return entries.filter((e) => e.rev > sinceRev);
  if (mode === "none") return [];
  if (mode === "last") return entries.slice(-1);
  return entries;
}

/**
 * Kształt zadania jak w narzędziu wbudowanym: id, subject, description, status, blocks, blockedBy.
 */
function builtinView(task: TaskView): Record<string, unknown> {
  return { id: task.id, subject: task.subject, description: task["description"] ?? "", status: task.status, blocks: task.blocks, blockedBy: task.blockedBy };
}

/** Zadania blokujące z postępem (tylko gdy poprawny). */
function blockersOf(task: TaskView, tasks: TaskMap): BlockerInfo[] {
  return task.blockedBy
    .filter((b) => b in tasks)
    .map((b) => {
      const blocker = tasks[b]!;
      const percent = taskProgress(blocker);
      const info: BlockerInfo = { id: b, status: blocker.status, subject: blocker.subject };
      if (percent !== null) info.progress = percent;
      return info;
    });
}

// --- Wykonanie ---
/** Wykonuje TaskGet: odczyt kart, historia, blokady, etag i widok kart. */
async function runGet(arg: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const settings: TasksSettings = settingsFor(ctx);
  const ids = taskIds(arg, settings);
  const mode = choiceArgument(arg, "history", ["none", "last", "full"], "last");
  const sinceRev = integerArgument(arg, "since_rev", 0, 0, settings.REV_MAX);
  const limit = integerArgument(arg, "description_max_chars", 0, 0, settings.DESCRIPTION_MAX);
  const withBlockers = booleanArgument(arg, "with_blockers", false);
  const format = choiceArgument(arg, "format", ["text", "compact", "markdown", "json"], "text");
  const tasks = makeStore(ctx, settings).snapshot().tasks;
  const missing = ids.filter((id) => !(id in tasks));
  if (missing.length > 0) throw new ToolError("not_found", "No such tasks: " + missing.join(", ") + ".", "List tasks with TaskList.");
  const blocks = blocksMap(tasks);
  const views = ids.map((id) => publicView(tasks[id]!, tasks, blocks, null));
  const options = { barWidth: settings.PROGRESS_BAR_WIDTH };
  const texts: string[] = [];
  const markdowns: string[] = [];
  const entries: Record<string, unknown>[] = [];
  const blockers: Record<string, BlockerInfo[]> = {};
  const histories: Record<string, HistoryEntry[]> = {};
  for (const view of views) {
    const list = withBlockers ? blockersOf(view, tasks) : [];
    const history = historySlice((view["history"] as HistoryEntry[]) ?? [], mode, sinceRev);
    blockers[view.id] = list;
    histories[view.id] = history;
    texts.push(renderCard(view, list, false, history, limit, options.barWidth));
    markdowns.push(renderCard(view, list, true, history, limit, options.barWidth));
    entries.push({ ...view, history, ...(list.length > 0 ? { blockers: list } : {}) });
  }
  const text = texts.join("\n");
  const markdown = markdowns.join("\n\n");
  const tag = etag(text, settings);
  if (typeof arg["unchanged_since"] === "string" && arg["unchanged_since"] === tag)
    return { view: viewModel(keyValue([{ key: "unchanged", value: tag }])), data: { unchanged: true, etag: tag }, text: "= " + tag };
  const data: Record<string, unknown> = entries.length === 1 ? { ...entries[0], task: builtinView(views[0]!), etag: tag } : { tasks: entries, etag: tag };
  const body = format === "json" ? JSON.stringify(data) : format === "markdown" ? markdown : text;
  return { view: cardsView(views, tasks, blockers, histories), data, text: body };
}

/** Definicja narzędzia TaskGet. */
const TASK_GET: ToolDefinition = {
  name: "TaskGet",
  title: "Read task",
  description: GET_DESCRIPTION,
  inputSchema: GET_SCHEMA,
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: runGet,
};

export { TASK_GET, historySlice, builtinView, blockersOf };
