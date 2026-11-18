// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia TaskList. Odpowiada za filtry, sortowanie, widoki list/summary/board/tree/
// timeline, ukrywanie starych zamkniętych, stronicowanie limit/offset/cursor, etag i ViewModel.

import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { keyValue, viewModel } from "../../view/index.ts";
import type { ViewModel } from "../../view/index.ts";
import { booleanArgument, choiceArgument, cursorStore, etag, integerArgument, makeStore, settingsFor, textArgument, textProperty } from "./common.ts";
import { CursorStore } from "./cursors.ts";
import { GROUPS, SORTS, VIEWS, filterTasks, lean, sortTasks, summaryData, timelineGroups, timelineSorted } from "./filters.ts";
import type { SortName, ViewName } from "./filters.ts";
import { STATUSES, blocksMap, publicView } from "./graph.ts";
import type { TaskMap, TaskView } from "./graph.ts";
import { renderView } from "./render.ts";
import type { TasksSettings } from "./settings.ts";
import { ASSIGNEE } from "./validation.ts";
import { boardView, listView, summaryView, timelineView, treeView } from "./view-model.ts";

// --- Schemat i opis ---
/** Schemat wejścia TaskList. */
const LIST_SCHEMA: JsonSchemaObject = {
  type: "object",
  additionalProperties: false,
  properties: {
    status: { type: "string", enum: [...STATUSES, "open", "all"], description: "Status filter: a status value, open (pending, in_progress, blocked) or all. Default: all." },
    [ASSIGNEE]: textProperty("Filter by assignment: agent number or addressee name. Default: none."),
    tag: textProperty("Tag filter: exact tag name. Default: none."),
    view: { type: "string", enum: VIEWS, description: "View: list, summary, board, tree or timeline (tasks by due date: overdue, today, this week, later, no due, with the estimate_min sum per group). Default: list." },
    ready: { type: "boolean", description: "Returns only pending tasks without open blocking tasks. Default: false." },
    include_done: { type: "boolean", description: "Also shows tasks closed more than LIST_DONE_DAYS days ago. Default: false." },
    sort: { type: "string", enum: SORTS, description: "Sorting: priority, updated, created or id. Default: id." },
    order: { type: "string", enum: ["asc", "desc"], description: "Sort direction: asc or desc. Default: asc." },
    group_by: { type: "string", enum: [...GROUPS, ""], description: "Grouping of the list view: status, owner, tag or priority. Default: none." },
    search: textProperty("Text searched in subject, description and tags (case-insensitive). Default: none."),
    overdue: { type: "boolean", description: "Returns only open tasks past their due date. Default: false." },
    changed_since: { type: "integer", minimum: 0, description: "Returns tasks changed after the given store revision (rev field of the result). Default: none." },
    limit: { type: "integer", minimum: 0, description: "Page size of the list view, 0-10000; 0 means no paging. Default: 0." },
    offset: { type: "integer", minimum: 0, description: "Number of skipped tasks of the list view. Default: 0." },
    parent_id: textProperty("Only subtasks of the given task. Default: none."),
    cursor: textProperty("Cursor of the next page from a previous result. Default: none."),
    format: { type: "string", enum: ["text", "compact", "markdown", "json"], description: "Text form: text, compact, markdown or json. Default: DANACO_TOOLS_TASKS_LIST_FORMAT." },
    unchanged_since: textProperty("Etag of a previous result; an equal etag returns only a no-change confirmation. Default: none."),
  },
};

/** Opis narzędzia TaskList dla modelu. */
const LIST_DESCRIPTION =
  "Lists session tasks with filters and the views list, summary, board, tree and timeline; returns task rows or counters.\n\n" +
  "# Instructions\n" +
  "- Closed tasks (completed, cancelled) older than DANACO_TOOLS_TASKS_LIST_DONE_DAYS days (default 7) are hidden; include_done=true or an explicit status shows them.\n" +
  "- Row: number, status, priority, subject, then key=value pairs: assignment, wait (blocking tasks), due and tags. An empty result is 0.\n" +
  "- The next page of the list view is given by offset or cursor (next_cursor field of the structured data).\n" +
  "- The timeline view groups tasks by due date (overdue, today, this week, later, no due) with the estimate_min sum per group; it does not combine with group_by.\n\n" +
  "Do NOT call it after every change; the TaskCreate and TaskUpdate results contain a confirmation. Do NOT use it to read a task card; TaskGet does that.\n\n" +
  'Example: status "open", ready true, sort "priority".';

// --- Stronicowanie ---
/** Strona identyfikatorów (limit/offset albo cursor) i kursor następnej strony. */
function listPage(arg: Record<string, unknown>, ctx: ToolContext, settings: TasksSettings, ordered: string[]): { ids: string[]; next: string } {
  const limit = integerArgument(arg, "limit", 0, 0, settings.LIST_LIMIT_MAX);
  const offset = integerArgument(arg, "offset", 0, 0, settings.LIST_OFFSET_MAX);
  const cursors = cursorStore(ctx, settings);
  if (typeof arg["cursor"] === "string" && arg["cursor"]) {
    const page = cursors.page(arg["cursor"], limit || settings.CURSOR_PAGE, ctx.session.id);
    return { ids: page.items, next: page.next ?? "" };
  }
  const remaining = ordered.slice(offset);
  if (!limit || remaining.length <= limit) return { ids: remaining, next: "" };
  const page = cursors.page(cursors.put(remaining, ctx.session.id), limit, ctx.session.id);
  return { ids: page.items, next: page.next ?? "" };
}

/** Stopka widoku timeline: `…[+<pozostałe>L, cursor=<kursor>]`. */
function timelineFooter(ctx: ToolContext, settings: TasksSettings, next: string): string {
  const [, position] = CursorStore.split(next);
  const total = cursorStore(ctx, settings).page(next, 1, ctx.session.id).total;
  return "…[+" + Math.max(0, total - position) + "L, cursor=" + next + "]";
}

/** Widok ViewModel dla wybranego widoku listy. */
function viewFor(view: ViewName, page: TaskView[], tasks: TaskMap, total: number, offset: number, data: Record<string, unknown>, now: number): ViewModel {
  if (view === "summary") return summaryView(data);
  if (view === "timeline") return timelineView(timelineGroups(page, now), now);
  if (view === "tree") return treeView(page);
  if (view === "board") return boardView(page);
  return listView(page, tasks, total, offset);
}

// --- Wykonanie ---
/** Wykonuje TaskList: filtry, sortowanie, strona, tekst widoku, dane i ViewModel. */
async function runList(arg: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const settings = settingsFor(ctx);
  const view = choiceArgument(arg, "view", VIEWS, "list") as ViewName;
  const sort = choiceArgument(arg, "sort", SORTS, "id") as SortName;
  const order = choiceArgument(arg, "order", ["asc", "desc"], "asc") as "asc" | "desc";
  const groupBy = choiceArgument(arg, "group_by", GROUPS, "");
  if (view === "timeline" && groupBy) throw new ToolError("invalid_argument", "group_by does not combine with view=timeline");
  const status = choiceArgument(arg, "status", [...STATUSES, "open", "all"], "all");
  const owner = arg[ASSIGNEE];
  const changed = arg["changed_since"];
  const includeDone = booleanArgument(arg, "include_done", false);
  const snapshot = makeStore(ctx, settings).snapshot();
  const tasks = snapshot.tasks;
  const blocks = blocksMap(tasks);
  const views = Object.values(tasks).map((t) => publicView(t, tasks, blocks, 0, true));
  const index = new Map(views.map((v) => [v.id, v]));
  const now = ctx.clock.now() / 1000;
  const filtered = filterTasks(views, tasks, {
    status,
    assignee: owner === undefined || owner === null || owner === "" ? "" : String(owner),
    tag: textArgument(arg, "tag"),
    ready: booleanArgument(arg, "ready", false),
    search: textArgument(arg, "search"),
    overdue: booleanArgument(arg, "overdue", false),
    includeDone,
    parentId: String(arg["parent_id"] ?? ""),
    doneDays: settings.LIST_DONE_DAYS,
    changedSince: changed === undefined || changed === null ? null : integerArgument(arg, "changed_since", 0, 0, settings.REV_MAX),
    now,
  });
  let selected = sortTasks(filtered.selected, sort, order);
  if (view === "timeline") selected = timelineSorted(selected, now);
  const paged = view === "list" || view === "timeline" ? listPage(arg, ctx, settings, selected.map((v) => v.id)) : { ids: selected.map((v) => v.id), next: "" };
  const page = paged.ids.map((id) => index.get(id)).filter((v): v is TaskView => v !== undefined);
  const preference = typeof arg["format"] === "string" && arg["format"] ? choiceArgument(arg, "format", ["text", "compact", "markdown", "json"], "text") : ["text", "compact", "markdown"].includes(settings.LIST_FORMAT) ? settings.LIST_FORMAT : "compact";
  const options = { progressBar: settings.PROGRESS_BAR, barWidth: settings.PROGRESS_BAR_WIDTH };
  let text = renderView(view, page, tasks, preference === "markdown", groupBy, options, now);
  let markdown = renderView(view, page, tasks, true, groupBy, options, now);
  if (view === "timeline" && paged.next) {
    const footer = timelineFooter(ctx, settings, paged.next);
    text = text + "\n" + footer;
    markdown = markdown + "\n" + footer;
  }
  const data: Record<string, unknown> = { total: selected.length, returned: page.length, rev: snapshot.rev };
  if (view === "summary") Object.assign(data, summaryData(selected, tasks));
  else if (view === "timeline") data["groups"] = timelineGroups(page, now).map((g) => ({ name: g.name, count: g.count, estimate_min: g.estimate_min, tasks: g.tasks.map(lean) }));
  else data["tasks"] = page.map(lean);
  if (filtered.hidden) data["hidden_done"] = filtered.hidden;
  if (paged.next) data["next_cursor"] = paged.next;
  const tag = etag(text + JSON.stringify(data["tasks"] ?? []) + (data["groups"] ? JSON.stringify(data["groups"]) : ""), settings);
  data["etag"] = tag;
  if (typeof arg["unchanged_since"] === "string" && arg["unchanged_since"] === tag)
    return { view: viewModel(keyValue([{ key: "unchanged", value: tag }])), data: { unchanged: true, etag: tag }, text: "= " + tag };
  const control = filtered.hidden ? ["hint: " + filtered.hidden + " completed " + (filtered.hidden === 1 ? "task" : "tasks") + " older than " + settings.LIST_DONE_DAYS + " days hidden (include_done=true shows them)"] : [];
  const body = preference === "json" ? JSON.stringify(data) : [preference === "markdown" ? markdown : text, ...control].join("\n");
  const offset = typeof arg["cursor"] === "string" && arg["cursor"] ? CursorStore.split(arg["cursor"])[1] : integerArgument(arg, "offset", 0, 0, settings.LIST_OFFSET_MAX);
  return { view: viewFor(view, page, tasks, selected.length, offset, data, now), data, text: body };
}

/** Definicja narzędzia TaskList. */
const TASK_LIST: ToolDefinition = {
  name: "TaskList",
  title: "List tasks",
  description: LIST_DESCRIPTION,
  inputSchema: LIST_SCHEMA,
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: runList,
};

export { TASK_LIST, listPage, timelineFooter };
