// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Jobs. Odpowiada za akcje na zadaniach w tle: stan i wyjście przyrostowe
// z oczekiwaniem na zdarzenie, zatrzymanie, listę, ponowienie, usunięcie zakończonych,
// oczekiwanie na dowolne zadanie oraz stan powłok sesji.

import fs from "node:fs";
import { progress, viewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { requireExec, startJob } from "./bash.ts";
import { formatCursor, parseCursor, tailOf } from "./files.ts";
import { isProtected, mask } from "./guard.ts";
import { NOTIFY_MODES, SIGNAL_NAMES } from "./job.ts";
import type { Job } from "./job.ts";
import { JobLimit, JobNotFound } from "./manager.ts";
import { composeOutput } from "./output.ts";
import { choiceArgument, integerArgument, numberArgument, outputOptions, parseShellRequest, progressRegexArgument, regexArgument, textArgument } from "./request.ts";
import type { Input } from "./request.ts";
import { entriesOf } from "./results.ts";
import { JOB_ACTIONS, JOB_UNTIL, jobsDescription, jobsSchema } from "./schema.ts";
import type { ShellSettings } from "./settings.ts";
import { waitCeilingSeconds } from "./settings.ts";
import { runtimeFor } from "./state.ts";
import type { ShellRuntime } from "./state.ts";
import { hhmmss, kvValue, percentFrom } from "./text.ts";
import { jobView, jobsTableView, noticeView, tailLines, toolResult } from "./views.ts";

// --- Wyszukiwanie zadania i wiersz stanu ---
/** Zadanie z `job_id` albo ostatnie w tle; `required` wymusza `job_id` (stop, rerun). */
function findJob(runtime: ShellRuntime, input: Input, required: boolean): Job {
  const jobId = textArgument(input, "job_id", { high: runtime.settings.JOB_ID_MAX_CHARS });
  if (jobId !== "") {
    try {
      return runtime.manager.get(jobId);
    } catch (failure) {
      if (failure instanceof JobNotFound) throw new ToolError("not_found", "Job " + jobId + " does not exist in this session.", "Job list: Jobs with action=list.");
      throw failure;
    }
  }
  if (required) throw new ToolError("invalid_argument", "Field job_id is required for this action.");
  const jobs = runtime.manager.listJobs(true);
  const last = jobs[jobs.length - 1];
  if (last === undefined) throw new ToolError("not_found", "No background jobs in this session.", "Start a job: Bash with background=true.");
  return last;
}

/** Wiersz stanu zadania; z `withPercent` kończy się ` · <p> %`, gdy wyrażenie trafiło w wyjście. */
function statusRow(runtime: ShellRuntime, job: Job, withPercent: boolean, regex = ""): string {
  const now = runtime.manager.clock.now();
  const code = job.finished && job.exitCode !== null ? String(job.exitCode) : "-";
  const row = runtime.manager.displayState(job) + " " + job.jobId + " " + code + " " + job.ageSeconds(now) + "s";
  if (!withPercent) return row;
  const saved = job.meta.progress_regex;
  if (regex !== "") job.meta.progress_regex = regex;
  const percent = job.progressPercent(runtime.settings.PROGRESS_REGEX_MAX_CHARS, runtime.settings.PROGRESS_WINDOW);
  job.meta.progress_regex = saved;
  return percent === null ? row : row + " · " + percent + " %";
}

/** Dane zadania (pola puste pomijane). */
function jobData(runtime: ShellRuntime, job: Job): Record<string, unknown> {
  const settings = runtime.settings;
  const now = runtime.manager.clock.now();
  let percent: number | null = null;
  if (!job.finished) {
    percent = job.meta.progress_regex !== "" ? job.progressPercent(settings.PROGRESS_REGEX_MAX_CHARS, settings.PROGRESS_WINDOW) : null;
    if (percent === null) percent = percentFrom(tailOf(job.progressPath), tailOf(job.stdoutPath));
  }
  const data: Record<string, unknown> = {
    jobId: job.jobId, label: job.meta.label, state: job.state, ageSeconds: job.ageSeconds(now), idleSeconds: job.finished ? 0 : job.idleSeconds(now),
    stalled: runtime.manager.displayState(job) === "STALL", cwd: job.meta.cwd, stdoutPath: job.stdoutPath, stderrPath: job.stderrPath,
    progressPath: job.progressPath, durationMs: job.durationMs(now), notify: job.meta.notify,
  };
  if (job.finished && job.exitCode !== null) {
    data["exitCode"] = job.exitCode;
    data["timedOut"] = job.timedOut;
    if (job.signalName !== "") data["signal"] = job.signalName;
    if (Object.keys(job.usage).length > 0) data["usage"] = job.usage;
  }
  if (percent !== null) data["percent"] = percent;
  if (job.runnerError !== "") data["runnerError"] = job.runnerError;
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== "" && value !== null && value !== undefined));
}

/** Wyrażenie `progress_regex` podane w wywołaniu (zwalidowane) albo pusty napis. */
function explicitProgressRegex(input: Input, settings: ShellSettings): string {
  return input["progress_regex"] !== undefined && input["progress_regex"] !== "" ? progressRegexArgument(input, settings) : "";
}

// --- Oczekiwanie na zdarzenie ---
/** Przesunięcia odczytu z `cursor` albo `since`; niepoprawny kursor daje `invalid_argument`. */
function readOffsets(input: Input, settings: ShellSettings): [number, number] {
  const cursor = input["cursor"];
  if (typeof cursor === "string" && cursor !== "") {
    const parsed = parseCursor(cursor);
    if (parsed === null) throw new ToolError("invalid_argument", "The cursor has the form <number>.<number> returned by the previous read.", "Omit cursor to read from the beginning.");
    return parsed;
  }
  const since = integerArgument(input, "since", 0, 0, settings.SINCE_MAX);
  return [since, since];
}

/** Opis postępu czekania: `<job_id> · waiting for exit|/pattern/|output · hh:mm:ss`. */
function waitMessage(runtime: ShellRuntime, job: Job, pattern: RegExp | null, until: string, startedMonotonic: number): string {
  const what = pattern !== null ? "/" + pattern.source + "/" : until === "exit" ? "exit" : "output";
  const text = job.jobId + " · waiting for " + what + " · " + hhmmss((runtime.manager.clock.monotonicNow() - startedMonotonic) / 1000);
  const percent = job.progressPercent(runtime.settings.PROGRESS_REGEX_MAX_CHARS, runtime.settings.PROGRESS_WINDOW);
  return percent === null ? text : text + " · " + percent + " %";
}

/**
 * Czeka na zdarzenie (wzorzec, nowe wyjście, koniec) nie dłużej niż sufit `wait_s`: bez `wait_s`
 * sufit obowiązuje tylko przy `until` albo `wait_for`; `wait_s` ponad sufit jest ucinane.
 */
async function waitForEvent(runtime: ShellRuntime, job: Job, input: Input, offsets: [number, number], defaultUntil: string, context: ToolContext): Promise<[RegExp | null, [number, number]]> {
  const settings = runtime.settings;
  const ceiling = waitCeilingSeconds(settings);
  const pattern = regexArgument(input, "wait_for", settings);
  const until = choiceArgument(input, "until", JOB_UNTIL, "");
  let seconds: number;
  if (input["wait_s"] === undefined || input["wait_s"] === null) seconds = pattern !== null || until !== "" ? ceiling : 0;
  else seconds = Math.min(integerArgument(input, "wait_s", 0, 0, settings.WAIT_S_INPUT_MAX), ceiling);
  if (seconds <= 0) return [pattern, offsets];
  const startedMonotonic = context.clock.monotonicNow();
  const effectiveUntil = until !== "" ? until : defaultUntil;
  const cancel = context.clock.setTimeout(() => context.emit(viewModel(progress(0, undefined, waitMessage(runtime, job, pattern, effectiveUntil, startedMonotonic)))), 1000);
  const result = await runtime.manager.waitEvent(job, offsets, seconds * 1000, effectiveUntil, pattern, context.signal);
  cancel();
  return [pattern, result];
}

// --- Akcje ---
/** `action=list`: wiersze stanu zadań w tle z etykietą; brak zadań daje `0`. */
function listJobsResult(runtime: ShellRuntime, regex: string): ToolResult {
  const jobs = runtime.manager.listJobs(true);
  const rows = jobs.map((job) => statusRow(runtime, job, regex !== "", regex) + (job.meta.label !== "" ? " " + kvValue(mask(job.meta.label)) : ""));
  const listed = ["jobId", "label", "state", "ageSeconds", "idleSeconds", "exitCode", "stalled", "percent"];
  const data = { jobs: jobs.map((job) => Object.fromEntries(Object.entries(jobData(runtime, job)).filter(([key]) => listed.includes(key)))) };
  const now = runtime.manager.clock.now();
  const view = jobsTableView("Jobs · " + jobs.length + " background job" + (jobs.length === 1 ? "" : "s"), jobs.map((job) => ({
    state: runtime.manager.displayState(job), jobId: job.jobId, exitCode: job.finished && job.exitCode !== null ? String(job.exitCode) : "-", age: job.ageSeconds(now) + "s", label: mask(job.meta.label),
  })));
  return toolResult(view, rows.length > 0 ? rows.join("\n") : "0", data);
}

/** `action=purge`: usuwa zakończone zadania starsze niż `older_than_s`. */
function purgeJobsResult(runtime: ShellRuntime, input: Input): ToolResult {
  const removed = runtime.manager.purge(integerArgument(input, "older_than_s", 0, 0, runtime.settings.OLDER_THAN_MAX_S));
  const line = "OK purge " + removed;
  return toolResult(noticeView("Jobs", line), line, { purged: removed });
}

/** `action=stop`: sygnał do grupy procesów, po `grace_s` KILL. */
async function stopJobResult(runtime: ShellRuntime, job: Job, input: Input): Promise<ToolResult> {
  const signalName = choiceArgument(input, "signal", Object.keys(SIGNAL_NAMES), "TERM");
  await runtime.manager.stop(job, signalName, numberArgument(input, "grace_s", runtime.settings.TERM_GRACE_S, 0, runtime.settings.GRACE_MAX_S));
  const line = "OK stop " + job.jobId;
  return toolResult(noticeView("Jobs · " + job.jobId, line, "warning"), line, jobData(runtime, job));
}

/** Pola nowego wywołania Bash odpowiadającego zapisanemu zadaniu. */
function rerunArguments(job: Job): Input {
  const input: Input = { command: job.meta.command, background: true, cwd: job.meta.cwd, merge_stderr: job.meta.merge_stderr, label: job.meta.label, env: { ...job.meta.extra_env } };
  for (const [key, value] of Object.entries(job.meta.limits)) if ((value ?? 0) > 0) input[key] = value;
  if (job.meta.timeout_s > 0) input["timeout_s"] = job.meta.timeout_s;
  if (job.meta.stdin_path !== "") input["stdin_file"] = job.meta.stdin_path;
  if (job.meta.progress_regex !== "") input["progress_regex"] = job.meta.progress_regex;
  if ((NOTIFY_MODES as readonly string[]).includes(job.meta.notify)) input["notify"] = job.meta.notify;
  return input;
}

/** `action=rerun`: to samo polecenie jako nowe zadanie w tle po tej samej walidacji co Bash. */
function rerunJobResult(runtime: ShellRuntime, job: Job): ToolResult {
  if (job.meta.internal)
    throw new ToolError("invalid_argument", "Job " + job.jobId + " is a call of tool " + job.meta.label + " moved to the background; rerun does not repeat it.", "Call tool " + job.meta.label + " again.");
  if (!fs.existsSync(job.meta.cwd) || !fs.statSync(job.meta.cwd).isDirectory()) throw new ToolError("not_found", "The working directory of the job no longer exists.", "Run the command afresh: Bash.");
  if (job.meta.stdin_path !== "" && !fs.existsSync(job.meta.stdin_path) && !isProtected(job.meta.stdin_path, runtime.settings, runtime.env))
    throw new ToolError("not_found", "The input file of the job no longer exists, so rerun cannot restore the input.", "Run the command afresh: Bash with the stdin field.");
  const request = parseShellRequest(rerunArguments(job), runtime);
  let fresh: Job;
  try {
    fresh = startJob(runtime, request, job.jobId);
  } catch (failure) {
    if (failure instanceof JobLimit) throw new ToolError("limit", failure.message, "Stop an unneeded job: action=stop, or wait.");
    throw failure;
  }
  const line = "JOB " + fresh.jobId;
  return toolResult(noticeView("Jobs · rerun " + job.jobId, line), line, { jobId: fresh.jobId, state: "running", stdoutPath: fresh.stdoutPath, stderrPath: fresh.stderrPath, cwd: request.cwd });
}

/** Akcje `status` i `output`: opcjonalne czekanie, potem wiersz stanu albo przyrost wyjścia. */
async function readJobResult(runtime: ShellRuntime, job: Job, input: Input, action: string, context: ToolContext): Promise<ToolResult> {
  const settings = runtime.settings;
  const offsets = readOffsets(input, settings);
  const [pattern, from] = await waitForEvent(runtime, job, input, offsets, action === "status" ? "exit" : "any", context);
  runtime.manager.refresh(job);
  const data = jobData(runtime, job);
  const regex = explicitProgressRegex(input, settings);
  const row = statusRow(runtime, job, regex !== "", regex);
  const lost = job.state === "lost";
  const entries = entriesOf(data, ["state", "exitCode", "signal", "ageSeconds", "idleSeconds", "percent", "cwd", "label"]);
  if (action === "status") return toolResult(jobView("Jobs · " + job.jobId, row, job.state, entries, tailLines(tailOf(job.stdoutPath), settings.TAIL_LINES)), row, data, lost);
  const options = outputOptions(input, settings, pattern ?? regexArgument(input, "output_filter", settings));
  const out = composeOutput({ stdoutPath: job.stdoutPath, stderrPath: job.stderrPath, merged: job.meta.merge_stderr, offsets: from, final: job.finished, readCap: settings.READ_CAP, readHead: settings.READ_HEAD }, options);
  data["truncated"] = out.truncated;
  data["outputLines"] = out.stdoutLines + out.stderrLines;
  if (out.errorCount > 0 && options.mode === "summary") data["errorLines"] = out.errorCount;
  data["nextCursor"] = formatCursor(out.stdoutOffset, out.stderrOffset);
  let text: string;
  if (job.finished || out.text.trim() === "") {
    const head = row + (options.mode === "summary" ? " errors=" + out.errorCount : "");
    text = out.text.trim() !== "" ? head + "\n" + out.text : head;
  } else text = out.text;
  return toolResult(jobView("Jobs · " + job.jobId, row, job.state, entries, tailLines(out.text, settings.TAIL_LINES)), text, data, lost);
}

/** `action=wait_any`: czeka do `wait_s` na koniec dowolnego działającego zadania w tle. */
async function waitAnyResult(runtime: ShellRuntime, input: Input, context: ToolContext): Promise<ToolResult> {
  const settings = runtime.settings;
  const regex = explicitProgressRegex(input, settings);
  const seconds = Math.min(integerArgument(input, "wait_s", 0, 0, settings.WAIT_S_INPUT_MAX), waitCeilingSeconds(settings));
  const running = runtime.manager.runningBackground();
  const done = running.length > 0 ? await runtime.manager.waitAny(running, seconds * 1000, context.signal) : null;
  if (done !== null) {
    const row = statusRow(runtime, done, regex !== "", regex);
    const data = jobData(runtime, done);
    return toolResult(jobView("Jobs · " + done.jobId, row, done.state, entriesOf(data, ["state", "exitCode", "ageSeconds", "label"]), []), row, data, done.state === "lost");
  }
  const waiting = running.filter((job) => !job.finished);
  const listed = ["jobId", "label", "state", "ageSeconds", "idleSeconds"];
  const data = { jobs: waiting.map((job) => Object.fromEntries(Object.entries(jobData(runtime, job)).filter(([key]) => listed.includes(key)))) };
  const text = "OK 0" + (waiting.length > 0 ? "\nrunning: " + waiting.map((job) => job.jobId).join(", ") : "");
  return toolResult(noticeView("Jobs · wait_any", text), text, data);
}

/** `action=shells`: powłoki sesji z PID, katalogiem, zajętością i bieżącym zadaniem. */
function shellsResult(runtime: ShellRuntime): ToolResult {
  const items = runtime.pool.describe();
  const rows = items.map((item) => (item.busy ? "BUSY" : item.alive ? "IDLE" : "DEAD") + " " + item.shell + " pid=" + item.pid + " cwd=" + (item.cwd || "-") + (item.job !== "" ? " job=" + item.job : ""));
  const text = rows.length > 0 ? rows.join("\n") : "No persistent bash sessions in this process.";
  return toolResult(noticeView("Jobs · shells", text), text, { shells: items });
}

// --- Definicja narzędzia ---
/** Buduje definicję narzędzia Jobs. */
function createJobsTool(settings: ShellSettings): ToolDefinition {
  return {
    name: "Jobs",
    title: "Background jobs",
    description: jobsDescription(settings),
    inputSchema: jobsSchema(settings),
    sideEffects: "exec",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const action = choiceArgument(input, "action", JOB_ACTIONS, "");
      if (action === "") throw new ToolError("invalid_argument", "Field action is required: " + JOB_ACTIONS.join(", ") + ".");
      const runtime = runtimeFor(context);
      if (action === "list") return listJobsResult(runtime, explicitProgressRegex(input, runtime.settings));
      if (action === "purge") {
        await requireExec(context, "Jobs", input, "purge");
        return purgeJobsResult(runtime, input);
      }
      if (action === "wait_any") return waitAnyResult(runtime, input, context);
      if (action === "shells") return shellsResult(runtime);
      const job = findJob(runtime, input, action === "stop" || action === "rerun");
      if (action === "stop") {
        await requireExec(context, "Jobs", input, job.jobId);
        return stopJobResult(runtime, job, input);
      }
      if (action === "rerun") {
        await requireExec(context, "Jobs", input, job.jobId);
        return rerunJobResult(runtime, job);
      }
      return readJobResult(runtime, job, input, action, context);
    },
  };
}

export { createJobsTool, findJob, statusRow, jobData, readOffsets, rerunArguments, listJobsResult, shellsResult };
