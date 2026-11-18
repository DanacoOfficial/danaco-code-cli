// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł runnera zadań. Odpowiada za osobny proces nadzorujący jedno zadanie: uruchamia polecenie
// w nowej sesji procesów (jeden sygnał do grupy zatrzymuje całość), pilnuje limitu czasu,
// przekazuje sygnały i zapisuje `result.json`, dzięki czemu zadanie przeżywa proces Danaco Code.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { systemClock } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import { readJson, writeJson } from "./files.ts";
import { TIMEOUT_EXIT, hasLimits, limitPrefix } from "./job.ts";
import type { JobLimits, JobResult } from "./job.ts";

// --- Specyfikacja zadania czytana z `spec.json` ---
/**
 * Treść `spec.json`: interpreter, skrypt, katalog, limit czasu, pliki wyjścia i wejścia, limity.
 */
interface RunnerSpec {
  argv: string[];
  script: string;
  cwd: string;
  timeout_s: number;
  stdout: string;
  stderr: string;
  merge: boolean;
  stdin: string;
  limits: JobLimits;
  term_grace_s: number;
}

/** Wartości domyślne pól specyfikacji. */
const SPEC_DEFAULTS: RunnerSpec = {
  argv: [], script: "", cwd: "", timeout_s: 0, stdout: "", stderr: "", merge: false, stdin: "", limits: {}, term_grace_s: 5,
};

/** Ścieżka tego modułu do uruchomienia jako osobny proces (`bun runner.ts run <katalog>`). */
const RUNNER_PATH = fileURLToPath(new URL("./runner.ts", import.meta.url));

// --- Wynik końca procesu potomnego ---
/** Zakończenie potomka: kod wyjścia albo nazwa sygnału. */
interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

/** Numer sygnału z nazwy (`SIGTERM` → 15); nieznana nazwa daje 0. */
function signalNumber(name: NodeJS.Signals | string | null): number {
  if (name === null) return 0;
  const number = (os.constants.signals as Record<string, number>)[name];
  return number ?? 0;
}

/** Kod w stylu powłoki i nazwa sygnału bez `SIG`: śmierć od sygnału daje 128+N. */
function decodeExit(exit: Exit): [number, string] {
  if (exit.signal !== null) return [128 + signalNumber(exit.signal), exit.signal.replace(/^SIG/, "")];
  return [exit.code ?? 1, ""];
}

/** Wysyła sygnał całej grupie procesów; brak grupy albo brak prawa jest pomijany. */
function killGroup(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch {
    return;
  }
}

// --- Uruchomienie polecenia ---
/** Składa `argv` z limitami: wrapper `bash -c 'ulimit…; exec "$@"'` przed interpreterem. */
function buildArgv(spec: RunnerSpec): string[] {
  const base = spec.argv.length > 0 ? spec.argv : ["bash", "-c"];
  if (!hasLimits(spec.limits)) return [...base, spec.script];
  return ["bash", "-c", limitPrefix(spec.limits) + 'exec "$@"', "bash", ...base, spec.script];
}

/**
 * Proces nadzorujący zadanie: uruchamia polecenie w nowej sesji, zapisuje `pgid`, po
 * `timeout_s` wysyła TERM grupie, po zwłoce KILL; każdy błąd trafia do `result.json`
 * (`runnerError`), więc runner nie ginie bez wyniku. Zwraca kod wyjścia runnera (0).
 */
async function runnerMain(directory: string, clock: Clock = systemClock): Promise<number> {
  const spec: RunnerSpec = { ...SPEC_DEFAULTS, ...((readJson(path.join(directory, "spec.json")) ?? {}) as Partial<RunnerSpec>) };
  const started = clock.now();
  const result: JobResult = { exitCode: 127, signal: "", timedOut: false, stopped: false, usage: {}, ended: 0, durationMs: 0 };
  let interrupted = false;
  const cancels: Array<() => void> = [];
  try {
    const stdoutFd = fs.openSync(spec.stdout, "a", 0o600);
    const stderrFd = spec.merge ? stdoutFd : fs.openSync(spec.stderr, "a", 0o600);
    const stdinFd = fs.openSync(spec.stdin !== "" ? spec.stdin : "/dev/null", "r");
    const argv = buildArgv(spec);
    const child = spawn(argv[0] ?? "bash", argv.slice(1), {
      cwd: spec.cwd !== "" ? spec.cwd : undefined,
      stdio: [stdinFd, stdoutFd, stderrFd],
      detached: true,
    });
    const exit = await new Promise<Exit>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal }));
      if (child.pid === undefined) return;
      const pgid = child.pid;
      writeJson(path.join(directory, "pgid"), { pgid });
      for (const name of ["SIGTERM", "SIGINT", "SIGHUP"] as const)
        process.on(name, () => {
          interrupted = true;
          killGroup(pgid, name);
        });
      if (spec.timeout_s > 0)
        cancels.push(
          clock.setTimeout(() => {
            result.timedOut = true;
            killGroup(pgid, "SIGTERM");
            cancels.push(clock.setTimeout(() => killGroup(pgid, "SIGKILL"), spec.term_grace_s * 1000));
          }, spec.timeout_s * 1000),
        );
    });
    for (const cancel of cancels) cancel();
    fs.closeSync(stdinFd);
    fs.closeSync(stdoutFd);
    if (!spec.merge) fs.closeSync(stderrFd);
    const [code, name] = decodeExit(exit);
    result.exitCode = result.timedOut ? TIMEOUT_EXIT : code;
    result.signal = name;
    const stopped = fs.existsSync(path.join(directory, "stop"));
    result.stopped = stopped || (interrupted && !result.timedOut);
    if (result.timedOut || result.stopped) killGroup(child.pid ?? 0, "SIGKILL");
  } catch (failure) {
    for (const cancel of cancels) cancel();
    const error = failure as Error;
    result.exitCode = 127;
    result.runnerError = error.name + ": " + error.message;
  }
  result.ended = clock.now();
  result.durationMs = Math.floor(result.ended - started);
  writeJson(path.join(directory, "result.json"), { ...result });
  return 0;
}

// --- Wejście procesu `bun runner.ts run <katalog>` ---
if (import.meta.main) {
  const [mode, directory] = process.argv.slice(2);
  if (mode === "run" && directory !== undefined) {
    runnerMain(directory).then((code) => process.exit(code));
  } else {
    process.stderr.write("Usage: runner.ts run <job directory>\n");
    process.exit(2);
  }
}

export { RUNNER_PATH, runnerMain, buildArgv, decodeExit, killGroup };
export type { RunnerSpec };
