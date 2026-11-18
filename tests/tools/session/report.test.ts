// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Report: akcje, zapis plików, kursory, uprawnienia i przełącznik.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../../../src/tools/tool.ts";
import type { ToolResult } from "../../../src/tools/tool.ts";
import { REPORT_TOOL, runReport } from "../../../src/tools/session/report.ts";
import { fixture, record, task, writeTasks } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Oznaczenie pliku raportu zapisywane w pierwszym wierszu i w stopce. */
const MARK = "Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official";
/** Środowisko testowe bieżącego testu. */
let env: Fixture;
beforeEach(() => {
  env = fixture();
});
afterEach(() => env.cleanup());

/** Wywołuje narzędzie Report w kontekście środowiska testowego. */
async function report(input: Record<string, unknown>): Promise<ToolResult> {
  return runReport(input, env.ctx);
}
/** Zwraca tekst wyniku narzędzia. */
async function text(input: Record<string, unknown>): Promise<string> {
  return (await report(input)).text ?? "";
}
/** Zwraca dane strukturalne wyniku narzędzia. */
async function data<T = Record<string, unknown>>(input: Record<string, unknown>): Promise<T> {
  return (await report(input)).data as T;
}
/** Zwraca błąd narzędzia zgłoszony przez wywołanie. */
async function failure(input: Record<string, unknown>): Promise<ToolError> {
  try {
    await report(input);
  } catch (error) {
    return error as ToolError;
  }
  throw new Error("expected a ToolError");
}
/** Zapisuje zdarzenia dziennika sesji i zwraca ich wiersze. */
function seed(): string[] {
  const seeded: [string, string, string, string, string][] = [
    ["read", "read", "ok", "src/a.py", "Odczytano 3 wiersze"], ["read", "read", "ok", "src/b.py", "Odczytano 5 wierszy"], ["shell", "exec", "ok", "pytest -q", "Kod 0, 4 wiersze wyjścia"],
    ["read", "read", "denied", "~/.ssh/id", "Ścieżka chroniona"], ["shell", "exec", "error", "make build", "Kod 2, 14 wierszy wyjścia"], ["shell_job", "exec", "exited", "job-1", "Zadanie testy zakończone z kodem 1"],
  ];
  seeded.forEach(([tool, kind, status, target, digest], index) => record(env.sessionDir, { tool, kind, status, target, digest, ...(status === "exited" ? { exit_code: 1 } : {}) }, index + 1, env.clock.now() + index * 1000));
  return readFileSync(join(env.sessionDir, "activity.md"), "utf8").split("\n").slice(1).filter((line) => line !== "");
}
/** Ścieżka pliku w katalogu raportów sesji. */
const reportsPath = (name: string): string => join(env.sessionDir, "reports", name);

test("add appends entries with meta, show groups them and malformed add input is invalid_argument", async () => {
  const added = await report({ action: "add", title: "Raport P6", summary: "Stan prac", items: [{ kind: "done", text: "Dodano serwer" }, { kind: "decision", text: "Zostaje mirror", ref: "D-6" }] });
  expect(added.text).toBe("OK 2");
  expect((added.data as { added: number; total: number }).added).toBe(2);
  expect(env.permissions).toEqual([{ tool: "Report", target: "add" }]);
  expect((await text({ action: "show" })).split("\n")).toEqual(["Raport P6", "Stan prac", "Done", "  Dodano serwer", "Decisions", "  Zostaje mirror [D-6]"]);
  expect((await failure({ action: "add", items: [{ kind: "x", text: "y" }] })).code).toBe("invalid_argument");
  expect((await failure({ action: "add" })).code).toBe("invalid_argument");
  expect((await failure({ action: "add", title: "x".repeat(121), items: [{ kind: "done", text: "a" }] })).code).toBe("invalid_argument");
  expect(await text({ action: "add", items: [{ kind: "next", text: "N" }] })).toBe("OK 1");
  expect((await data<{ total: number }>({ action: "show" })).total).toBe(3);
  expect(await text({ action: "show", since: "2999-01-01" })).toBe("Raport P6\nStan prac");
});

test("missing and unknown action, scope, cursor and action-bound fields give the original argument messages", async () => {
  expect((await failure({})).message).toBe("Field action accepts only the values: add, show, render, stats, config; received \"\".");
  expect((await failure({ action: "x" })).message).toContain("activity, export");
  expect((await failure({ action: "show", scope: "week" })).code).toBe("invalid_argument");
  for (const [input, field] of [[{ action: "show", limit: 3 }, "limit"], [{ action: "render", statuses: ["ok"] }, "statuses"], [{ action: "stats", tools: ["read"] }, "tools"]] as [Record<string, unknown>, string][])
    expect((await failure(input)).message).toBe("Argument error: " + field + " applies to action=activity.");
  expect((await failure({ action: "show", export_format: "md" })).message).toBe("Argument error: export_format applies to action=export.");
  expect((await failure({ action: "show", cursor: "a.0" })).message).toBe("Field cursor applies only to action=render.");
  expect((await failure({ action: "stats", cursor: "nieistniejacy.0" })).code).toBe("invalid_argument");
  expect((await failure({ action: "render", cursor: "nieistniejacy.0" })).code).toBe("cursor_expired");
  expect((await failure({ action: "activity", cursor: "nieistniejacy.0" })).code).toBe("cursor_expired");
  expect((await failure({ action: "stats", since: "wczoraj" })).code).toBe("invalid_argument");
  for (const input of [{ limit: 0 }, { limit: 501 }, { limit: "x" }, { statuses: Array(9).fill("ok") }, { tools: Array(31).fill("read") }, { tools: [5] }, { statuses: "ok" }, { statuses: ["x"] }])
    expect((await failure({ action: "activity", ...input })).message.startsWith("Argument error: ")).toBe(true);
  expect((await failure({ action: "activity", statuses: ["x"] })).message).toContain("ok, unchanged, error, denied, limit, running, exited, stopped");
  expect((await failure({ action: "export", export_format: "pdf" })).message.startsWith("Argument error: export_format accepts only")).toBe(true);
});

test("render composes the report from activity, tasks and items, writes report.md with the mark and links it", async () => {
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "Napisz testy", "completed", { done_summary: "testy zielone" }), "2": task("2", "Wdrożenie", "pending", { blockedBy: ["1"] }) });
  record(env.sessionDir, { tool: "TaskGet", kind: "task", status: "error", target: "99", digest: "Nie ma zadań: 99." }, 1);
  await report({ action: "add", items: [{ kind: "decision", text: "Zostaje mirror" }] });
  const result = await report({ action: "render" });
  const lines = result.text!.split("\n");
  expect(lines[0]).toBe("Done");
  expect(lines).toContain("  Task 1: Napisz testy — testy zielone");
  expect(lines).toContain("  TaskGet 99: Nie ma zadań: 99.");
  expect(lines).toContain("  Ready 2: Wdrożenie");
  expect(lines).toContain("  Zostaje mirror");
  const payload = result.data as { sources: { tasks: number }; report_file: string; links: { path: string }[]; digest: string; next_cursor?: string };
  expect(payload.sources.tasks).toBe(2);
  expect(payload.report_file).toBe(reportsPath("report.md"));
  expect(payload.digest).toBe("Report: 4 items");
  expect(payload.next_cursor).toBeUndefined();
  const file = readFileSync(payload.report_file, "utf8");
  expect(file.split("\n")[0]).toBe("<!-- " + MARK + " -->");
  expect(file.split("\n")[1]).toBe("# Session report");
  expect(file.endsWith("Saved by " + MARK + ".\n")).toBe(true);
  expect(payload.links.map((link) => link.path)).toEqual([reportsPath("report.md")]);
  expect(env.permissions.map((request) => request.target)).toEqual(["add", "render"]);
  expect((await text({ action: "render", format: "markdown" })).startsWith("# Session report")).toBe(true);
  expect((await data<{ links: unknown[] }>({ action: "show" })).links).toHaveLength(1);
  expect((await data<{ links: unknown[] }>({ action: "add", items: [{ kind: "done", text: "B" }] })).links).toHaveLength(1);
  expect(result.view.root.kind).toBe("panel");
  expect(result.view.root.children![0]!.kind).toBe("markdown");
});

test("render without autosave or outside session scope does not write and a write failure gives a warn line", async () => {
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "Zadanie") });
  env.vars.DANACO_TOOLS_SESSION_REPORT_AUTOSAVE = "0";
  expect(await data({ action: "render" })).not.toHaveProperty("report_file");
  expect(existsSync(reportsPath("report.md"))).toBe(false);
  expect(env.permissions).toEqual([]);
  expect(await data({ action: "render", scope: "all" })).not.toHaveProperty("report_file");
  delete env.vars.DANACO_TOOLS_SESSION_REPORT_AUTOSAVE;
  mkdirSync(reportsPath("report.md"), { recursive: true });
  const result = await report({ action: "render" });
  expect(result.text!.split("\n").some((line) => line.startsWith("warn: report was not written: "))).toBe(true);
  expect(result.data).not.toHaveProperty("report_file");
});

test("render copies report.md into the session directory only when it exists and is not another session", async () => {
  const target = join(env.root, "danaco-session");
  mkdirSync(target);
  env.vars.DANACO_SESSION = target;
  const payload = await data<{ report_file: string }>({ action: "render" });
  expect(readFileSync(join(target, "report.md"), "utf8")).toBe(readFileSync(payload.report_file, "utf8"));
  env.vars.DANACO_SESSION = join(env.root, "missing-dir");
  await report({ action: "render" });
  expect(existsSync(join(env.root, "missing-dir"))).toBe(false);
  const foreign = join(env.root, "2026-11-18-deadbeef");
  mkdirSync(foreign);
  env.vars.DANACO_SESSION = foreign;
  await report({ action: "render" });
  expect(existsSync(join(foreign, "report.md"))).toBe(false);
  rmSync(join(target, "report.md"));
  mkdirSync(join(target, "report.md", "x"), { recursive: true });
  env.vars.DANACO_SESSION = target;
  const warned = await report({ action: "render" });
  expect(warned.text!.split("\n").some((line) => line.startsWith("warn: report copy was not written"))).toBe(true);
  expect(existsSync(reportsPath("report.md"))).toBe(true);
  env.vars.DANACO_TOOLS_SESSION_COPY_DIR = join(env.root, "copy-dir");
  mkdirSync(join(env.root, "copy-dir"));
  await report({ action: "export", export_format: "md" });
  expect(existsSync(join(env.root, "copy-dir", "report.md"))).toBe(true);
});

test("render pages lines above the section limit with a cursor and rejects cursors from other actions", async () => {
  await report({ action: "add", items: [1, 2, 3, 4, 5].map((n) => ({ kind: "done", text: "a" + n })) });
  env.vars.DANACO_TOOLS_SESSION_REPORT_MAX_LINES = "2";
  const first = await report({ action: "render" });
  expect(first.text!.split("\n").slice(0, 4)).toEqual(["Done", "  a1", "  a2", "  … +3"]);
  const cursor = (first.data as { next_cursor: string }).next_cursor;
  const second = await report({ action: "render", cursor });
  expect(second.text).toBe("Done\n  a3\n  a4");
  const third = await report({ action: "render", cursor: (second.data as { next_cursor: string }).next_cursor });
  expect(third.text).toBe("Done\n  a5");
  expect(third.data).not.toHaveProperty("next_cursor");
  expect((third.data as { total: number }).total).toBe(3);
  expect((await failure({ action: "activity", cursor })).message).toBe("Cursor comes from a report action other than activity.");
  env.clock.advance(301_000);
  expect((await failure({ action: "render", cursor })).code).toBe("cursor_expired");
});

test("render of sixty lines marks the cut after forty and the second page holds the rest", async () => {
  await report({ action: "add", items: Array.from({ length: 50 }, (_, n) => ({ kind: "done", text: "pozycja " + (n + 1) })) });
  await report({ action: "add", items: Array.from({ length: 10 }, (_, n) => ({ kind: "done", text: "pozycja " + (n + 51) })) });
  const first = await report({ action: "render" });
  const lines = first.text!.split("\n");
  expect(lines[0]).toBe("Done");
  expect(lines[41]).toBe("  … +20");
  const second = await report({ action: "render", cursor: (first.data as { next_cursor: string }).next_cursor });
  expect(second.text!.split("\n")).toEqual(["Done", ...Array.from({ length: 20 }, (_, n) => "  pozycja " + (n + 41))]);
  expect(second.data).not.toHaveProperty("next_cursor");
});

test("unreadable or broken task files of other sessions are skipped with one note in render and stats", async () => {
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "w tej sesji") });
  mkdirSync(join(env.root, "results", "other-session"));
  writeFileSync(join(env.tasksDir, "other-session.json"), "{broken");
  for (const action of ["render", "stats"]) {
    const lines = (await text({ action, scope: "all" })).split("\n");
    const skipped = lines.filter((line) => line.includes("Skipped tasks of sessions"));
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toContain("other-session (Task state file contains invalid JSON");
  }
  expect(await text({ action: "render", scope: "all" })).toContain("Ready 1: w tej sesji");
  expect((await data<{ stats: { notes: string[] } }>({ action: "stats", scope: "all" })).stats.notes).toHaveLength(1);
});

test("scopes cover other sessions and since bounds, while session scope stays local", async () => {
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "w tej sesji") });
  const other = join(env.root, "results", "druga");
  mkdirSync(other);
  writeTasks(env.tasksDir, "druga", { "1": task("1", "w drugiej sesji", "completed") });
  record(env.sessionDir, { tool: "TaskCreate", kind: "task" }, 1);
  record(other, { tool: "TaskCreate", kind: "task" }, 1);
  record(other, { tool: "TaskUpdate", kind: "task" }, 2);
  expect(await text({ action: "render" })).not.toContain("w drugiej");
  expect(await text({ action: "render", scope: "all" })).toContain("Task 1: w drugiej sesji");
  expect((await data<{ stats: { events: number } }>({ action: "stats", scope: "all" })).stats.events).toBe(3);
  expect((await data<{ stats: { events: number } }>({ action: "stats" })).stats.events).toBe(1);
  expect(await text({ action: "stats", scope: "all", since: "2999-01-01" })).toBe("0");
  expect((await text({ action: "stats", scope: "today" })).startsWith("events=3")).toBe(true);
  const statsText = await text({ action: "stats" });
  expect(statsText).toContain("tools TaskCreate=1");
  expect(statsText).toContain("tasks pending=1");
});

test("stats data and text reflect real calls and the config action lists effective values with sources", async () => {
  record(env.sessionDir, { tool: "TaskGet", kind: "task", status: "error" }, 1);
  record(env.sessionDir, { tool: "TaskGet", kind: "task" }, 2);
  record(env.sessionDir, { tool: "TaskCreate", kind: "task" }, 3);
  const stats = await data<{ stats: { by_status: Record<string, number> }; etag: string }>({ action: "stats" });
  expect(stats.stats.by_status).toEqual({ ok: 2, error: 1 });
  expect((await text({ action: "stats" })).startsWith("events=3 errors=1")).toBe(true);
  expect(await text({ action: "stats", unchanged_since: stats.etag })).toBe("= " + stats.etag);
  env.vars.DANACO_TOOLS_SESSION_TITLE_MAX = "12";
  const rows = Object.fromEntries((await text({ action: "config" })).split("\n").map((line) => [line.split("\t")[0], line.split("\t").slice(1)]));
  expect(rows.DANACO_TOOLS_SESSION_TITLE_MAX).toEqual(["12", "env"]);
  expect(rows.DANACO_TOOLS_SESSION_REPORT_AUTOSAVE).toEqual(["1", "default"]);
  expect(rows.DANACO_TOOLS_SESSION_TASKS_DIR![1]).toBe("env");
  expect(rows.DANACO_CODE_CLI_TOOLS_SESSION).toEqual(["1", "default"]);
  expect((await report({ action: "config" })).view.root.kind).toBe("table");
});

test("activity lists events in activity.md format with status and tool filters, limit header and json fields", async () => {
  const rows = seed();
  expect(rows).toHaveLength(6);
  expect((await text({ action: "activity" })).split("\n")).toEqual(rows);
  expect((await text({ action: "activity", statuses: ["denied", "error"] })).split("\n")).toEqual(["activity: 2 of 6 events", rows[3]!, rows[4]!]);
  const short = await data<{ events: { target: string }[] }>({ action: "activity", tools: ["read"] });
  expect(short.events).toEqual((await data<{ events: { target: string }[] }>({ action: "activity", tools: ["Read"] })).events);
  expect(short.events.map((event) => event.target)).toEqual(["src/a.py", "src/b.py", "~/.ssh/id"]);
  expect((await text({ action: "activity", limit: 2 })).split("\n")).toEqual(["activity: 2 of 6 events", rows[4]!, rows[5]!]);
  const exited = await data<{ total: number; returned: number; events: Record<string, unknown>[] }>({ action: "activity", statuses: ["exited"], format: "json" });
  expect([exited.total, exited.returned]).toEqual([6, 1]);
  expect([exited.events[0]!.tool, exited.events[0]!.status, exited.events[0]!.exit_code, exited.events[0]!.target]).toEqual(["shell_job", "exited", 1, "job-1"]);
  expect(exited.events[0]).toHaveProperty("seq");
  expect(await text({ action: "activity", since: "2999-01-01" })).toBe("0");
  const view = (await report({ action: "activity" })).view.root;
  expect(view.kind).toBe("timeline");
});

test("activity pages older events through the cursor and masks credentials in text and data", async () => {
  const rows = seed();
  const first = await report({ action: "activity", limit: 4 });
  expect(first.text!.split("\n")).toEqual(["activity: 4 of 6 events", ...rows.slice(2)]);
  const cursor = (first.data as { next_cursor: string }).next_cursor;
  const second = await report({ action: "activity", limit: 4, cursor });
  expect(second.text!.split("\n")).toEqual(["activity: 2 of 6 events", ...rows.slice(0, 2)]);
  expect(second.data).not.toHaveProperty("next_cursor");
  expect((await failure({ action: "render", cursor })).message).toBe("Cursor comes from action=activity.");
  record(env.sessionDir, { tool: "shell_job", kind: "exec", status: "exited", exit_code: 1, target: "job-2", digest: "Zadanie TOKEN=abcdef1234567890zzz zakończone" }, 7);
  const masked = await report({ action: "activity", statuses: ["exited"] });
  expect(masked.text).not.toContain("abcdef1234567890zzz");
  expect(JSON.stringify(masked.data)).not.toContain("abcdef1234567890zzz");
});

test("export writes markdown, html and json files, links them and honors the format variable", async () => {
  seed();
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "Napisz <b>testy</b>") });
  await report({ action: "add", title: "Raport <P>", summary: "Stan & prace", items: [{ kind: "done", text: "Wpis <i>ręczny</i>" }] });
  const markdown = await report({ action: "export" });
  const path = reportsPath("report.md");
  expect(markdown.text).toBe("OK export " + path + " (" + statSync(path).size + " B)");
  expect((markdown.data as { links: { path: string }[] }).links.map((link) => link.path)).toEqual([path]);
  expect(readFileSync(path, "utf8")).toContain("Ready 1: Napisz <b>testy</b>");
  expect(env.permissions.map((request) => request.target)).toEqual(["add", "export"]);
  const html = await report({ action: "export", export_format: "html" });
  const htmlText = readFileSync(reportsPath("report.html"), "utf8");
  expect(htmlText.startsWith("<!DOCTYPE html>")).toBe(true);
  for (const needle of ['<meta charset="utf-8">', "Napisz &lt;b&gt;testy&lt;/b&gt;", "Wpis &lt;i&gt;ręczny&lt;/i&gt;", "Raport &lt;P&gt;", "Stan &amp; prace", "<h2>Tasks</h2>", "<h2>Recent events</h2>", "src/a.py", "Generated", "sess-session", "<h2>Done</h2>", "<h2>Problems</h2>", "<h2>Decisions</h2>", "<h2>Next</h2>"]) expect(htmlText).toContain(needle);
  for (const forbidden of ["<script", "http://", "https://", "<b>testy</b>", "<link", "<img"]) expect(htmlText).not.toContain(forbidden);
  expect((html.data as { links: { uri: string; mimeType: string }[] }).links[0]!.mimeType).toBe("text/html");
  const json = await report({ action: "export", export_format: "json" });
  const document = JSON.parse(readFileSync(reportsPath("report.json"), "utf8")) as Record<string, unknown>;
  expect(document.ok).toBe(true);
  expect(document).toHaveProperty("sections");
  expect((document.sources as { tasks: number }).tasks).toBe(1);
  expect(document.session).toBe("sess-session");
  expect((json.data as { export_bytes: number; export_format: string }).export_bytes).toBe(statSync(reportsPath("report.json")).size);
  env.vars.DANACO_TOOLS_SESSION_REPORT_EXPORT_FORMAT = "json";
  expect((await text({ action: "export" })).startsWith("OK export " + reportsPath("report.json"))).toBe(true);
  env.vars.DANACO_TOOLS_SESSION_REPORT_EXPORT_FORMAT = "pdf";
  expect((await text({ action: "export" })).startsWith("OK export " + reportsPath("report.md"))).toBe(true);
});

test("export failure is an internal error and credentials never reach report files", async () => {
  mkdirSync(reportsPath("report.md"), { recursive: true });
  const error = await failure({ action: "export", export_format: "md" });
  expect(error.code).toBe("internal");
  expect(error.message.startsWith("Report export was not written: ")).toBe(true);
  const secret = "abcdef1234567890zzz";
  await report({ action: "add", items: [{ kind: "done", text: "Wdrożono z TOKEN=" + secret }] });
  expect(JSON.stringify(await report({ action: "render" }))).not.toContain(secret);
  for (const format of ["json", "html"]) {
    await report({ action: "export", export_format: format });
    expect(readFileSync(reportsPath("report." + format), "utf8")).not.toContain(secret);
  }
  expect(readFileSync(reportsPath("items.jsonl"), "utf8")).not.toContain(secret);
});

test("permission denial or an unresolved ask blocks write actions with the permission code", async () => {
  env.decision = { behavior: "deny", reason: "policy" };
  const denied = await failure({ action: "add", items: [{ kind: "done", text: "x" }] });
  expect(denied.code).toBe("permission");
  expect(denied.message).toContain("policy");
  expect(existsSync(reportsPath("items.jsonl"))).toBe(false);
  env.decision = { behavior: "ask" };
  expect((await failure({ action: "export" })).code).toBe("permission");
  expect((await failure({ action: "render" })).code).toBe("permission");
  expect(await text({ action: "stats" })).toBe("0");
});

test("the report switch gives the disabled code and the tool definition matches the original contract", async () => {
  env.vars.DANACO_TOOLS_SESSION_REPORT_ENABLED = "0";
  expect((await failure({ action: "show" })).code).toBe("disabled");
  delete env.vars.DANACO_TOOLS_SESSION_REPORT_ENABLED;
  expect(REPORT_TOOL.inputSchema.required).toEqual(["action"]);
  expect(REPORT_TOOL.inputSchema.properties.action!.enum).toEqual(["add", "show", "render", "stats", "config", "activity", "export"]);
  expect(REPORT_TOOL.sideEffects).toBe("write");
  expect(REPORT_TOOL.annotations?.readOnlyHint).toBe(false);
  const etag = (await data<{ etag: string }>({ action: "show" })).etag;
  expect(await text({ action: "show", unchanged_since: etag })).toBe("= " + etag);
  const render = await data<{ etag: string }>({ action: "render" });
  expect(await text({ action: "render", unchanged_since: render.etag })).toBe("= " + render.etag);
});
