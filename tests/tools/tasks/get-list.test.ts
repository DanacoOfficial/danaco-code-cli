// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzi TaskGet i TaskList: karta zadania, historia, etag, filtry, widoki,
// formaty, stronicowanie kursorem i zmienne grupy TOOLS_TASKS.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import type { ToolContext, ToolRegistry } from "../../../src/tools/tool.ts";
import { ASSIGNEE } from "../../../src/tools/tasks/validation.ts";
import { NOW, call, cleanup, failure, fixedClock, makeContext, registry, stateFile, tempDir, withEnv } from "./support.ts";

/** Katalog tymczasowy bieżącego testu. */
let dir: string;
/** Kontekst narzędzia bieżącego testu. */
let ctx: ToolContext;
/** Rejestr z narzędziami zadań. */
let reg: ToolRegistry;
/** Zegar stały bieżącego testu. */
let clock: ReturnType<typeof fixedClock>;

beforeEach(() => {
  dir = tempDir();
  clock = fixedClock();
  ctx = makeContext(dir, { clock });
  reg = registry();
});
afterEach(() => cleanup(dir));

/** Tworzy zadanie narzędziem TaskCreate i zwraca jego numer. */
async function create(subject: string, fields: Record<string, unknown> = {}): Promise<string> {
  return ((await call(reg, ctx, "TaskCreate", { subject, ...fields })).data as { created: string[] }).created[0]!;
}

/** Tekst wyniku wywołania narzędzia. */
async function text(name: string, input: Record<string, unknown> = {}): Promise<string> {
  return (await call(reg, ctx, name, input)).text!;
}

/** Numery zadań z wierszy wyniku TaskList. */
async function ids(input: Record<string, unknown> = {}): Promise<string[]> {
  const body = await text("TaskList", input);
  return body === "0" ? [] : body.split("\n").filter((line) => /^\s*\d/.test(line)).map((line) => line.trim().split("\t")[0]!);
}

/** Zmienia plik stanu sesji podaną funkcją. */
function patchState(fn: (state: { tasks: Record<string, Record<string, unknown>> }) => void): void {
  const state = JSON.parse(readFileSync(stateFile(ctx), "utf8"));
  fn(state);
  writeFileSync(stateFile(ctx), JSON.stringify(state), "utf8");
}

test("the task card has the tab title, pairs, blockers and the builtin task shape in the data", async () => {
  await create("Subject", { description: "Task description", tags: ["db"], [ASSIGNEE]: "agent 4" });
  await create("Dependent", { blockedBy: ["1"] });
  const result = await call(reg, ctx, "TaskGet", { taskId: "2", with_blockers: true });
  const lines = result.text!.split("\n");
  expect(lines[0]).toBe("2\tpending\tnormal\tDependent");
  expect(lines[1]).toContain("blockedBy=1");
  expect(lines).toContain("blocker 1 pending Subject");
  const data = result.data as Record<string, unknown>;
  expect(data["task"]).toEqual({ id: "2", subject: "Dependent", description: "", status: "pending", blocks: [], blockedBy: ["1"] });
  expect((data["blockers"] as Array<{ id: string }>)[0]!.id).toBe("1");
  expect("grev" in data).toBe(false);
  expect(data[ASSIGNEE]).toBeUndefined();
  expect(((await call(reg, ctx, "TaskGet", { taskId: "1" })).data as Record<string, unknown>)[ASSIGNEE]).toBe("agent 4");
  expect(result.view.root.kind).toBe("cards");
});

test("history modes select none, last, full or entries newer than since_rev", async () => {
  await create("a");
  await call(reg, ctx, "TaskUpdate", { taskId: "1", priority: "high", comment: "urgent" });
  await call(reg, ctx, "TaskUpdate", { taskId: "1", status: "in_progress" });
  const entries = async (args: Record<string, unknown>): Promise<number> => (await text("TaskGet", { taskId: "1", ...args })).split("\n").filter((line) => /^r\d+ /.test(line)).length;
  expect(await entries({ history: "full" })).toBe(3);
  expect(await entries({})).toBe(1);
  expect(await entries({ history: "none" })).toBe(0);
  const since = await text("TaskGet", { taskId: "1", history: "none", since_rev: 2 });
  expect(since).toContain("r3 ");
  expect(since).not.toContain("r2 ");
  expect((await failure(reg, ctx, "TaskGet", { taskId: "1", history: "some" })).code).toBe("invalid_argument");
  expect((await failure(reg, ctx, "TaskGet", { taskId: "1", since_rev: -1 })).code).toBe("invalid_argument");
});

test("unchanged_since returns the etag confirmation only while the card is unchanged", async () => {
  await create("a");
  const first = await call(reg, ctx, "TaskGet", { taskId: "1" });
  const etag = (first.data as { etag: string }).etag;
  expect(etag.length).toBe(12);
  const same = await call(reg, ctx, "TaskGet", { taskId: "1", unchanged_since: etag });
  expect(same.text).toBe("= " + etag);
  expect(same.data).toEqual({ unchanged: true, etag });
  await call(reg, ctx, "TaskUpdate", { taskId: "1", status: "in_progress" });
  const again = await call(reg, ctx, "TaskGet", { taskId: "1", unchanged_since: etag });
  expect("unchanged" in (again.data as Record<string, unknown>)).toBe(false);
});

test("multiple ids, missing tasks, a missing taskId and description truncation behave as in the original", async () => {
  await create("a", { description: "x".repeat(100) });
  await create("b");
  const multiple = await call(reg, ctx, "TaskGet", { taskId: "1", ids: ["2"], history: "none" });
  expect(multiple.text!.split("\n").filter((line) => line.includes("\t")).map((line) => line.split("\t")[0])).toEqual(["1", "2"]);
  expect(((multiple.data as { tasks: Array<Record<string, unknown>> }).tasks)[0]!["id"]).toBe("1");
  const missing = await failure(reg, ctx, "TaskGet", { taskId: "9" });
  expect([missing.code, missing.message]).toEqual(["not_found", "No such tasks: 9."]);
  expect((await failure(reg, ctx, "TaskGet", {})).code).toBe("invalid_argument");
  expect((await failure(reg, ctx, "TaskGet", { taskId: "" })).hint).toBe('Example: taskId="3".');
  expect((await text("TaskGet", { taskId: "1", description_max_chars: 10 })).split("\n")).toContain("x".repeat(10) + "…");
  expect((await text("TaskGet", { taskId: "1", format: "markdown" })).startsWith("## 1. a [pending, normal]")).toBe(true);
  expect(JSON.parse(await text("TaskGet", { taskId: "1", format: "json" }))["id"]).toBe("1");
});

test("the card shows the progress row and blocker suffix only for valid progress values", async () => {
  await create("First task", { description: "Description of the first task." });
  await create("Second task");
  await create("Third task", { blockedBy: ["1", "2"] });
  expect(await text("TaskGet", { taskId: "1" })).not.toContain("progress");
  patchState((state) => { state.tasks["1"]!["progress"] = 40; state.tasks["2"]!["progress"] = 70; });
  const lines = (await text("TaskGet", { taskId: "1" })).split("\n");
  expect(lines).toContain("progress: 40 % [████░░░░░░]");
  expect(lines.indexOf("rev=1")).toBeLessThan(lines.indexOf("progress: 40 % [████░░░░░░]"));
  expect(lines.indexOf("progress: 40 % [████░░░░░░]")).toBeLessThan(lines.indexOf("Description of the first task."));
  const blockers = (await text("TaskGet", { taskId: "3", with_blockers: true })).split("\n");
  expect(blockers).toContain("blocker 2 pending Second task · 70 %");
  expect(blockers).toContain("blocker 1 pending First task · 40 %");
  const data = (await call(reg, ctx, "TaskGet", { taskId: "3", with_blockers: true })).data as { blockers: Array<{ id: string; progress?: number }> };
  expect(Object.fromEntries(data.blockers.map((b) => [b.id, b.progress]))).toEqual({ "1": 40, "2": 70 });
  for (const value of [-1, 101, true, "40", null]) {
    patchState((state) => { state.tasks["1"]!["progress"] = value; });
    expect(await text("TaskGet", { taskId: "1" })).not.toContain("progress:");
  }
});

/** Tworzy zestaw zadań do testów listy. */
async function seedList(): Promise<void> {
  await create("first", { priority: "low", tags: ["a"] });
  await create("second", { priority: "urgent", blockedBy: ["1"], [ASSIGNEE]: "agent 2" });
  await create("third", { status: "in_progress", tags: ["a", "b"] });
  await call(reg, ctx, "TaskUpdate", { taskId: "1", status: "completed" });
}

test("list rows, filters, sorting and empty results follow the original text format", async () => {
  await seedList();
  expect((await text("TaskList")).split("\n")[1]).toBe('2\tpending\turgent\tsecond\t' + ASSIGNEE + '="agent 2"');
  expect(await text("TaskList", { status: "cancelled" })).toBe("0");
  expect(await ids({ status: "open" })).toEqual(["2", "3"]);
  expect(await ids({ tag: "a" })).toEqual(["1", "3"]);
  expect(await ids({ tag: "b" })).toEqual(["3"]);
  expect(await ids({ [ASSIGNEE]: "agent 2" })).toEqual(["2"]);
  expect(await ids({ ready: true })).toEqual(["2"]);
  expect(await ids({ search: "THI" })).toEqual(["3"]);
  expect(await ids({ sort: "priority" })).toEqual(["2", "3", "1"]);
  expect(await ids({ sort: "id", order: "desc" })).toEqual(["3", "2", "1"]);
  for (const field of ["tag", "search"]) expect((await failure(reg, ctx, "TaskList", { [field]: 5 })).code).toBe("invalid_argument");
  for (const bad of [{ view: "cards" }, { sort: "name" }, { order: "up" }, { group_by: "x" }, { status: "done" }, { limit: 10001 }, { offset: -1 }, { changed_since: -1 }]) expect((await failure(reg, ctx, "TaskList", bad)).code).toBe("invalid_argument");
  expect((await call(reg, ctx, "TaskList")).view.root.kind).toBe("table");
});

test("summary, board, tree, grouped list and markdown views return their texts, data and view models", async () => {
  await seedList();
  expect((await text("TaskList", { view: "summary" })).split("\n")).toEqual(["total=3 pending=1 in_progress=1 completed=1 progress=33%", "ready=2"]);
  const board = (await text("TaskList", { view: "board" })).split("\n").filter((line) => !line.startsWith("  "));
  expect(board).toEqual(["in_progress 1", "pending 1", "completed 1"]);
  await create("child", { parent_id: "3" });
  expect((await text("TaskList", { view: "tree" })).split("\n").map((line) => line.split("\t")[0])).toEqual(["1", "2", "3", "  4"]);
  expect((await text("TaskList", { group_by: "status" })).split("\n")[0]).toBe("in_progress");
  const summary = (await call(reg, ctx, "TaskList", { view: "summary" })).data as Record<string, unknown>;
  expect([summary["total"], summary["progress"], summary["ready"]]).toEqual([4, 25, ["2", "4"]]);
  expect("tasks" in summary).toBe(false);
  expect((await call(reg, ctx, "TaskList", { view: "summary" })).view.root.kind).toBe("panel");
  expect((await call(reg, ctx, "TaskList", { view: "board" })).view.root.kind).toBe("cards");
  expect((await call(reg, ctx, "TaskList", { view: "tree" })).view.root.kind).toBe("tree");
  expect((await text("TaskList", { format: "markdown" })).startsWith("| id | status")).toBe(true);
  await withEnv(ctx, { DANACO_TOOLS_TASKS_LIST_FORMAT: "markdown" }, async () => {
    expect((await text("TaskList")).startsWith("| id | status")).toBe(true);
  });
  const payload = JSON.parse(await text("TaskList", { format: "json" }));
  expect(payload["tasks"].map((t: { id: string }) => t.id)).toEqual(["1", "2", "3", "4"]);
  expect(payload["tasks"][0]).not.toHaveProperty("description");
});

test("old completed tasks are hidden with a hint line and shown with include_done or an explicit status", async () => {
  await seedList();
  patchState((state) => { state.tasks["1"]!["closed_at"] = "2020-01-01T00:00:00Z"; });
  const result = await call(reg, ctx, "TaskList");
  const lines = result.text!.split("\n");
  expect(lines.slice(0, 2).map((line) => line.split("\t")[0])).toEqual(["2", "3"]);
  expect(lines[2]!.startsWith("hint: 1 completed task older than 7 days hidden")).toBe(true);
  expect((result.data as { hidden_done: number }).hidden_done).toBe(1);
  expect(await ids({ include_done: true })).toEqual(["1", "2", "3"]);
  expect(await ids({ status: "completed" })).toEqual(["1"]);
  await withEnv(ctx, { DANACO_TOOLS_TASKS_LIST_DONE_DAYS: "0" }, async () => {
    expect(await ids()).toEqual(["1", "2", "3"]);
  });
});

test("pagination works with limit, offset and cursor and an unknown cursor expires", async () => {
  await seedList();
  for (let index = 0; index < 7; index++) await create("extra " + index);
  const first = await call(reg, ctx, "TaskList", { limit: 4 });
  expect(first.text!.split("\n").length).toBe(4);
  const cursor = (first.data as { next_cursor: string }).next_cursor;
  expect(cursor).toMatch(/^[A-Za-z0-9_-]+\.4$/);
  const second = await call(reg, ctx, "TaskList", { limit: 4, cursor });
  expect(second.text!.split("\n").map((line) => line.split("\t")[0])).toEqual(["5", "6", "7", "8"]);
  const last = await call(reg, ctx, "TaskList", { limit: 4, cursor: (second.data as { next_cursor: string }).next_cursor });
  expect(last.text!.split("\n").map((line) => line.split("\t")[0])).toEqual(["9", "10"]);
  expect("next_cursor" in (last.data as Record<string, unknown>)).toBe(false);
  expect(await ids({ limit: 3, offset: 8 })).toEqual(["9", "10"]);
  expect((await failure(reg, ctx, "TaskList", { cursor: "bogus.0" })).code).toBe("cursor_expired");
  expect((await failure(reg, ctx, "TaskList", { cursor: "???" })).code).toBe("cursor_expired");
  const other = makeContext(dir, { clock, session: "other" });
  expect((await failure(reg, other, "TaskList", { cursor })).code).toBe("cursor_expired");
  clock.seconds = NOW + 301;
  expect((await failure(reg, ctx, "TaskList", { cursor })).code).toBe("cursor_expired");
  expect((first.view.root.props as { page: { index: number; total: number; size: number } }).page).toEqual({ index: 0, size: 4, total: 10 });
});

test("changed_since, unchanged_since and overdue filters use the store revision, the etag and the due date", async () => {
  await seedList();
  const rev = ((await call(reg, ctx, "TaskList")).data as { rev: number }).rev;
  await call(reg, ctx, "TaskUpdate", { taskId: "3", priority: "high" });
  expect(await ids({ changed_since: rev })).toEqual(["3"]);
  const etag = ((await call(reg, ctx, "TaskList")).data as { etag: string }).etag;
  expect(await text("TaskList", { unchanged_since: etag })).toBe("= " + etag);
  await call(reg, ctx, "TaskUpdate", { taskId: "3", due: "2020-01-01" });
  expect(await ids({ overdue: true })).toEqual(["3"]);
  expect(await ids({ parent_id: "3" })).toEqual([]);
});

test("the timeline view groups by due date, pages with a footer, rejects group_by and carries groups in the data", async () => {
  const today = new Date(NOW * 1000);
  const day = (offset: number): string => new Date(today.getTime() + offset * 86400000).toISOString().slice(0, 10);
  await create("Task 1", { due: day(-1), estimate_min: 10 });
  await create("Task 2", { due: day(0), estimate_min: 20 });
  await create("Task 3", { due: day(1), estimate_min: 0 });
  await create("Task 4", { due: day(30), estimate_min: 5 });
  await create("Task 5");
  const body = await text("TaskList", { view: "timeline" });
  expect(body).toContain("== overdue (1) · 10 min ==");
  expect(body).toContain("== today (1) · 20 min ==");
  expect(body).toContain("== later (1) · 5 min ==");
  expect(body).toContain("== no due (1) ==");
  expect(body.indexOf("overdue")).toBeLessThan(body.indexOf("today"));
  const first = await text("TaskList", { view: "timeline", limit: 2 });
  expect(first.split("\n").filter((line) => /^\d/.test(line)).length).toBe(2);
  const match = /^…\[\+3L, cursor=(\S+?)\]$/m.exec(first);
  expect(match).not.toBeNull();
  const rest = await text("TaskList", { view: "timeline", cursor: match![1]! });
  expect(rest.split("\n").filter((line) => /^\d/.test(line)).length).toBe(3);
  expect(rest).not.toContain("overdue");
  const rejected = await failure(reg, ctx, "TaskList", { view: "timeline", group_by: "status" });
  expect(rejected.message).toBe("group_by does not combine with view=timeline");
  const result = await call(reg, ctx, "TaskList", { view: "timeline" });
  const groups = (result.data as { groups: Array<{ name: string; count: number; estimate_min: number; tasks: Array<{ subject: string }> }> }).groups;
  expect(groups[0]).toMatchObject({ name: "overdue", count: 1, estimate_min: 10 });
  expect(groups[0]!.tasks[0]!.subject).toBe("Task 1");
  expect(result.view.root.kind).toBe("timeline");
  for (const view of ["list", "summary", "board", "tree"]) expect(await text("TaskList", { view })).not.toContain("==");
});

test("the progress bar switch removes bars from views while the data keeps the field", async () => {
  await call(reg, ctx, "TaskCreate", { tasks: [{ subject: "a", progress: 40 }, { subject: "b" }] });
  expect((await text("TaskList", { view: "summary" })).endsWith("\nProgress: 1 tasks with progress, average 40 %")).toBe(true);
  await withEnv(ctx, { DANACO_TOOLS_TASKS_PROGRESS_BAR: "0" }, async () => {
    for (const view of ["list", "board", "tree", "summary"]) {
      const body = await text("TaskList", { view });
      expect(body).not.toContain("█");
      expect(body).not.toContain("Progress");
    }
    expect(((await call(reg, ctx, "TaskList")).data as { tasks: Array<{ progress: number }> }).tasks[0]!.progress).toBe(40);
    expect(((await call(reg, ctx, "TaskGet", { taskId: "1" })).data as { progress: number }).progress).toBe(40);
  });
});
