// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Status. Odpowiada za pulpit sesji w jednym wywołaniu: argumenty, budowę obiektu
// z plików sesji, tekst według formatu i szczegółowości, etag z odciskiem, widok i odnośniki.

import { join } from "node:path";
import { keyValue, log, panel, table, viewModel } from "../../view/index.ts";
import type { KeyValueEntry, TableCell, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { argumentError, integerArgument, stringList } from "./arguments.ts";
import { commonProperties, fieldsText, fileLink, linksNode, selectFields, unchangedResult } from "./common.ts";
import type { FileLink } from "./common.ts";
import { sessionSettings } from "./config.ts";
import type { SessionSettings } from "./config.ts";
import { etag } from "./guard.ts";
import { build } from "./summary.ts";
import type { SessionSummary } from "./summary.ts";
import {
  SECTIONS,
  asInt,
  fingerprint,
  record,
  records,
  renderCompact,
  renderCounters,
  renderMarkdown,
  renderQuiet,
  renderText,
  runningJobs,
  sectionData,
  workingAgents,
} from "./status-render.ts";
import type { RenderOptions, Section } from "./status-render.ts";

// --- Nazwa, opis i argumenty ---
/** Nazwa narzędzia po zbudowaniu. */
const TOOL_NAME = "Status";
/** Lista dozwolonych sekcji w komunikatach. */
const ALLOWED_TEXT = SECTIONS.join(", ");
/** Opis narzędzia dla modelu (wierne tłumaczenie treści pierwowzoru). */
const DESCRIPTION =
  "Returns the session dashboard: open tasks, background shell jobs, agents, recent log events, the results directory and warnings.\n\n" +
  "# Instructions\n" +
  "- Use before a summary for the user, after longer work and after returning to the session.\n" +
  "- unchanged_since with the etag of the previous result returns only a confirmation of no change until the session state changes; " +
  "this is cheap polling. Own dashboard calls do not change the etag.\n" +
  "- sections narrows the dashboard to chosen sections and activity_lines sets the number of recent log rows.\n" +
  "- The result is the same object as the session.json file; format json returns it whole.\n\n" +
  "Do NOT use it to read task content; TaskGet serves that purpose. " +
  "Do NOT use it to read background job output; Jobs serves that purpose. " +
  "NEVER poll the dashboard in a loop without unchanged_since or expect agent task content in it.\n\n" +
  'Examples: {}; {sections: ["jobs", "agents"]}; {verbosity: "quiet"}.';

/** Błąd argumentów Status z przykładem poprawnego wywołania. */
function statusArgumentError(message: string): ToolError {
  return argumentError("Argument error: " + message, 'Example: sections=["jobs","agents"], activity_lines=5.');
}

/** Sekcje w kolejności pulpitu; brak albo pusta lista oznacza wszystkie, nieznana nazwa to błąd. */
function parseSections(value: unknown): Section[] {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) return [...SECTIONS];
  const list = stringList(value);
  if (list === undefined || list.length > SECTIONS.length || list.some((item) => !(SECTIONS as readonly string[]).includes(item)))
    throw statusArgumentError("sections: allowed " + ALLOWED_TEXT);
  return SECTIONS.filter((name) => list.includes(name));
}

/**
 * Liczba wierszy dziennika w sekcji activity (0–ACTIVITY_LINES_MAX, domyślnie
 * ACTIVITY_LINES_DEFAULT).
 */
function parseActivityLines(input: Record<string, unknown>, settings: SessionSettings): number {
  try {
    return integerArgument(input, "activity_lines", settings.ACTIVITY_LINES_DEFAULT, 0, settings.ACTIVITY_LINES_MAX);
  } catch (failure) {
    throw statusArgumentError(failure instanceof Error ? failure.message : String(failure));
  }
}

/**
 * Pola `fields` z aliasem `activity` → `last_events` i dopełnieniem `results_dir` dla `results`.
 */
function aliasFields(value: unknown): string[] {
  const list = stringList(value) ?? [];
  const fields: string[] = [];
  for (const field of list) {
    const [head, ...rest] = field.split(".");
    const tail = rest.length ? "." + rest.join(".") : "";
    fields.push(head === "activity" ? "last_events" + tail : field);
    if (head === "results" && !list.includes("results_dir")) fields.push("results_dir");
  }
  return fields;
}

// --- Widok pulpitu ---
/** Węzeł par klucz–wartość z tytułem. */
function titled(title: string, entries: KeyValueEntry[]): ViewNode {
  return { ...keyValue(entries), title };
}

/**
 * Widok pulpitu: panel z węzłami wybranych sekcji (zadania, joby, agenci, dziennik, wyniki,
 * ostrzeżenia).
 */
function statusView(summary: SessionSummary, sections: readonly Section[], links: FileLink[], quiet: string): ViewNode {
  const children: ViewNode[] = [];
  for (const name of sections) {
    if (name === "tasks") {
      const tasks = record(summary, "tasks");
      children.push(titled("Tasks", ["open", "in_progress", "blocked", "ready", "done", "overdue"].map((key) => ({ key, value: String(asInt(tasks[key])) }))));
    } else if (name === "jobs") {
      const rows: TableCell[][] = records(summary, "jobs").map((job) => [String(job.id ?? "-"), String(job.state ?? ""), String(job.label ?? ""), String(job.since ?? "")]);
      children.push({ ...table([{ key: "id", label: "Job" }, { key: "state", label: "State" }, { key: "label", label: "Label" }, { key: "since", label: "Since" }], rows), title: "Jobs" });
    } else if (name === "agents") {
      const rows: TableCell[][] = records(summary, "agents").map((agent) => [String(agent.number ?? "-"), String(agent.state ?? ""), String(agent.type ?? "-"), String(agent.model ?? "-")]);
      children.push({ ...table([{ key: "number", label: "Agent" }, { key: "state", label: "State" }, { key: "type", label: "Type" }, { key: "model", label: "Model" }], rows), title: "Agents" });
    } else if (name === "activity") {
      children.push({ ...log(summary.last_events ?? []), title: "Recent activity" });
    } else if (name === "results") {
      const results = record(summary, "results");
      children.push(titled("Results", [{ key: "directory", value: String(summary.results_dir ?? "-") }, ...["files", "reports", "overflow"].map((key) => ({ key, value: String(asInt(results[key])) }))]));
    } else {
      const items = summary.warnings ?? [];
      children.push({ ...keyValue(items.map((item, index) => ({ key: String(index + 1), value: item, severity: "warning" as const }))), title: "Warnings", severity: items.length ? "warning" : "info" });
    }
  }
  const linkNode = linksNode(links);
  if (linkNode !== undefined) children.push(linkNode);
  return { ...panel("Session status", quiet), children };
}

// --- Wykonanie ---
/** Odnośniki do istniejących plików sesji: session.json, tasks.md, activity.md. */
function sessionLinks(sessionDir: string): FileLink[] {
  const candidates: [string, string, string][] = [
    ["session.json", "session dashboard (session.json)", "application/json"],
    ["tasks.md", "session task board", "text/markdown"],
    ["activity.md", "session activity log", "text/markdown"],
  ];
  return candidates.map(([name, description, mime]) => fileLink(join(sessionDir, name), description, mime)).filter((link): link is FileLink => link !== undefined);
}

/** Wykonanie narzędzia Status. */
async function runStatus(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const settings = sessionSettings(ctx.env);
  if (!settings.STATUS_ENABLED) throw new ToolError("disabled", "Session dashboard is disabled (DANACO_TOOLS_SESSION_STATUS_ENABLED=0).");
  const sections = parseSections(input.sections);
  const lines = parseActivityLines(input, settings);
  const fields = aliasFields(input.fields);
  const wanted = sections.includes("activity") ? lines : 0;
  const nowMs = ctx.clock.now();
  const built = build({ sessionDir: ctx.session.dir, session: ctx.session.id, nowMs, limitEvents: wanted + (wanted ? settings.OWN_ROWS_SLACK : 0), settings, env: ctx.env });
  const rows = built.last_events.map((row) => String(row));
  const summary: SessionSummary = { ...built, last_events: wanted ? rows.slice(-wanted) : [] };
  const options: RenderOptions = { progressMax: settings.PROGRESS_MAX, jobsFinishedShown: settings.JOBS_FINISHED_SHOWN };
  const format = String(input.format ?? "text");
  const verbosity = String(input.verbosity ?? "normal");
  const quiet = renderQuiet(summary);
  const etagValue = etag(fingerprint(summary, rows, sections, wanted), settings.ETAG_LEN);
  const unchanged = unchangedResult(input.unchanged_since, etagValue, "Session status");
  if (unchanged !== undefined) return unchanged;
  const data = { ...selectFields(sectionData(summary, sections), fields), etag: etagValue };
  let text: string;
  if (fields.length) text = fieldsText(data);
  else if (verbosity === "quiet") text = quiet;
  else if (format === "json") text = JSON.stringify(data, null, 1);
  else if (format === "markdown") text = renderMarkdown(summary, sections, nowMs, options);
  else if (format === "compact") text = renderCompact(summary, sections);
  else text = renderText(summary, sections, nowMs, options);
  if (verbosity === "verbose" && format !== "compact" && format !== "json" && !fields.length) text += "\n" + renderCounters(summary);
  const links = sessionLinks(ctx.session.dir);
  const digest = "dashboard: tasks " + asInt(record(summary, "tasks").open) + ", jobs " + runningJobs(summary) + ", agents " + workingAgents(summary);
  return { view: viewModel(statusView(summary, sections, links, quiet)), data: { ...data, digest, links }, text };
}

/** Definicja narzędzia Status. */
const STATUS_TOOL: ToolDefinition = {
  name: TOOL_NAME,
  title: "Session dashboard",
  description: DESCRIPTION,
  inputSchema: {
    type: "object",
    properties: {
      sections: { type: "array", items: { type: "string", enum: SECTIONS }, description: "Dashboard sections to return: " + ALLOWED_TEXT + "; at most " + SECTIONS.length + ". Default all." },
      activity_lines: { type: "integer", description: "Number of recent activity log rows in the activity section. Default DANACO_TOOLS_SESSION_ACTIVITY_LINES_DEFAULT (10), at most DANACO_TOOLS_SESSION_ACTIVITY_LINES_MAX (50)." },
      fields: { type: "array", items: { type: "string" }, description: "Data fields to return (activity is an alias of last_events). Default all." },
      ...commonProperties(),
    },
    additionalProperties: false,
  },
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  run: runStatus,
};

export { TOOL_NAME as STATUS_TOOL_NAME, STATUS_TOOL, parseSections, parseActivityLines, aliasFields, runStatus };
