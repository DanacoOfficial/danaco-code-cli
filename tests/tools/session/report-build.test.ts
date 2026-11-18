// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy budowy raportu: wpisy, sekcje, strony, renderowanie i statystyki.

import { afterEach, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../../src/tools/tool.ts";
import type { ActivityEvent } from "../../../src/tools/session/activity.ts";
import { ReportLog, buildReport, cleanItems, overflowLines, pageSections, renderItemsText, renderReportMarkdown, renderReportText, scopeStart } from "../../../src/tools/session/report-build.ts";
import type { ReportItem } from "../../../src/tools/session/report-build.ts";
import { cleanStatuses, cleanTools, selectEvents, toolKey } from "../../../src/tools/session/report-activity.ts";
import { escapeHtml, markMarkdown, taskRows } from "../../../src/tools/session/report-export.ts";
import { buildStats, configRows, renderStatsText } from "../../../src/tools/session/report-stats.ts";
import type { TaskRecord } from "../../../src/tools/session/taskfiles.ts";
import { NOW_MS, fixture, task } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Granice wpisów raportu z wartościami domyślnymi pierwowzoru. */
const LIMITS = { perCall: 50, textMax: 500, refMax: 200 };
/** Środowisko testowe bieżącego testu. */
let env: Fixture | undefined;
afterEach(() => env?.cleanup());

/** Buduje zdarzenie dziennika z podanych pól. */
function event(tool: string, kind: string, status: string, target: string, digest = "Wykonano", extra: Partial<ActivityEvent> = {}): ActivityEvent {
  return { v: 1, seq: 1, ts: "2026-10-26T07:00:00Z", session: "s", tool, kind, phase: "end", status, target, digest, ...extra };
}

/** Zdarzenia dziennika wspólne dla testów budowy raportu. */
const EVENTS = [
  event("edit", "write", "ok", "src/a.py"), event("edit", "write", "ok", "src/b.py"), event("edit", "write", "ok", "src/a.py"),
  event("shell", "exec", "ok", "pytest -q"), event("read", "read", "ok", "src/a.py"), event("task_create", "task", "ok", "1 x"),
  event("shell", "exec", "error", "make build", "Kod 2, 14 wierszy wyjścia"), event("shell", "exec", "error", "make build", "Kod 2, 14 wierszy wyjścia"),
  event("read", "read", "denied", "~/.ssh/id", "Ścieżka chroniona"), event("grep", "read", "unchanged", "src", "Wynik bez zmian"),
];
/** Zadania wspólne dla testów budowy raportu. */
const TASKS = [
  task("1", "Gotowe zadanie", "completed", { done_summary: "działa" }), task("2", "W trakcie", "in_progress"), task("3", "Czeka", "blocked", { blockedBy: ["2"] }),
  task("4", "Do zrobienia", "pending", { priority: "high" }), task("5", "Zależne", "pending", { blockedBy: ["2"] }),
] as TaskRecord[];
/** Wpisy ręczne wspólne dla testów budowy raportu. */
const ITEMS: ReportItem[] = [{ kind: "done", text: "Ręczny wpis", ref: "PR-1" }, { kind: "decision", text: "Zostaje mirror" }, { kind: "next", text: "Przegląd" }, { kind: "problem", text: "Brak dostępu" }];
/** Nagłówek raportu: tytuł i streszczenie. */
const META = { title: "Raport P6", summary: "Stan prac" };

test("cleanItems normalizes whitespace, keeps refs and rejects every malformed entry list with invalid_argument", () => {
  expect(cleanItems([{ kind: "done", text: "  Dodano   test " }, { kind: "next", text: "Wdrożenie", ref: " PR-4 " }], LIMITS)).toEqual([{ kind: "done", text: "Dodano test" }, { kind: "next", text: "Wdrożenie", ref: "PR-4" }]);
  for (const items of [undefined, [], "tekst", [{ kind: "done" }], [{ kind: "inne", text: "x" }], [{ kind: "done", text: " " }], [{ kind: "done", text: "x".repeat(501) }], [{ kind: "done", text: "x", extra: 1 }], ["x"], Array(51).fill({ kind: "done", text: "x" }), [{ kind: "done", text: "x", ref: 5 }], [{ kind: "done", text: "x", ref: "r".repeat(201) }]]) {
    try {
      cleanItems(items, LIMITS);
      expect(true).toBe(false);
    } catch (failure) {
      expect((failure as ToolError).code).toBe("invalid_argument");
    }
  }
  expect(cleanItems([{ kind: "done", text: "TOKEN=abcdef1234567890zzz" }], LIMITS)[0]!.text).not.toContain("abcdef1234567890zzz");
});

test("ReportLog appends entries with timestamps, reads them skipping broken lines and merges meta", () => {
  env = fixture();
  const log = new ReportLog(join(env.root, "reports"));
  expect([log.items(), log.meta()]).toEqual([[], {}]);
  expect(log.add([{ kind: "done", text: "A" }], NOW_MS)).toBe(1);
  log.add([{ kind: "problem", text: "B", ref: "x" }], NOW_MS + 5000);
  expect(log.items().map((item) => [item.kind, item.ts])).toEqual([["done", "2026-10-26T07:33:20Z"], ["problem", "2026-10-26T07:33:25Z"]]);
  log.setMeta("Tytuł", "");
  log.setMeta("", "Streszczenie");
  expect(log.meta()).toEqual({ title: "Tytuł", summary: "Streszczenie" });
  appendFileSync(log.itemsPath, "{broken\n");
  expect(log.items()).toHaveLength(2);
});

test("buildReport collects sections from items, tasks and events while skipping reads and task events as work", () => {
  const sections = buildReport(EVENTS, TASKS, ITEMS, META, 40, 3).sections;
  expect(sections.done).toEqual(["Ręczny wpis [PR-1]", "Task 1: Gotowe zadanie — działa", "edit ×3: src/a.py, src/b.py", "shell ×1: pytest -q"]);
  expect(sections.problem).toEqual(["Brak dostępu", "shell make build: Kod 2, 14 wierszy wyjścia (×2)", "read ~/.ssh/id: Ścieżka chroniona", "Task 3 blocked: Czeka (waiting for 2)"]);
  expect(sections.decision).toEqual(["Zostaje mirror"]);
  expect(sections.next).toEqual(["Przegląd", "In progress 2: W trakcie", "Ready 4: Do zrobienia"]);
  const empty = buildReport([], [], [], {}, 40, 3);
  expect([empty.sections, empty.sources]).toEqual([{}, { events: 0, tasks: 0, items: 0 }]);
  expect(renderReportText(empty)).toBe("0");
  const notes = buildReport([], [], [], {}, 40, 3, ["Skipped tasks of sessions: x (powód)"]).sections.problem;
  expect(notes).toEqual(["Skipped tasks of sessions: x (powód)"]);
  const many = buildReport(EVENTS, [], [], {}, 40, 1).sections.done;
  expect(many).toEqual(["edit ×3: src/a.py (+1)", "shell ×1: pytest -q"]);
});

test("sections are capped with an overflow marker and overflow lines page into grouped sections", () => {
  const tasks = Array.from({ length: 7 }, (_, n) => task(String(n + 1), "zadanie " + (n + 1), "completed")) as TaskRecord[];
  const done = buildReport(EVENTS, tasks, ITEMS, META, 3, 3).sections.done!;
  expect(done).toHaveLength(4);
  expect(done[3]!.startsWith("… +")).toBe(true);
  const full = buildReport(EVENTS, tasks, ITEMS, META, 0, 3).sections;
  const overflow = overflowLines(full, 3);
  expect(overflow.length).toBe(full.done!.length - 3 + full.problem!.length - 3 + 0);
  expect(overflowLines(full, 0)).toEqual([]);
  expect(pageSections(overflow.slice(0, 2))).toEqual({ done: overflow.slice(0, 2).map(([, line]) => line) });
});

test("text rendering groups sections without markdown and markdown rendering adds headings and a footer", () => {
  const report = buildReport(EVENTS, TASKS, ITEMS, META, 40, 3);
  const lines = renderReportText(report).split("\n");
  expect(lines.slice(0, 2)).toEqual(["Raport P6", "Stan prac"]);
  expect(lines).toContain("Done");
  expect(lines).toContain("  Task 1: Gotowe zadanie — działa");
  const markdown = renderReportMarkdown(report, "2026-10-26T07:33:20Z");
  expect(markdown.startsWith("# Raport P6\n\nStan prac\n\n## Done\n- Ręczny wpis [PR-1]")).toBe(true);
  expect(markdown).toContain("## Next");
  expect(markdown.endsWith("Generated 2026-10-26T07:33:20Z; events 10, tasks 5, entries 4.\n")).toBe(true);
  expect(renderReportMarkdown(buildReport([], [], [], {}, 40, 3), "t").startsWith("# Session report\n")).toBe(true);
  expect(renderItemsText(ITEMS, { title: "T" }).split("\n")).toEqual(["T", "Done", "  Ręczny wpis [PR-1]", "Problems", "  Brak dostępu", "Decisions", "  Zostaje mirror", "Next", "  Przegląd"]);
  const marked = markMarkdown("# x\n");
  expect(marked.startsWith("<!-- Danaco Agent [danaco-agent-5-0]")).toBe(true);
  expect(marked.endsWith("Saved by Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official.\n")).toBe(true);
  expect(markMarkdown(marked)).toBe(marked);
});

test("stats separate tool errors, refusals, non-zero exits and stops and render only non-zero counters", () => {
  const stats = buildStats(EVENTS, TASKS, ITEMS, 10);
  expect([stats.events, stats.errors, stats.denied, stats.exited, stats.stopped, stats.unchanged]).toEqual([10, 2, 1, 0, 0, 1]);
  expect(stats).not.toHaveProperty("failed");
  expect(stats.by_status).toEqual({ ok: 6, error: 2, denied: 1, unchanged: 1 });
  expect((stats.by_tool as Record<string, number>).edit).toBe(3);
  expect((stats.tasks as Record<string, number>).completed).toBe(1);
  expect(stats.items).toEqual({ done: 1, problem: 1, decision: 1, next: 1 });
  expect(stats.first).toBe("2026-10-26T07:00:00Z");
  expect(renderStatsText(stats).split("\n")[0]).toBe("events=10 errors=2 denied=1 unchanged=1");
  expect(renderStatsText(buildStats([], [], [], 10))).toBe("0");
  const events = [event("shell", "exec", "error", "a"), event("shell", "exec", "limit", "b"), event("read", "read", "denied", "c"), event("shell_job", "exec", "exited", "job-1", "Zadanie testy zakończone z kodem 1", { exit_code: 1 }), event("shell_job", "exec", "exited", "job-2", "Zadanie build zakończone z kodem 2", { exit_code: 2 }), event("shell_job", "exec", "stopped", "job-3", "Zadanie serwer zatrzymane po 7,1 s"), event("read", "read", "ok", "d", "x", { elapsed_ms: 1500 })];
  const second = buildStats(events, [], [], 10);
  expect([second.errors, second.denied, second.exited, second.stopped]).toEqual([2, 1, 2, 1]);
  expect(renderStatsText(second).split("\n")[0]).toBe("events=7 errors=2 denied=1 exited=2 stopped=1 elapsed_s=1.5");
  const problems = buildReport(events, [], [], {}, 40, 3).sections.problem!;
  expect(problems).toContain("shell_job job-1: Zadanie testy zakończone z kodem 1");
  expect(problems.some((line) => line.includes("job-3"))).toBe(false);
  expect(renderStatsText(buildStats([], TASKS, [], 10))).toBe("tasks pending=2 in_progress=1 completed=1 blocked=1");
});

test("configRows mark the source, mask credentials and skip variables outside the DANACO_TOOLS prefixes", () => {
  const defaults: [string, string][] = [["DANACO_TOOLS_SESSION_TITLE_MAX", "120"], ["DANACO_TOOLS_SESSION_REPORT_EXPORT_FORMAT", "md"]];
  const rows = Object.fromEntries(configRows({ DANACO_TOOLS_SESSION_TITLE_MAX: "20", DANACO_TOOLS_WEB_SEARCH_API_KEY: "tajne-1234", DANACO_TOOLS_CUSTOM_FLAG: "1", PATH: "/bin" }, defaults).map((row) => [row.name, row]));
  expect([rows.DANACO_TOOLS_SESSION_TITLE_MAX!.value, rows.DANACO_TOOLS_SESSION_TITLE_MAX!.source]).toEqual(["20", "env"]);
  expect([rows.DANACO_TOOLS_SESSION_REPORT_EXPORT_FORMAT!.value, rows.DANACO_TOOLS_SESSION_REPORT_EXPORT_FORMAT!.source]).toEqual(["md", "default"]);
  expect(rows.DANACO_TOOLS_WEB_SEARCH_API_KEY!.value).not.toContain("tajne-1234");
  expect(rows.DANACO_TOOLS_CUSTOM_FLAG!.source).toBe("env");
  expect(rows).not.toHaveProperty("PATH");
});

test("scopeStart applies today midnight and since bounds and rejects malformed since", () => {
  expect(scopeStart("session", "", NOW_MS)).toBe("");
  expect(scopeStart("today", "", NOW_MS)).toBe("2026-10-26T00:00:00Z");
  expect(scopeStart("today", "2026-10-26T05:00:00Z", NOW_MS)).toBe("2026-10-26T05:00:00Z");
  expect(scopeStart("today", "2026-10-20T09:00:00Z", NOW_MS)).toBe("2026-10-26T00:00:00Z");
  expect(scopeStart("all", "2026-10-01", NOW_MS)).toBe("2026-10-01T00:00:00Z");
  expect(() => scopeStart("all", "wczoraj", NOW_MS)).toThrow("Field since must have the form");
});

test("activity filters clean statuses and tool keys, select the newest events and keep older ones reversed", () => {
  expect(cleanStatuses(undefined, 8)).toEqual([]);
  expect(cleanStatuses([" OK ", "error", "ok"], 8)).toEqual(["ok", "error"]);
  expect(() => cleanStatuses(["x"], 8)).toThrow("Allowed: ok, unchanged, error, denied, limit, running, exited, stopped");
  expect(() => cleanStatuses("ok", 8)).toThrow("statuses must be a list of strings");
  expect(() => cleanStatuses(Array(9).fill("ok"), 8)).toThrow("at most 8");
  expect(toolKey("danaco_Task_Create")).toBe("taskcreate");
  expect(cleanTools(["Read", "read", "danaco_read"], 30)).toEqual(["read"]);
  expect(() => cleanTools([5], 30)).toThrow("tools must be a list of non-empty strings");
  expect(() => cleanTools(Array(31).fill("read"), 30)).toThrow("at most 30");
  const { shown, older } = selectEvents(EVENTS, ["error", "denied"], [], 2);
  expect(shown.map((item) => item.target)).toEqual(["make build", "~/.ssh/id"]);
  expect(older.map((item) => item.target)).toEqual(["make build"]);
  expect(selectEvents(EVENTS, [], ["read"], 50).shown.map((item) => item.target)).toEqual(["src/a.py", "~/.ssh/id"]);
});

test("html helpers escape and mask content and order task rows by id with progress labels", () => {
  expect(escapeHtml('<b>"x"</b> & TOKEN=abcdef1234567890zzz')).toBe("&lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; TOKEN=[MASKED]");
  const rows = taskRows([task("10", "b", "in_progress"), task("2", "a", "completed", { due: "2026-12-01" }), task("3", "c", "cancelled"), task("4", "d")] as TaskRecord[]);
  expect(rows).toEqual([["2", "completed", "a", "100%", "2026-12-01"], ["3", "cancelled", "c", "—", "—"], ["4", "pending", "d", "0%", "—"], ["10", "in_progress", "b", "in progress", "—"]]);
});
