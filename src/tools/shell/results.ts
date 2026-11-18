// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyników poleceń. Odpowiada za złożenie wyników Bash i PowerShell: polecenie zakończone
// (OK albo EXIT/SIG/TIMEOUT/LOST), przekazane w tło (BG), uruchomione w tle (JOB), anulowane
// (STOP), oraz za rezerwowe `result.json` po końcu procesu powłoki sesji.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { KeyValueEntry } from "../../view/index.ts";
import type { ToolResult } from "../tool.ts";
import { fileSize } from "./files.ts";
import { isProtected, mask } from "./guard.ts";
import type { Job, JobResult } from "./job.ts";
import { composeOutput } from "./output.ts";
import type { Output } from "./output.ts";
import type { ShellRequest } from "./request.ts";
import { FOREGROUND_S, WAIT_MAX_S } from "./settings.ts";
import type { ShellRuntime } from "./state.ts";
import { formatDurationCompact } from "./text.ts";
import { commandView, noticeView, severityFor, tailLines, toolResult } from "./views.ts";

// --- Wiersze nagłówka ---
/** Pierwszy wiersz wyniku polecenia zakończonego niepowodzeniem: TIMEOUT, LOST, SIG albo EXIT. */
function failureLine(job: Job, now: number): string {
  const elapsed = formatDurationCompact(job.durationMs(now));
  if (job.timedOut) return "TIMEOUT " + job.meta.timeout_s + "s";
  if (job.state === "lost") return "LOST " + elapsed;
  if (job.signalName !== "") return "SIG " + job.signalName + " " + elapsed;
  const reason = job.runnerError !== "" ? " runner: " + job.runnerError.slice(0, 150) : "";
  return "EXIT " + job.exitCode + " " + elapsed + reason;
}

/** Składa wyjście zadania z opcji żądania. */
function compose(runtime: ShellRuntime, job: Job, request: ShellRequest, final: boolean, overrides: Partial<ShellRequest["options"]> = {}): Output {
  return composeOutput(
    { stdoutPath: job.stdoutPath, stderrPath: job.stderrPath, merged: job.meta.merge_stderr, final, readCap: runtime.settings.READ_CAP, readHead: runtime.settings.READ_HEAD },
    { ...request.options, ...overrides },
  );
}

// --- Katalog końcowy polecenia ---
/**
 * Katalog powłoki po poleceniu (plik `cwd` zadania), zapamiętany, gdy istnieje i nie jest
 * chroniony.
 */
function sessionEndCwd(runtime: ShellRuntime, job: Job, request: ShellRequest): string {
  let value = "";
  try {
    value = fs.readFileSync(path.join(job.directory, "cwd"), "utf-8");
  } catch {
    return request.cwd;
  }
  if (value !== "" && fs.existsSync(value) && fs.statSync(value).isDirectory() && !isProtected(value, runtime.settings, runtime.env)) {
    runtime.manager.setCwd(value);
    return value;
  }
  return request.cwd;
}

// --- Dane wyniku ---
/** Dane polecenia pierwszego planu: kod, sygnał, błąd runnera, ścieżki wyjścia, zużycie zasobów. */
function foregroundData(runtime: ShellRuntime, job: Job, request: ShellRequest, out: Output, now: number): Record<string, unknown> {
  const data: Record<string, unknown> = {
    timedOut: job.timedOut, durationMs: job.durationMs(now), cwd: sessionEndCwd(runtime, job, request), stdoutPath: job.stdoutPath,
    stderrPath: job.stderrPath, truncated: out.truncated, jobId: job.jobId, state: job.state, outputLines: out.stdoutLines + out.stderrLines,
  };
  if (job.exitCode !== null) data["exitCode"] = job.exitCode;
  if (job.signalName !== "") data["signal"] = job.signalName;
  if (job.runnerError !== "") data["runnerError"] = job.runnerError;
  if (out.errorCount > 0 && request.options.mode === "summary") data["errorLines"] = out.errorCount;
  if (runtime.settings.USAGE && Object.keys(job.usage).length > 0) data["usage"] = job.usage;
  return data;
}

/** Pary do widoku z danych wyniku (tylko pola obecne). */
function entriesOf(data: Record<string, unknown>, keys: string[]): KeyValueEntry[] {
  return keys.filter((key) => data[key] !== undefined && data[key] !== "").map((key) => ({ key, value: String(data[key]) }));
}

// --- Wyniki poleceń ---
/**
 * Wynik zakończonego polecenia pierwszego planu: tekst = wyjście (albo wiersz OK przy
 * `quiet_on_success` i pustym wyjściu) z notkami `[…]`; niepowodzenie zaczyna się wierszem
 * TIMEOUT/SIG/LOST/EXIT i ma `isError`.
 */
function finishedResult(runtime: ShellRuntime, job: Job, request: ShellRequest, notes: string[], tool: string): ToolResult {
  const now = runtime.manager.clock.now();
  const out = compose(runtime, job, request, true);
  const totalLines = out.stdoutLines + out.stderrLines;
  const data = foregroundData(runtime, job, request, out, now);
  data["shell"] = request.shell;
  if (notes.length > 0) data["notes"] = notes;
  const suffix = request.options.mode === "summary" ? " errors=" + out.errorCount : "";
  const noteText = notes.map((note) => "\n[" + note + "]").join("");
  const entries = entriesOf(data, ["exitCode", "signal", "durationMs", "cwd", "jobId", "state", "shell"]);
  const lines = tailLines(out.text, runtime.settings.TAIL_LINES);
  if (job.state !== "done") {
    const headline = failureLine(job, now) + suffix;
    const text = headline + noteText + (out.text !== "" ? "\n" + out.text : "");
    return toolResult(commandView({ title: tool + " · " + mask(request.command).slice(0, 80), headline, severity: severityFor(job.state), entries, lines }), text, data, true);
  }
  const okLine = "OK " + formatDurationCompact(job.durationMs(now)) + " " + totalLines + "L" + suffix;
  const text = out.text !== "" && !request.quietSuccess ? out.text + noteText : okLine + noteText;
  return toolResult(commandView({ title: tool + " · " + mask(request.command).slice(0, 80), headline: okLine, severity: "success", entries, lines }), text, data);
}

/**
 * Polecenie przekroczyło czas pierwszego planu i działa dalej w tle: tekst `BG job-N after Ns`,
 * wskazówka (Jobs, Monitor, limit zadania, nowa powłoka) i dotychczasowe wyjście w trybie tail.
 */
function handedOffResult(runtime: ShellRuntime, job: Job, request: ShellRequest, tool: string): ToolResult {
  const settings = runtime.settings;
  const out = compose(runtime, job, request, false, { mode: "tail", limit: Math.min(request.options.limit, settings.HANDOFF_TAIL_CHARS) });
  const line = "BG " + job.jobId + " after " + FOREGROUND_S + "s";
  const limit = request.timeoutS > 0 ? " Whole-job limit: " + request.timeoutS + " s." : "";
  let hint =
    "The command takes longer than " + FOREGROUND_S + " s and keeps running in the background as " + job.jobId + " (not interrupted)." + limit +
    " Result: Jobs action=status job_id=" + job.jobId + " or Monitor job_id=" + job.jobId + " (wait_s at most " + WAIT_MAX_S + "); stop: Jobs action=stop.";
  if (tool === "Bash") hint += " The next Bash command gets a new shell restored from the state snapshot taken before this command.";
  const running = runtime.manager.runningBackground().length;
  if (running > runtime.manager.jobsMax)
    hint += " Warning: " + running + " jobs run in the background against the limit " + runtime.manager.jobsMax + " (DANACO_TOOLS_SHELL_JOBS_MAX); new background=true jobs will be refused until the excess ones finish or are stopped (Jobs action=stop).";
  const text = line + "\n" + hint + (out.text !== "" ? "\n--- output so far ---\n" + out.text : "");
  const data: Record<string, unknown> = {
    jobId: job.jobId, state: "running", background: true, cwd: request.cwd, stdoutPath: job.stdoutPath, stderrPath: job.stderrPath,
    truncated: out.truncated, timedOut: false, shell: request.shell,
  };
  const view = commandView({ title: tool + " · " + mask(request.command).slice(0, 80), headline: line, severity: "info", entries: entriesOf(data, ["jobId", "cwd", "shell"]), lines: tailLines(out.text, settings.TAIL_LINES), running: true });
  return toolResult(view, text, data);
}

/** Zadanie uruchomione z `background=true`: tekst `JOB job-N`. */
function backgroundResult(job: Job, request: ShellRequest, tool: string): ToolResult {
  const data = { jobId: job.jobId, cwd: request.cwd, stdoutPath: job.stdoutPath, stderrPath: job.stderrPath, state: "running", truncated: false };
  const line = "JOB " + job.jobId;
  return toolResult(noticeView(tool + " · " + mask(request.command).slice(0, 80), line), line, data);
}

/**
 * Wywołanie anulowane przez klienta: grupa procesów zatrzymana; tekst `STOP job-N cancelled by
 * client`.
 */
async function cancelledResult(runtime: ShellRuntime, job: Job, request: ShellRequest, tool: string): Promise<ToolResult> {
  await runtime.manager.stop(job, "TERM", runtime.settings.CANCEL_GRACE_S);
  const line = "STOP " + job.jobId + " cancelled by client";
  return toolResult(noticeView(tool + " · " + mask(request.command).slice(0, 80), line, "warning"), line, { jobId: job.jobId, state: "stopped", cancelled: true });
}

// --- Rezerwowe wyniki poleceń sesji ---
/** Nazwa sygnału z numeru (`15` → `TERM`); nieznany numer daje sam numer. */
function signalNameOf(number: number): string {
  const entry = Object.entries(os.constants.signals as Record<string, number>).find(([, value]) => value === number);
  return entry === undefined ? String(number) : entry[0].replace(/^SIG/, "");
}

/**
 * `result.json` polecenia, po którym proces powłoki zakończył pracę (`exit`, `set -e`, sygnał,
 * stop).
 */
function sessionFailure(code: number, job: Job, now: number): JobResult {
  const stopped = fs.existsSync(path.join(job.directory, "stop"));
  let exitCode: number;
  let signal = "";
  if (code < 0) {
    exitCode = 128 - code;
    signal = signalNameOf(-code);
  } else exitCode = code - 1000;
  return { exitCode, signal, timedOut: false, stopped, usage: {}, ended: now, durationMs: Math.floor(now - job.meta.started) };
}

/** Rezerwowy `result.json`, gdy powłoka zgłosiła koniec polecenia, ale nie zapisała wyniku. */
function missingResult(code: number, job: Job, now: number): JobResult {
  return { exitCode: code, signal: "", timedOut: false, stopped: false, usage: {}, ended: now, durationMs: Math.floor(now - job.meta.started), runnerError: "result.json was not written by the session shell" };
}

/** Odnośniki do pełnego wyjścia: stdout zawsze, stderr gdy osobny i niepusty. */
function outputFiles(job: Job): string[] {
  const files = [job.stdoutPath];
  if (job.stderrPath !== job.stdoutPath && fileSize(job.stderrPath) > 0) files.push(job.stderrPath);
  return files;
}

export { failureLine, compose, sessionEndCwd, foregroundData, entriesOf, finishedResult, handedOffResult, backgroundResult, cancelledResult, sessionFailure, missingResult, outputFiles, signalNameOf };
