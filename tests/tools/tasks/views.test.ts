// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy filtrów, sortowania, grupowania i tekstu widoków zadań oraz węzłów ViewModel.

import { expect, test } from "bun:test";
import { filterTasks, groupTasks, parseTime, progressStats, sortTasks, summaryData, timelineGroup, treeOrder } from "../../../src/tools/tasks/filters.ts";
import { publicView } from "../../../src/tools/tasks/graph.ts";
import type { TaskMap, TaskRecord, TaskView } from "../../../src/tools/tasks/graph.ts";
import { historyLine, kv, progressBarText, renderBoard, renderBoardFile, renderCard, renderList, renderMarkdownBoard, renderMarkdownList, renderMarkdownSummary, renderMarkdownTree, renderSummary, renderTimeline, renderTree, renderView } from "../../../src/tools/tasks/render.ts";
import { ASSIGNEE } from "../../../src/tools/tasks/validation.ts";
import { NOW, NOW_ISO } from "./support.ts";

/** Opcje tekstu widoków bez paska postępu. */
const OPTIONS = { progressBar: false, barWidth: 10 };
/** Opcje tekstu widoków z paskiem postępu. */
const BAR = { progressBar: true, barWidth: 10 };

/** Buduje mapę zadań z kolejnymi numerami z podanych opisów. */
function makeTasks(...specs: Array<Record<string, unknown>>): TaskMap {
  const tasks: TaskMap = {};
  specs.forEach((spec, index) => {
    const id = String(index + 1);
    const record: TaskRecord = { id, subject: String(spec["subject"]), description: String(spec["description"] ?? ""), status: (spec["status"] as TaskRecord["status"]) ?? "pending", priority: (spec["priority"] as TaskRecord["priority"]) ?? "normal", tags: (spec["tags"] as string[]) ?? [], blockedBy: (spec["blockedBy"] as string[]) ?? [], rev: 1, grev: (spec["grev"] as number) ?? index + 1, created_at: "2026-10-26T00:00:00Z", updated_at: (spec["updated_at"] as string) ?? "2026-10-26T00:00:00Z", history: [] };
    for (const key of [ASSIGNEE, "due", "parent_id", "closed_at", "done_summary", "progress", "estimate_min"]) if (spec[key] !== undefined) record[key] = spec[key];
    tasks[id] = record;
  });
  return tasks;
}

/** Zestaw zadań testowych we wszystkich statusach. */
const TASKS = makeTasks(
  { subject: "first", status: "completed", closed_at: "2026-10-20T00:00:00Z", done_summary: "ready" },
  { subject: "second", status: "in_progress", priority: "high", [ASSIGNEE]: "agent 5" },
  { subject: "third", blockedBy: ["2"], tags: ["db"] },
  { subject: "fourth", blockedBy: ["1"], priority: "urgent", due: "2026-10-25" },
  { subject: "fifth", status: "blocked", parent_id: "2" },
  { subject: "sixth", status: "cancelled" },
);
/** Widoki publiczne zadań testowych. */
const VIEWS = Object.values(TASKS).map((t) => publicView(t, TASKS, undefined, 0, true));

/** Numery zadań wybranych filtrem i liczba ukrytych zamkniętych. */
function pick(criteria: Record<string, unknown>): [string[], number] {
  const { selected, hidden } = filterTasks(VIEWS, TASKS, { now: NOW, ...criteria });
  return [selected.map((t) => t.id), hidden];
}

test("filters select by status, owner, tag, readiness, search, overdue, changed_since and parent", () => {
  expect(pick({ status: "open" })[0]).toEqual(["2", "3", "4", "5"]);
  expect(pick({ status: "completed" })[0]).toEqual(["1"]);
  expect(pick({ assignee: "agent 5" })[0]).toEqual(["2"]);
  expect(pick({ tag: "db" })[0]).toEqual(["3"]);
  expect(pick({ ready: true })[0]).toEqual(["4"]);
  expect(pick({ search: "THI" })[0]).toEqual(["3"]);
  expect(pick({ overdue: true })[0]).toEqual(["4"]);
  expect(pick({ changedSince: 4 })[0]).toEqual(["5", "6"]);
  expect(pick({ parentId: "2" })[0]).toEqual(["5"]);
  expect(pick({ status: "all" })[0].length).toBe(6);
});

test("old closed tasks are hidden with a counter unless include_done, an explicit status or done_days zero", () => {
  expect(pick({ includeDone: false, doneDays: 3 })).toEqual([["2", "3", "4", "5", "6"], 1]);
  expect(pick({ includeDone: false, doneDays: 30 })[0]).toContain("1");
  expect(pick({ includeDone: false, doneDays: 3, status: "completed" })[0]).toEqual(["1"]);
  expect(pick({ includeDone: false, doneDays: 0 })[1]).toBe(0);
});

test("sorting uses priority rank, updated, created or id with the number as tie-breaker and desc reverses", () => {
  expect(sortTasks(VIEWS, "priority").slice(0, 3).map((t) => t.id)).toEqual(["4", "2", "1"]);
  expect(sortTasks(VIEWS, "id", "desc").slice(0, 2).map((t) => t.id)).toEqual(["6", "5"]);
  expect(sortTasks(VIEWS, "updated").map((t) => t.id)).toEqual(["1", "2", "3", "4", "5", "6"]);
  expect(groupTasks(VIEWS, "status").map(([g]) => g)).toEqual(["in_progress", "pending", "blocked", "completed", "cancelled"]);
  expect(groupTasks(VIEWS, "tag").map(([g]) => g)).toEqual(["-", "db"]);
  expect(groupTasks(VIEWS, ASSIGNEE).map(([g]) => g)).toEqual(["-", "agent 5"]);
});

test("list rows are tab separated with quoted pairs and the empty list renders as 0", () => {
  const text = renderList(VIEWS.slice(1, 4), TASKS, "", OPTIONS).split("\n");
  expect(text[0]).toBe('2\tin_progress\thigh\tsecond\t' + ASSIGNEE + '="agent 5"');
  expect(text[1]).toBe("3\tpending\tnormal\tthird\twait=2 tags=db");
  expect(text[2]).toBe("4\tpending\turgent\tfourth\tdue=2026-10-25");
  expect(renderList([], TASKS, "", OPTIONS)).toBe("0");
  expect(renderList(VIEWS.slice(1, 3), TASKS, "status", OPTIONS).split("\n")).toEqual(["in_progress", '  2\tsecond\t' + ASSIGNEE + '="agent 5"', "pending", "  3\tthird\twait=2 tags=db"]);
  expect(kv("")).toBe('""');
  expect(kv('a"b')).toBe('"a\\"b"');
  expect(kv("plain")).toBe("plain");
});

test("summary, board and tree render counters, grouped rows and indented children", () => {
  const data = summaryData(VIEWS, TASKS);
  expect([data["total"], data["progress"], data["ready"]]).toEqual([6, 20, ["4"]]);
  expect(renderSummary(data, OPTIONS).split("\n")).toEqual(["total=6 pending=2 in_progress=1 completed=1 blocked=1 cancelled=1 progress=20%", "ready=4"]);
  expect(renderSummary({ total: 0 }, OPTIONS)).toBe("0");
  const board = renderBoard(VIEWS, TASKS, OPTIONS).split("\n");
  expect(board[0]).toBe("in_progress 1");
  expect(board[1]).toBe('  2\tsecond\t' + ASSIGNEE + '="agent 5"');
  expect(board).toContain("pending 2");
  const tree = renderTree(VIEWS, TASKS, OPTIONS).split("\n");
  expect(tree[1]!.split("\t")[0]).toBe("2");
  expect(tree[2]!.split("\t")[0]).toBe("  5");
  expect(treeOrder(VIEWS).map(([depth, t]) => depth + ":" + t.id)).toEqual(["0:1", "0:2", "1:5", "0:3", "0:4", "0:6"]);
  expect(renderBoard([], TASKS, OPTIONS)).toBe("0");
  expect(renderTree([], TASKS, OPTIONS)).toBe("0");
});

test("markdown views use a table, status sections, indented bullets and a counts table", () => {
  expect(renderMarkdownList(VIEWS, TASKS).startsWith("| id | status | priority | owner | subject | waiting on |")).toBe(true);
  expect(renderMarkdownBoard(VIEWS)).toContain("## in_progress (1)");
  expect(renderMarkdownBoard(VIEWS)).toContain("- 2. second (agent 5)");
  expect(renderMarkdownTree(VIEWS)).toContain("  - 5. [blocked] fifth");
  expect(renderMarkdownSummary(summaryData(VIEWS, TASKS))).toContain("| pending | 2 |");
  expect(renderMarkdownList([], TASKS)).toBe("No tasks.");
  expect(renderView("summary", [], TASKS, true, "", OPTIONS, NOW)).toBe("No tasks.");
});

test("progress bars appear at the end of rows and the summary reports progress statistics when enabled", () => {
  const tasks = makeTasks({ subject: "a", progress: 40, tags: ["t"] }, { subject: "b", parent_id: "1" });
  const views = Object.values(tasks).map((t) => publicView(t, tasks));
  expect(renderList(views, tasks, "", BAR)).toBe("1\tpending\tnormal\ta\ttags=t [████░░░░░░] 40 %\n2\tpending\tnormal\tb");
  expect(renderBoard(views, tasks, BAR)).toBe("pending 2\n  1\ta\ttags=t [████░░░░░░] 40 %\n  2\tb");
  expect(renderTree(views, tasks, BAR)).toBe("1\tpending\tnormal\ta\ttags=t [████░░░░░░] 40 %\n  2\tpending\tnormal\tb");
  expect(renderList(views, tasks, "", OPTIONS)).toBe("1\tpending\tnormal\ta\ttags=t\n2\tpending\tnormal\tb");
  expect(renderSummary(summaryData(views, tasks), BAR)).toBe("total=2 pending=2 progress=0%\nready=1,2\nProgress: 1 tasks with progress, average 40 %");
  expect(progressBarText(0, 10)).toBe("[░░░░░░░░░░] 0 %");
  expect(progressBarText(49, 10)).toBe("[████░░░░░░] 49 %");
  expect(progressBarText(100, 10)).toBe("[██████████] 100 %");
  expect(progressStats([{ progress: 10 }, { progress: 25 }, {}])).toEqual([2, 18]);
  expect(progressStats([{}])).toEqual([0, 0]);
});

test("timeline groups tasks by due date up to sunday, sums estimates and sorts by due then input order", () => {
  const now = Date.UTC(2026, 10, 4, 10, 30) / 1000;
  const task = (id: string, due = "", estimate?: number): TaskView => ({ id, subject: "Task " + id, status: "pending", priority: "normal", blocks: [], blockedBy: [], ...(due ? { due } : {}), ...(estimate !== undefined ? { estimate_min: estimate } : {}) });
  const items = [task("1", "2026-11-03", 10), task("2", "2026-11-04", 20), task("3", "2026-11-07", 0), task("4", "2026-11-09", 5), task("5", "2027-01-01"), task("6")];
  const text = renderTimeline([...items].reverse(), {}, now, OPTIONS);
  expect(text.split("\n").filter((l) => l.startsWith("=="))).toEqual(["== overdue (1) · 10 min ==", "== today (1) · 20 min ==", "== this week (1) ==", "== later (2) · 5 min ==", "== no due (1) =="]);
  expect(text.split("\n").filter((l) => !l.startsWith("==")).map((l) => l.split("\t")[0])).toEqual(["1", "2", "3", "4", "5", "6"]);
  expect(timelineGroup(task("1", "2026-11-08"), now)).toBe("this week");
  expect(timelineGroup(task("1", "2026-11-09"), now)).toBe("later");
  expect(timelineGroup(task("1", "2026-11-08T23:59:00Z"), now)).toBe("this week");
  const sunday = Date.UTC(2026, 10, 8, 12) / 1000;
  expect(timelineGroup(task("1", "2026-11-08"), sunday)).toBe("today");
  expect(timelineGroup(task("1", "2026-11-09"), sunday)).toBe("later");
  expect(timelineGroup(task("1", "invalid"), now)).toBe("no due");
  const rows = renderTimeline([task("7", "2026-11-30"), task("8", "2026-11-12"), task("9", "2026-11-12")], {}, now, OPTIONS);
  expect(rows.split("\n").filter((l) => !l.startsWith("==")).map((l) => l.split("\t")[0])).toEqual(["8", "9", "7"]);
  expect(renderView("timeline", [], {}, false, "", OPTIONS, now)).toBe("0");
  const markdown = renderView("timeline", items, {}, true, "", OPTIONS, now);
  expect(markdown).toContain("## overdue (1) · 10 min");
  expect(markdown).toContain("- 2. [pending] Task 2 (due 2026-11-04)");
  for (const view of ["list", "summary", "board", "tree"] as const) expect(renderView(view, VIEWS, TASKS, false, "", OPTIONS, now)).toBe(renderView(view, VIEWS, TASKS, false, "", OPTIONS, NOW));
});

test("the task card lists fields, truncated description, blockers with progress and history lines", () => {
  const view = publicView(TASKS["3"]!, TASKS);
  const card = renderCard({ ...view, description: "a longer task description", progress: 40 }, [{ id: "2", status: "in_progress", subject: "second", progress: 70 }, { id: "1", status: "pending", subject: "first" }], false, [{ rev: 2, ts: "2026-10-26T01:00:00Z", changes: { status: ["pending", "in_progress"] }, comment: "start" }], 6, 10).split("\n");
  expect(card[0]).toBe("3\tpending\tnormal\tthird");
  expect(card[1]).toContain("blockedBy=2");
  expect(card[1]).toContain("rev=1");
  expect(card).toContain("progress: 40 % [████░░░░░░]");
  expect(card).toContain("a long…");
  expect(card.indexOf("progress: 40 % [████░░░░░░]")).toBeLessThan(card.indexOf("a long…"));
  expect(card).toContain("blocker 2 in_progress second · 70 %");
  expect(card).toContain("blocker 1 pending first");
  expect(card).toContain("r2 2026-10-26T01:00:00Z status:pending→in_progress — start");
  expect(renderCard(view, [], true, [], 0, 10).split("\n")[0]).toBe("## 3. third [pending, normal]");
  expect(renderCard({ ...view, progress: 101 }, [], false, [], 0, 10)).not.toContain("progress:");
  expect(historyLine({ rev: 1, ts: NOW_ISO, event: "created" })).toBe("r1 " + NOW_ISO + " created");
  expect(historyLine({ rev: 3, ts: NOW_ISO, changes: { blockedBy: ["+2", "-1"], metadata: ["k"] } })).toBe("r3 " + NOW_ISO + " blockedBy:+2,-1 metadata:k");
  expect(historyLine({ rev: 4, ts: NOW_ISO, changes: { metadata: ["a", "b"] } })).toBe("r4 " + NOW_ISO + " metadata:a,b");
  expect(historyLine({ rev: 5, ts: NOW_ISO, changes: { blockedBy: ["+2"], blocks: ["-3", "+4"] } })).toBe("r5 " + NOW_ISO + " blockedBy:+2 blocks:-3,+4");
  expect(historyLine({ rev: 6, ts: NOW_ISO, changes: { subject: ["-old", "+new"], tags: [["a"], ["a", "b"]] } })).toBe("r6 " + NOW_ISO + " subject:-old→+new tags:a→a,b");
});

test("the board file has a counter, status sections, strikethrough for completed and ends with one newline", () => {
  const text = renderBoardFile(TASKS, "session-1", 7, NOW, OPTIONS);
  const lines = text.split("\n");
  expect(lines[0]).toBe("# Session tasks session-1");
  expect(lines[1]).toBe("Updated: " + NOW_ISO + " · revision 7");
  expect(lines[2]).toBe("Counter: **open 3 · in progress 1 · done 1** · blocked 1 · cancelled 1 · progress 20%");
  expect(lines).toContain("## In progress (1)");
  expect(lines).toContain("- [ ] **2** second — owner agent 5 · priority high");
  expect(lines).toContain("- [x] **1** ~~first~~ — ready");
  expect(lines).toContain("- [-] **6** sixth");
  expect(lines).toContain("- [ ] **3** third — waiting on 2 · tags db");
  expect(lines).toContain("- [ ] **4** fourth — priority urgent · due 2026-10-25");
  expect(text.endsWith("\n") && !text.endsWith("\n\n")).toBe(true);
  expect(renderBoardFile({}, "s", 1, NOW, OPTIONS)).toContain("No tasks.");
  const withProgress = renderBoardFile(makeTasks({ subject: "a", progress: 40 }, { subject: "b" }), "s", 1, NOW, BAR);
  expect(withProgress).toContain("**1** a — Progress [████░░░░░░] 40 %");
  expect(withProgress).toContain("**2** b\n");
  expect(renderBoardFile(makeTasks({ subject: "a", progress: 40 }), "s", 1, NOW, OPTIONS)).not.toContain("Progress");
});

test("parse_time reads dates and date-times in UTC and rejects invalid text", () => {
  expect(parseTime("2026-10-26")).toBe(1792972800);
  expect(parseTime(NOW_ISO)).toBe(NOW);
  expect(parseTime("2026-10-26 07:33")).toBe(NOW - 20);
  expect(parseTime("tomorrow")).toBeNull();
  expect(parseTime("2026-13-01")).toBeNull();
  expect(parseTime("2026-02-30")).toBeNull();
  expect(parseTime("")).toBeNull();
});
