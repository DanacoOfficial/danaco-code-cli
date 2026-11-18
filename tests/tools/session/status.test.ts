// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy narzędzia Status: układy pulpitu, sekcje, pola, etag i przełącznik.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError, ToolRegistry } from "../../../src/tools/tool.ts";
import type { ToolResult } from "../../../src/tools/tool.ts";
import { clip, epoch } from "../../../src/tools/session/activity.ts";
import { SESSION_TOOLS, registerSession } from "../../../src/tools/session/index.ts";
import { STATUS_TOOL, aliasFields, parseSections, runStatus } from "../../../src/tools/session/status.ts";
import { SECTIONS, fingerprint, renderCompact, renderCounters, renderMarkdown, renderQuiet, renderText } from "../../../src/tools/session/status-render.ts";
import { fixture, record, task, writeTasks } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

/** Opcje renderowania pulpitu z wartościami domyślnymi pierwowzoru. */
const OPTIONS = { progressMax: 80, jobsFinishedShown: 5 };
/** Wiersz zadań pustej sesji. */
const EMPTY_TASKS = "Tasks: 0 open (0 in progress, 0 blocked, 0 ready) · 0 closed";
/** Obiekt pulpitu z wypełnionymi wszystkimi sekcjami. */
const SUMMARY = {
  schema_version: 1, generated_at: "2026-11-05T10:00:00Z", session: "s", account: "a", server: "x",
  counters: { calls: 9, ok: 5, error: 1, denied: 2, limit: 0, exited: 1, masked: 1, truncated: 0, partial: false },
  running: [], tasks: { open: 4, in_progress: 1, blocked: 1, ready: 2, done: 3, overdue: 2 },
  jobs: [
    { id: "job-1", label: "testy", state: "running", since: "2026-11-05T09:58:00Z", exit_code: null, progress_pct: 40, last_progress: "x".repeat(120) },
    { id: "job-2", label: "", state: "failed", since: "2026-11-05T09:50:01Z", exit_code: 3, progress_pct: null, last_progress: "" },
    { id: "job-3", label: "", state: "done", since: "2026-11-05T09:40:00Z", exit_code: 0, progress_pct: null, last_progress: "" },
  ],
  agents: [
    { number: 2, state: "working", type: "agent", model: "m", started_at: "2026-11-05T09:00:00Z", cost_usd: 1.234, turns: 3, last_step: "" },
    { number: 1, state: "finished", type: "agent", model: "m", started_at: "2026-11-05T08:00:00Z", cost_usd: 0, turns: 1, last_step: "" },
  ],
  last_events: ["10:00:00Z OK         read          a.txt — x", "10:00:01Z ERROR      shell         ls — y"],
  results_dir: "/r/s", results: { files: 2, reports: 1, overflow: 3 }, warnings: ["guard_source=fallback", "results truncated: 1"],
};
/** Chwila odniesienia dla czasów trwania w testach renderowania. */
const NOW = epoch("2026-11-05T10:00:00Z")!;

/** Środowisko testowe bieżącego testu. */
let env: Fixture;
beforeEach(() => {
  env = fixture();
});
afterEach(() => env.cleanup());

/** Wywołuje narzędzie Status w kontekście środowiska testowego. */
async function status(input: Record<string, unknown> = {}): Promise<ToolResult> {
  return runStatus(input, env.ctx);
}
/** Zwraca tekst wyniku narzędzia. */
async function text(input: Record<string, unknown> = {}): Promise<string> {
  return (await status(input)).text ?? "";
}
/** Zwraca błąd narzędzia zgłoszony przez wywołanie. */
async function failure(input: Record<string, unknown>): Promise<ToolError> {
  try {
    await status(input);
  } catch (error) {
    return error as ToolError;
  }
  throw new Error("expected a ToolError");
}

test("text layout renders every section with jobs, agents, activity, results and warnings in fixed order", () => {
  expect(renderText(SUMMARY, undefined, NOW, OPTIONS).split("\n")).toEqual([
    "Tasks: 4 open (1 in progress, 1 blocked, 2 ready) · 3 closed · overdue: 2",
    "Jobs: job-1 RUNNING 00:02:00 · 40 % · testy · progress: " + clip("x".repeat(120), 80) + " · job-2 EXIT 3 (09:50:01Z) · job-3 OK",
    "Agents: 1 working — 2 agent m 01:00:00 1.23 USD · 1 finished",
    "Recent (2):", SUMMARY.last_events[0]!, SUMMARY.last_events[1]!,
    "Results: /r/s (files: 2, reports: 1, overflow: 3)",
    "Warnings: guard_source=fallback · results truncated: 1",
  ]);
});

test("empty sections render as none, warnings vanish when empty and a subset keeps dashboard order", () => {
  const empty = { ...SUMMARY, jobs: [], agents: [], warnings: [], last_events: [] };
  expect(renderText(empty, ["jobs", "agents", "activity", "warnings"], NOW, OPTIONS)).toBe("Jobs: none\nAgents: none\nRecent (0):");
  expect(renderText(SUMMARY, ["results"], NOW, OPTIONS)).toBe("Results: /r/s (files: 2, reports: 1, overflow: 3)");
  expect(renderText(empty, ["warnings"], NOW, OPTIONS)).toBe("Warnings: none");
  expect(renderText(SUMMARY, ["results", "tasks"], NOW, OPTIONS).split("\n")[0]!.startsWith("Tasks: ")).toBe(true);
});

test("jobs line shows at most five finished jobs, unknown states uppercase, lost label and hidden count", () => {
  const jobs = Array.from({ length: 7 }, (_, n) => ({ id: "job-" + (n + 1), state: n === 0 ? "lost" : n === 1 ? "weird" : "done" }));
  const line = renderText({ jobs }, ["jobs"], NOW, OPTIONS);
  expect(line.startsWith("Jobs: job-3 OK")).toBe(true);
  expect(line.endsWith("· … +2")).toBe(true);
  expect(renderText({ jobs: [{ id: "j", state: "lost" }, { id: "k", state: "weird" }, { id: "l", state: "running", since: "brak" }] }, ["jobs"], NOW, OPTIONS)).toBe("Jobs: l RUNNING --:--:-- · j LOST · k WEIRD");
});

test("quiet, counters, compact and markdown layouts match the original and tolerate a sparse object", () => {
  expect(renderQuiet(SUMMARY)).toBe("OK tasks 4/3 · jobs 1 · agents 1 · denied 2 · errors 1");
  expect(renderCounters(SUMMARY)).toBe("Counters: calls 9, ok 5, errors 1, denied 2, limits 0, exits 1, masked 1, truncated 0");
  expect(renderCompact(SUMMARY, undefined).split("\n").slice(0, 2)).toEqual([renderQuiet(SUMMARY), "Recent (2):"]);
  expect(renderCompact(SUMMARY, ["tasks"])).toBe(renderQuiet(SUMMARY));
  const markdown = renderMarkdown(SUMMARY, undefined, NOW, OPTIONS);
  const blocks = markdown.split("\n\n");
  expect(blocks.map((block) => block.split("\n")[0])).toEqual(["### Tasks", "### Jobs", "### Agents", "### Recent (2)", "### Results", "### Warnings"]);
  expect(blocks[0]).toContain("- open: 4 (in progress 1, blocked 1, ready 2)");
  expect(blocks[0]).toContain("- overdue: 2");
  expect(blocks[1]).toContain("- job-2 EXIT 3 (09:50:01Z)");
  expect(blocks[2]).toContain("- 2 agent m 01:00:00 1.23 USD");
  expect(renderMarkdown(SUMMARY, ["warnings"], NOW, OPTIONS).split("\n").slice(1)).toEqual(["- guard_source=fallback", "- results truncated: 1"]);
  expect(renderMarkdown({ ...SUMMARY, warnings: [] }, ["warnings"], NOW, OPTIONS)).toBe("### Warnings\n- none");
  expect(renderMarkdown({ ...SUMMARY, jobs: [], agents: [] }, ["jobs", "agents"], NOW, OPTIONS)).toBe("### Jobs\n- none\n\n### Agents\n- none");
  expect(renderText({}, undefined, NOW, OPTIONS).startsWith(EMPTY_TASKS)).toBe(true);
  expect(renderQuiet({})).toBe("OK tasks 0/0 · jobs 0 · agents 0 · denied 0 · errors 0");
  expect(renderMarkdown({}, undefined, NOW, OPTIONS)).toContain("### Tasks");
});

test("fingerprint ignores generated_at, own Status rows and call counters but reacts to error counters", () => {
  const own = "10:00:02Z OK         Status        pulpit — dashboard: tasks 4, jobs 1, agents 1 [3 ms]";
  const rows = [...SUMMARY.last_events, own];
  const base = fingerprint(SUMMARY, rows, SECTIONS, 10);
  const shifted = { ...SUMMARY, generated_at: "2030-01-01T00:00:00Z", counters: { ...SUMMARY.counters, calls: 99, ok: 50, unchanged: 4 } };
  expect(fingerprint(shifted, [...rows, own], SECTIONS, 10)).toEqual(base);
  expect(base.last_events).toEqual(SUMMARY.last_events);
  expect(fingerprint({ ...SUMMARY, counters: { ...SUMMARY.counters, error: 2 } }, rows, SECTIONS, 10)).not.toEqual(base);
  expect(fingerprint(SUMMARY, rows, ["tasks"], 10)).not.toHaveProperty("last_events");
});

test("parseSections merges duplicates, keeps dashboard order and rejects unknown or malformed values", () => {
  expect(parseSections(undefined)).toEqual([...SECTIONS]);
  expect(parseSections([])).toEqual([...SECTIONS]);
  expect(parseSections(["results", "tasks", "tasks"])).toEqual(["tasks", "results"]);
  for (const bad of [["x"], "tasks", [1], Array(7).fill("tasks")]) expect(() => parseSections(bad)).toThrow("sections: allowed tasks, jobs, agents, activity, results, warnings");
  expect(aliasFields(["activity.0", "results", "tasks"])).toEqual(["last_events.0", "results", "results_dir", "tasks"]);
});

test("an empty session yields the empty layout with results directory and no warnings line", async () => {
  const lines = (await text()).split("\n");
  expect(lines.slice(0, 4)).toEqual([EMPTY_TASKS, "Jobs: none", "Agents: none", "Recent (0):"]);
  expect(lines[4]).toBe("Results: " + env.sessionDir + " (files: 0, reports: 0, overflow: 0)");
  expect(lines).toHaveLength(5);
});

test("a populated session counts tasks, jobs, agents and recent rows and narrows by sections and activity_lines", async () => {
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "pierwsze"), "2": task("2", "drugie", "blocked"), "3": task("3", "stare", "pending", { due: "2000-01-01" }) });
  writeFileSync(join(env.sessionDir, "jobs.json"), JSON.stringify([{ id: "job-1", state: "running", since: "2026-10-26T07:33:10Z", label: "pauza" }]));
  writeFileSync(join(env.sessionDir, "agents.json"), JSON.stringify([{ number: 2, state: "working", type: "agent", model: "m1", started_at: "2026-10-26T07:00:00Z", cost_usd: 0.5 }, { number: 1, state: "finished" }]));
  for (let n = 1; n <= 3; n++) record(env.sessionDir, { tool: "Read", target: "a" + n }, n);
  const lines = (await text()).split("\n");
  expect(lines[0]).toBe("Tasks: 3 open (0 in progress, 1 blocked, 2 ready) · 0 closed · overdue: 1");
  expect(lines[1]).toBe("Jobs: job-1 RUNNING 00:00:10 · pauza");
  expect(lines[2]).toBe("Agents: 1 working — 2 agent m1 00:33:20 0.50 USD · 1 finished");
  expect(lines[3]).toBe("Recent (3):");
  expect(lines.slice(4, 7).every((line) => /^\d\d:\d\d:\d\dZ /.test(line))).toBe(true);
  expect(lines[8]).toBe("Warnings: tasks overdue: 1");
  expect(await text({ sections: ["jobs"] })).toBe("Jobs: job-1 RUNNING 00:00:10 · pauza");
  expect((await text({ sections: ["activity"], activity_lines: 1 })).split("\n")).toHaveLength(2);
  expect(await text({ sections: ["activity"], activity_lines: 0 })).toBe("Recent (0):");
  expect(await text({ sections: ["activity"], activity_lines: "2" })).toContain("Recent (2):");
  expect(await text({ verbosity: "quiet" })).toBe("OK tasks 3/0 · jobs 1 · agents 1 · denied 0 · errors 0");
  const verbose = (await text({ verbosity: "verbose" })).split("\n");
  expect(verbose[verbose.length - 1]).toMatch(/^Counters: calls 3, ok 3, errors 0, denied 0, limits 0, exits 0, masked 0, truncated 0$/);
  expect((await text({ format: "markdown" })).startsWith("### Tasks\n- open: 3")).toBe(true);
  const compact = (await text({ format: "compact" })).split("\n");
  expect(compact[0]).toBe("OK tasks 3/0 · jobs 1 · agents 1 · denied 0 · errors 0");
  expect(compact[1]).toBe("Recent (3):");
  expect((await text({ format: "compact", sections: ["tasks"] }))).toBe(compact[0]!);
});

test("argument errors carry the invalid_argument code and the argument error prefix", async () => {
  for (const input of [{ sections: ["x"] }, { sections: "tasks" }, { sections: [1] }, { sections: Array(7).fill("tasks") }, { activity_lines: 51 }, { activity_lines: -1 }, { activity_lines: "dużo" }, { activity_lines: true }, { fields: ["nieistniejace"] }]) {
    const error = await failure(input);
    expect(error.code).toBe("invalid_argument");
  }
  expect((await failure({ sections: ["x"] })).message).toBe("Argument error: sections: allowed tasks, jobs, agents, activity, results, warnings");
  expect((await failure({ activity_lines: 51 })).message).toContain("Argument error: ");
});

test("etag stays stable across own calls, changes with visible state and unchanged_since returns the equals line", async () => {
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "pierwsze") });
  const first = await status();
  const etag = (first.data as { etag: string }).etag;
  expect(etag).toHaveLength(12);
  record(env.sessionDir, { tool: "Status", kind: "report", target: "pulpit" }, 1);
  const unchanged = await status({ unchanged_since: etag });
  expect(unchanged.text).toBe("= " + etag);
  expect(unchanged.data).toEqual({ etag, unchanged: true });
  expect(await text({ unchanged_since: "none" })).toContain("Tasks: ");
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "pierwsze"), "2": task("2", "drugie") });
  const changed = await status({ unchanged_since: etag });
  expect((changed.data as { etag: string }).etag).not.toBe(etag);
  expect(changed.text).toContain("Tasks: 2 open");
  const tasksOnly = (await status({ sections: ["tasks"] })).data as { etag: string };
  record(env.sessionDir, { tool: "Read" }, 2);
  expect(((await status({ sections: ["tasks"] })).data as { etag: string }).etag).toBe(tasksOnly.etag);
  expect(((await status()).data as { etag: string }).etag).not.toBe((changed.data as { etag: string }).etag);
});

test("json data holds base keys plus chosen sections and fields filter with the activity alias", async () => {
  writeTasks(env.tasksDir, "sess-session", { "1": task("1", "tajny temat", "pending", { description: "TAJNY OPIS" }) });
  record(env.sessionDir, { tool: "Bash", target: "echo TOKEN=abcdef1234567890zzz", digest: "Kod 0" }, 1);
  const full = (await status({ format: "json" })).data as Record<string, unknown>;
  for (const key of ["schema_version", "generated_at", "session", "account", "server", "counters", "running", "tasks", "jobs", "agents", "last_events", "results_dir", "results", "warnings", "etag"]) expect(full).toHaveProperty(key);
  expect(full.session).toBe("sess-session");
  const narrow = (await status({ format: "json", sections: ["tasks", "results"] })).data as Record<string, unknown>;
  expect(narrow).not.toHaveProperty("last_events");
  expect(narrow).not.toHaveProperty("jobs");
  expect(narrow).toHaveProperty("results_dir");
  const fields = await status({ fields: ["tasks"] });
  expect(Object.keys(fields.data as object).sort()).toEqual(["digest", "etag", "links", "tasks"]);
  expect(fields.text!.startsWith("tasks=")).toBe(true);
  expect(Object.keys((await status({ fields: ["activity"] })).data as object)).toContain("last_events");
  const everything = (await text()) + JSON.stringify((await status()).data);
  expect(everything).not.toContain("TAJNY OPIS");
  expect(everything).not.toContain("abcdef1234567890zzz");
});

test("links point to existing session files only and the view is a panel with section children", async () => {
  const none = await status();
  expect((none.data as { links: unknown[] }).links).toEqual([]);
  writeFileSync(join(env.sessionDir, "session.json"), "{}");
  writeFileSync(join(env.sessionDir, "tasks.md"), "# tasks");
  record(env.sessionDir, { tool: "Read" }, 1);
  const result = await status();
  const links = (result.data as { links: { uri: string; path: string }[] }).links;
  expect(links.map((link) => link.path.split("/").pop())).toEqual(["session.json", "tasks.md", "activity.md"]);
  expect(links.every((link) => link.uri.startsWith("file://"))).toBe(true);
  expect(result.view.root.kind).toBe("panel");
  expect(result.view.root.children!.map((child) => child.title)).toEqual(["Tasks", "Jobs", "Agents", "Recent activity", "Results", "Warnings", "Links"]);
  expect((result.data as { digest: string }).digest).toBe("dashboard: tasks 0, jobs 0, agents 0");
});

test("dashboard warnings and counters come from the activity log scan", async () => {
  record(env.sessionDir, { tool: "Read", status: "denied", target: "protected/secret.txt", digest: "Ścieżka chroniona" }, 1);
  record(env.sessionDir, { tool: "Read", status: "ok", target: "big.txt", truncated: true }, 2);
  record(env.sessionDir, { tool: "Bash", status: "running", phase: "start", corr: "c1", target: "sleep 9" }, 3);
  record(env.sessionDir, { tool: "Bash", status: "ok", detail: ["zamaskowano 1"], corr: "c2" }, 4);
  writeFileSync(join(env.sessionDir, "jobs.json"), JSON.stringify([{ id: "job-9", state: "lost" }]));
  const data = (await status({ format: "json" })).data as { counters: Record<string, number>; warnings: string[]; running: Record<string, unknown>[] };
  expect(data.counters.calls).toBe(3);
  expect(data.counters.denied).toBe(1);
  expect(data.counters.truncated).toBe(1);
  expect(data.counters.masked).toBe(1);
  expect(data.running).toEqual([{ tool: "Bash", target: "sleep 9", since: "2026-10-26T07:33:20Z", progress_pct: null }]);
  expect(data.warnings).toEqual(["results truncated: 1", "background jobs lost: 1"]);
  expect(await text({ sections: ["warnings"] })).toBe("Warnings: results truncated: 1 · background jobs lost: 1");
});

test("the status switch gives the disabled code and the registry exposes both tools with schemas", async () => {
  env.vars.DANACO_TOOLS_SESSION_STATUS_ENABLED = "0";
  expect((await failure({})).code).toBe("disabled");
  const registry = new ToolRegistry();
  registerSession(registry);
  expect(registry.names()).toEqual(["Report", "Status"]);
  expect(SESSION_TOOLS.map((tool) => tool.name)).toEqual(["Report", "Status"]);
  expect(STATUS_TOOL.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  expect(Object.keys(STATUS_TOOL.inputSchema.properties).sort()).toEqual(["activity_lines", "fields", "format", "sections", "unchanged_since", "verbosity"]);
  expect(STATUS_TOOL.inputSchema.additionalProperties).toBe(false);
  expect(STATUS_TOOL.description.startsWith("Returns the session dashboard: open tasks, background shell jobs, agents, recent log events")).toBe(true);
  const rejected = await registry.call("Status", { nieznane: 1 }, env.ctx);
  expect(rejected.ok).toBe(false);
  if (!rejected.ok) expect(rejected.error.code).toBe("invalid_argument");
  expect(() => registerSession(registry)).toThrow(ToolError);
  mkdirSync(join(env.root, "unused"));
});
