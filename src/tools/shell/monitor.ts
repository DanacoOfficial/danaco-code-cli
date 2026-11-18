// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Monitor. Odpowiada za obserwację strumieniową wyjścia zadań w tle (jedno
// zadanie albo wszystkie działające) z filtrem wierszy, zdarzeniami końca i kursorem niosącym
// przesunięcia oraz zbiór zadań już zgłoszonych jako zakończone.

import fs from "node:fs";
import { sleep } from "../../shared/index.ts";
import { progress, viewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition } from "../tool.ts";
import { mask } from "./guard.ts";
import { STATE_LABELS } from "./job.ts";
import type { Job } from "./job.ts";
import { JobNotFound } from "./manager.ts";
import { choiceArgument, integerArgument, textArgument } from "./request.ts";
import type { Input } from "./request.ts";
import { MONITOR_UNTIL, monitorDescription, monitorSchema } from "./schema.ts";
import { WAIT_MAX_S } from "./settings.ts";
import type { ShellSettings } from "./settings.ts";
import { runtimeFor } from "./state.ts";
import type { ShellRuntime } from "./state.ts";
import { cleanText } from "./text.ts";
import { monitorView, toolResult } from "./views.ts";

// --- Kursor Monitor ---
/**
 * Stan kursora: przesunięcia strumieni każdego zadania, zadania zgłoszone jako zakończone, czas
 * przeglądu.
 */
interface MonitorState {
  offsets: Record<string, [number, number]>;
  reported: string[];
  since: number;
}

/** Koduje stan kursora jako base64url JSON bez dopełnienia. */
function encodeCursor(state: MonitorState): string {
  return Buffer.from(JSON.stringify(state), "utf-8").toString("base64url");
}

/** Dekoduje kursor; pusty daje stan początkowy, a kursor spoza Monitor rzuca `invalid_argument`. */
function decodeCursor(value: string): MonitorState {
  if (value === "") return { offsets: {}, reported: [], since: 0 };
  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(value, "base64url").toString("utf-8"));
  } catch {
    throw new ToolError("invalid_argument", "Field cursor does not come from a Monitor result.", "Omit cursor to start from the current state.");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new ToolError("invalid_argument", "Field cursor does not come from a Monitor result.", "Omit cursor to start from the current state.");
  const record = data as Record<string, unknown>;
  const since = Number(record["since"] ?? 0);
  const offsets = typeof record["offsets"] === "object" && record["offsets"] !== null ? (record["offsets"] as Record<string, [number, number]>) : {};
  return { offsets: { ...offsets }, reported: Array.isArray(record["reported"]) ? (record["reported"] as string[]) : [], since: Number.isFinite(since) ? since : 0 };
}

// --- Odczyt nowych wierszy ---
/**
 * Nowe pełne wiersze pliku od `offset` (niepełny ostatni wiersz czeka, chyba że zadanie się
 * zakończyło).
 */
function readNew(file: string, offset: number, final: boolean, limit: number): [string[], number] {
  let data: Buffer;
  try {
    const handle = fs.openSync(file, "r");
    const buffer = Buffer.alloc(limit);
    const read = fs.readSync(handle, buffer, 0, limit, offset);
    fs.closeSync(handle);
    data = buffer.subarray(0, read);
  } catch {
    return [[], offset];
  }
  if (data.length === 0) return [[], offset];
  const cut = data.lastIndexOf(10);
  if (cut < 0 && !final && data.length < limit) return [[], offset];
  const chunk = final || cut < 0 ? data : data.subarray(0, cut + 1);
  const text = cleanText(chunk.toString("utf-8"));
  return [text.split("\n").filter((line) => line.trim() !== ""), offset + chunk.length];
}

/**
 * Zadanie wskazane albo działające w tle; z kursorem także zakończone po poprzednim przeglądzie.
 */
function watchedJobs(runtime: ShellRuntime, jobId: string, state: MonitorState): Job[] {
  if (jobId !== "") {
    try {
      return [runtime.manager.get(jobId)];
    } catch (failure) {
      if (failure instanceof JobNotFound) throw new ToolError("not_found", "Job " + jobId + " does not exist in this session.", "Job list: Jobs with action=list.");
      throw failure;
    }
  }
  const done = new Set(state.reported);
  const now = runtime.manager.clock.now();
  return runtime.manager.listJobs(true).filter((job) => !job.finished || job.jobId in state.offsets || (state.since > 0 && !done.has(job.jobId) && (job.ended ?? now) >= state.since));
}

/**
 * Zbiera nowe wiersze (`job-N | tekst`, `job-N! | stderr`) i zdarzenia końca obserwowanych zadań.
 */
function collect(runtime: ShellRuntime, jobs: Job[], state: MonitorState, pattern: RegExp | null, limit: number): [string[], string[]] {
  const settings = runtime.settings;
  const lines: string[] = [];
  const events: string[] = [];
  const now = runtime.manager.clock.now();
  for (const job of jobs) {
    runtime.manager.refresh(job);
    const [outOffset, errOffset] = state.offsets[job.jobId] ?? [0, 0];
    const streams: Array<[string, number, string]> = [[job.stdoutPath, outOffset, ""]];
    if (job.stderrPath !== job.stdoutPath) streams.push([job.stderrPath, errOffset, "!"]);
    const fresh: number[] = [];
    for (const [file, offset, marker] of streams) {
      const [found, next] = readNew(file, offset, job.finished, settings.MONITOR_READ_LIMIT);
      fresh.push(next);
      for (const line of found) if (pattern === null || pattern.test(line)) lines.push(job.jobId + marker + " | " + mask(line).slice(0, settings.MONITOR_LINE_MAX_CHARS));
    }
    state.offsets[job.jobId] = [fresh[0] ?? outOffset, fresh[1] ?? errOffset];
    if (job.finished && !state.reported.includes(job.jobId)) {
      state.reported.push(job.jobId);
      const code = job.exitCode === null ? "-" : String(job.exitCode);
      events.push(STATE_LABELS[job.state] + " " + job.jobId + " " + code + " " + job.ageSeconds(now) + "s" + (job.meta.label !== "" ? " · " + mask(job.meta.label) : ""));
    }
  }
  return [lines.slice(-limit), events];
}

// --- Narzędzie ---
/** Buduje definicję narzędzia Monitor. */
function createMonitorTool(settings: ShellSettings): ToolDefinition {
  return {
    name: "Monitor",
    title: "Background job monitor",
    description: monitorDescription(settings),
    inputSchema: monitorSchema(settings),
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: (input, context) => runMonitor(runtimeFor(context), input, context),
  };
}

/**
 * Obserwacja: pętla odczytu co `POLL_MS` do `wait_s`; `until=match` wraca po pierwszych nowych
 * wierszach albo zdarzeniu, `exit` po końcu wszystkich obserwowanych, `timeout` po pełnym czasie.
 */
async function runMonitor(runtime: ShellRuntime, input: Input, context: ToolContext) {
  const settings = runtime.settings;
  const jobId = textArgument(input, "job_id", { high: settings.JOB_ID_MAX_CHARS });
  const source = textArgument(input, "pattern", { high: settings.REGEX_MAX_CHARS });
  let pattern: RegExp | null = null;
  if (source !== "") {
    try {
      pattern = new RegExp(source);
    } catch (failure) {
      throw new ToolError("invalid_argument", "Field pattern is not a valid regular expression: " + (failure as Error).message + ".", "Use JavaScript RegExp syntax.");
    }
  }
  const waitS = integerArgument(input, "wait_s", 0, 0, WAIT_MAX_S);
  const until = choiceArgument(input, "until", MONITOR_UNTIL, "match");
  const limit = integerArgument(input, "max_lines", settings.MONITOR_MAX_LINES, 1, settings.MONITOR_LINES_CEILING);
  const state = decodeCursor(typeof input["cursor"] === "string" ? input["cursor"] : "");
  const clock = runtime.manager.clock;
  const end = clock.monotonicNow() + waitS * 1000;
  let lines: string[] = [];
  const events: string[] = [];
  let jobs: Job[] = [];
  let scanned = clock.now();
  for (;;) {
    scanned = clock.now();
    jobs = watchedJobs(runtime, jobId, state);
    const [found, ended] = collect(runtime, jobs, state, pattern, limit);
    lines = [...lines, ...found].slice(-limit);
    events.push(...ended);
    if (found.length > 0) context.emit(viewModel(progress(lines.length, undefined, (found[found.length - 1] ?? "").slice(0, 200))));
    const allDone = jobs.length > 0 && jobs.every((job) => job.finished);
    if (until === "match" && (lines.length > 0 || events.length > 0)) break;
    if (until === "exit" && (allDone || jobs.length === 0)) break;
    if (clock.monotonicNow() >= end || jobs.length === 0 || context.signal.aborted) break;
    await sleep(settings.POLL_MS, clock);
  }
  const running = jobs.filter((job) => !job.finished).map((job) => job.jobId);
  state.since = scanned;
  const cursor = encodeCursor(state);
  const header = "MONITOR " + lines.length + "L " + events.length + "E running: " + (running.length > 0 ? running.join(", ") : "none");
  const body = [...events, ...lines].join("\n");
  const text = header + (body !== "" ? "\n" + body : "") + "\ncursor: " + cursor;
  return toolResult(monitorView(header, [...events, ...lines], running.length > 0), text, { lines, events, running, nextCursor: cursor });
}

export { createMonitorTool, runMonitor, encodeCursor, decodeCursor, readNew, watchedJobs, collect };
export type { MonitorState };
