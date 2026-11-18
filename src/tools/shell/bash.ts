// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł narzędzia Bash. Odpowiada za wykonanie polecenia w trwałej powłoce sesji (pierwszy plan
// do FOREGROUND_S, potem przekazanie w tło bez przerywania), start zadań w tle z odtworzonym
// stanem sesji, obsługę anulowania i bramki uprawnień oraz definicję narzędzia.

import fs from "node:fs";
import path from "node:path";
import { sleep } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import { progress, viewModel } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { isProtected, mask } from "./guard.ts";
import type { Job } from "./job.ts";
import { JobLimit } from "./manager.ts";
import { parseShellRequest } from "./request.ts";
import type { Input, ShellRequest } from "./request.ts";
import { backgroundResult, cancelledResult, finishedResult, handedOffResult, missingResult, sessionFailure } from "./results.ts";
import { bashDescription, bashSchema } from "./schema.ts";
import { SessionBusy, shellQuote } from "./session.ts";
import type { ShellSession } from "./session.ts";
import { FOREGROUND_S } from "./settings.ts";
import type { ShellSettings } from "./settings.ts";
import { childEnvironment, recordedShellCwd, runtimeFor, sessionShellCwd } from "./state.ts";
import type { ShellRuntime } from "./state.ts";
import { hhmmss } from "./text.ts";
import { fileLines } from "./files.ts";

// --- Oczekiwanie z anulowaniem i postępem ---
/**
 * Czeka na `promise` najwyżej `timeoutMs`: `true` gdy spełniona, `false` po czasie, `null` gdy
 * sygnał anulowania przerwał oczekiwanie.
 */
function waitUnlessCancelled(promise: Promise<void>, timeoutMs: number, signal: AbortSignal, clock: Clock): Promise<boolean | null> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(null);
      return;
    }
    const cancel = clock.setTimeout(() => finish(false), Math.max(0, timeoutMs));
    const onAbort = (): void => finish(null);
    let settled = false;
    function finish(value: boolean | null): void {
      if (settled) return;
      settled = true;
      cancel();
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    }
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(() => finish(true), () => finish(true));
  });
}

/** Etykieta postępu: zamaskowana etykieta zadania albo początek polecenia. */
function tickerLabel(request: ShellRequest): string {
  return mask(request.label) || mask(request.command).split(/\s+/).join(" ").slice(0, 40);
}

/**
 * Opis postępu polecenia: etykieta, czas i liczba wierszy wyjścia zebranych do tej pory oraz
 * procent z `progress_regex` (ostatni znany, gdy trafienie wypadło z przeszukiwanego końca).
 */
function progressMessage(runtime: ShellRuntime, job: Job, label: string, startedMonotonic: number, memory: { percent: number | null }): string {
  const settings = runtime.settings;
  const paths = job.meta.merge_stderr ? [job.stdoutPath] : [job.stdoutPath, job.stderrPath];
  const elapsed = hhmmss((runtime.manager.clock.monotonicNow() - startedMonotonic) / 1000);
  let text = label + " · " + elapsed;
  if (paths.every((file) => fs.existsSync(file) && fs.statSync(file).size <= settings.PROGRESS_COUNT_MAX_BYTES))
    text += " · " + paths.reduce((sum, file) => sum + fileLines(file), 0) + " lines";
  const percent = job.progressPercent(settings.PROGRESS_REGEX_MAX_CHARS, settings.PROGRESS_WINDOW) ?? memory.percent;
  memory.percent = percent;
  return percent === null ? text : text + " · " + percent + " %";
}

/** Uruchamia cykliczne wysyłanie widoku postępu co `intervalMs`; zwraca funkcję zatrzymującą. */
function startTicker(context: ToolContext, message: () => string, intervalMs: number): () => void {
  let active = true;
  let cancel = (): void => undefined;
  const tick = (): void => {
    if (!active) return;
    context.emit(viewModel(progress(0, undefined, message())));
    cancel = context.clock.setTimeout(tick, intervalMs);
  };
  cancel = context.clock.setTimeout(tick, intervalMs);
  return () => {
    active = false;
    cancel();
  };
}

// --- Zadania w tle i czekanie do końca ---
/**
 * Zadanie w tle z zatwierdzonego żądania (Bash background, rerun): stan powłoki odtwarzany
 * preludium.
 */
function startJob(runtime: ShellRuntime, request: ShellRequest, rerunOf = ""): Job {
  let prelude = runtime.pool.prelude(request.shell);
  if (prelude !== "" && Object.keys(request.extraEnv).length > 0)
    prelude += "\n" + Object.entries(request.extraEnv).map(([name, value]) => "export " + name + "=" + shellQuote(value) + "; ").join("") + "true";
  return runtime.manager.start(request.command, {
    cwd: request.cwd, env: childEnvironment(runtime, request.extraEnv), timeout_s: request.timeoutS, stdin_text: request.stdinText,
    stdin_file: request.stdinFile || null, merge_stderr: request.mergeStderr, label: request.label, limits: request.limits,
    background: request.background, extra_env: request.extraEnv, rerun_of: rerunOf, progress_regex: request.progressRegex, notify: request.notify, prelude,
  });
}

/** Trzyma wywołanie do końca zadania (`FOLLOW=true`) z postępem; anulowanie zatrzymuje zadanie. */
async function followedResult(runtime: ShellRuntime, job: Job, request: ShellRequest, tool: string, context: ToolContext, notes: string[] = []): Promise<ToolResult> {
  const memory = { percent: null as number | null };
  const startedMonotonic = context.clock.monotonicNow();
  const label = tickerLabel(request);
  const stop = startTicker(context, () => progressMessage(runtime, job, label, startedMonotonic, memory), 1000);
  try {
    while (!runtime.manager.refresh(job).finished) {
      if (context.signal.aborted) return await cancelledResult(runtime, job, request, tool);
      await runtime.manager.waitDone(job, 1000, context.signal);
    }
  } finally {
    stop();
  }
  return finishedResult(runtime, job, request, ["job " + job.jobId + " ran in the background", ...notes], tool);
}

/**
 * Limit całego zadania (`timeout_s`) dla polecenia sesji przekazanego w tło: po upływie czasu TERM.
 */
function enforceJobLimit(runtime: ShellRuntime, job: Job, timeoutS: number, startedMonotonic: number): void {
  if (timeoutS <= 0) return;
  const clock = runtime.manager.clock;
  const remaining = Math.max(0, timeoutS * 1000 - (clock.monotonicNow() - startedMonotonic));
  clock.setTimeout(() => {
    if (runtime.manager.refresh(job).finished) return;
    void runtime.manager.stop(job, "TERM", runtime.settings.CANCEL_GRACE_S);
  }, remaining, { unref: true });
}

// --- Polecenie w trwałej powłoce ---
/**
 * Pobiera wolną powłokę `request.shell` (do trzech prób, gdy w czasie czekania odłączyła się albo
 * zginęła).
 */
async function acquireShell(runtime: ShellRuntime, request: ShellRequest, sessionCwd: string, notes: string[]): Promise<ShellSession> {
  const settings = runtime.settings;
  for (let attempt = 0; attempt < 3; attempt++) {
    let shell: ShellSession;
    let reason: string;
    try {
      [shell, reason] = await runtime.pool.get(request.shell, () => childEnvironment(runtime), sessionCwd, settings.READY_TIMEOUT_S * 1000);
    } catch (failure) {
      throw new ToolError("unavailable", "Failed to start the session shell: " + (failure as Error).message, "Retry the call with restart=true.");
    }
    if (reason === "restored") notes.push("new shell " + request.shell + " restored from the state snapshot (the previous one exited or runs in the background)");
    try {
      await shell.acquire(FOREGROUND_S * 1000);
    } catch (failure) {
      const busy = failure instanceof SessionBusy && failure.message !== "" ? failure.message : "another command";
      throw new ToolError("limit", "Shell " + request.shell + " is running " + busy + ".", "Check the state (Jobs action=status job_id=" + busy + '), use another shell (shell="second") or run the command with background=true.');
    }
    if (!shell.detached && shell.alive()) return shell;
    shell.release();
  }
  throw new ToolError("unavailable", "Shell " + request.shell + " is not available.", "Retry the call.");
}

/**
 * Polecenie pierwszego planu w trwałej powłoce; po `FOREGROUND_S` zostaje w tle jako zadanie Jobs.
 */
async function runInSession(runtime: ShellRuntime, request: ShellRequest, context: ToolContext): Promise<ToolResult> {
  const { manager, pool, settings } = runtime;
  const notes: string[] = [];
  if (request.restart) {
    await pool.reset(request.shell);
    notes.push("shell " + request.shell + " restarted (restart=true)");
  }
  const recorded = recordedShellCwd(runtime, request.shell);
  const sessionCwd = sessionShellCwd(runtime, request.shell) || manager.getCwd(process.cwd());
  const leaveProtected = recorded !== "" && isProtected(recorded, settings, runtime.env) ? sessionCwd : "";
  const shell = await acquireShell(runtime, request, sessionCwd, notes);
  let job: Job;
  try {
    job = manager.beginExternal(request.command, shell.pid, {
      cwd: request.cwd, env: {}, timeout_s: request.timeoutS, stdin_text: request.stdinText, stdin_file: request.stdinFile || null,
      merge_stderr: request.mergeStderr, label: request.label, background: false, extra_env: request.extraEnv, progress_regex: request.progressRegex, notify: request.notify,
    });
  } catch (failure) {
    shell.release();
    throw failure;
  }
  const ended: number[] = [];
  let resolveFinished: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });
  let isFinished = false;
  const onDone = (code: number): void => {
    const now = manager.clock.now();
    if (code >= 1000 || code < 0) ended.push(code);
    if (ended.length === 0 && !fs.existsSync(path.join(job.directory, "result.json")))
      notes.push("missing result.json of the command: a shell helper function was shadowed; the exit code comes from the end signal");
    manager.finishExternal(job, ended.length > 0 ? sessionFailure(code, job, now) : missingResult(code, job, now));
    shell.release();
    isFinished = true;
    resolveFinished();
  };
  try {
    shell.run(job, { oneOffCwd: request.oneOffCwd ? request.cwd : "", oneOffEnv: request.extraEnv, mergeStderr: request.mergeStderr, onDone, startCwd: leaveProtected, limits: request.limits });
  } catch (failure) {
    manager.finishExternal(job, sessionFailure(1001, job, manager.clock.now()));
    shell.release();
    await pool.discard(request.shell, shell);
    throw new ToolError("unavailable", "The session shell did not accept the command: " + (failure as Error).message, "Retry the call.");
  }
  const startedMonotonic = context.clock.monotonicNow();
  const memory = { percent: null as number | null };
  const label = tickerLabel(request);
  const stopTicker = startTicker(context, () => progressMessage(runtime, job, label, startedMonotonic, memory), 1000);
  const done = await waitUnlessCancelled(finished, FOREGROUND_S * 1000, context.signal, context.clock);
  stopTicker();
  if (done === null) return cancelledResult(runtime, job, request, "Bash");
  if (!done && !isFinished) {
    shell.detach();
    manager.detachExternal(job);
    enforceJobLimit(runtime, job, request.timeoutS, startedMonotonic);
    if (!settings.FOLLOW) return handedOffResult(runtime, job, request, "Bash");
    return followedResult(runtime, job, request, "Bash", context, notes);
  }
  manager.refresh(job);
  if (ended.length > 0) notes.push("the shell exited; the next command gets a new shell from the state snapshot taken before this command");
  return finishedResult(runtime, job, request, notes, "Bash");
}

// --- Bramka uprawnień i powiadomienia o końcu zadań ---
/** Pyta bramkę uprawnień o zgodę na wykonanie; odmowa albo pytanie bez zgody daje `permission`. */
async function requireExec(context: ToolContext, tool: string, input: Input, target: string): Promise<void> {
  const decision = await context.permission({ tool, sideEffects: "exec", input, target });
  if (decision.behavior === "allow") return;
  throw new ToolError("permission", decision.reason ?? "Permission for " + tool + " was not granted.", "Ask the operator to allow the call or change the command.");
}

/**
 * Wysyła widoki o zakończonych zadaniach w tle według ich trybu `notify` (exit zawsze, error tylko
 * kod ≠ 0).
 */
function flushNotifications(runtime: ShellRuntime, context: ToolContext): void {
  const finished = runtime.finished.splice(0);
  for (const job of finished) {
    if (!job.meta.background) continue;
    const mode = job.meta.notify;
    const failed = job.exitCode !== 0;
    if (mode === "none" || (mode === "error" && !failed)) continue;
    const lines = fileLines(job.stdoutPath) + (job.meta.merge_stderr ? 0 : fileLines(job.stderrPath));
    const seconds = Math.floor(job.durationMs(runtime.manager.clock.now()) / 1000);
    const text = job.jobId + " finished: code " + (job.exitCode === null ? "none" : job.exitCode) + ", " + hhmmss(seconds) + ", " + lines + " lines" + (job.meta.label !== "" ? " · " + mask(job.meta.label) : "");
    context.emit(viewModel({ kind: "panel", title: "Jobs", severity: failed ? "warning" : "info", props: { body: text } }));
  }
}

// --- Definicja narzędzia ---
/** Buduje definicję narzędzia Bash z granicami schematu z ustawień. */
function createBashTool(settings: ShellSettings): ToolDefinition {
  return {
    name: "Bash",
    title: "Bash shell",
    description: bashDescription(settings),
    inputSchema: bashSchema(settings),
    sideEffects: "exec",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      const runtime = runtimeFor(context);
      flushNotifications(runtime, context);
      const request = parseShellRequest(input, runtime);
      await requireExec(context, "Bash", input, request.command);
      if (!request.background) return runInSession(runtime, request, context);
      let job: Job;
      try {
        job = startJob(runtime, request);
      } catch (failure) {
        if (failure instanceof JobLimit) throw new ToolError("limit", failure.message, "Stop an unneeded job: Jobs with action=stop, or wait.");
        throw failure;
      }
      await sleep(0, context.clock);
      if (runtime.settings.FOLLOW) return followedResult(runtime, job, request, "Bash", context);
      return backgroundResult(job, request, "Bash");
    },
  };
}

export { createBashTool, runInSession, startJob, followedResult, waitUnlessCancelled, startTicker, progressMessage, tickerLabel, requireExec, flushNotifications, enforceJobLimit };
