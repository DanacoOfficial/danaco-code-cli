// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/runner.ts
// Responsibility:   moduł zawiera program wykonawczy uruchamiany przez Danaco na maszynach chmury (polecenie `danaco-code runner`). Program rejestruje się w bramie danaco-code, odpytuje ją o przydzielone sesje, dla każdej sesji pobiera konfigurację, uruchamia proces sesji w osobnym katalogu roboczym, prowadzi go do końca, zgłasza zwolnienie albo błąd uruchomienia i usuwa katalog roboczy. Gdy brama nakaże powrót maszyny do stanu początkowego, program wyrejestrowuje się i kończy pracę, a maszyna wraca do stanu początkowego poza Code CLI. Klient nigdy nie zna adresu maszyny.
// Dependencies:     klient bramy, pętla sesji, fabryka procesów sesji oraz moduły node:fs, node:os i node:path.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, rmSync } from "node:fs";
import { arch, hostname, platform } from "node:os";
import { join } from "node:path";
import { CloudAuthError } from "./client.ts";
import type { CodeApiClient } from "./client.ts";
import type { FailureKind, ReleaseOutcome, RunnerAssignment } from "./contract.ts";
import { CloudUnavailableError, UNAVAILABLE_EXIT_CODE } from "./endpoint.ts";
import type { SessionProcessFactory } from "./process.ts";
import type { RunnerMetrics } from "./runner-health.ts";
import { runSessionWorker } from "./session-worker.ts";
import type { SessionWorkerOptions } from "./session-worker.ts";

/** Interfejs opisuje opcje programu wykonawczego. */
interface RunnerOptions {
  readonly api: CodeApiClient;
  readonly factory: SessionProcessFactory;
  readonly workDir: string;
  readonly version: string;
  readonly log: (line: string) => void;
  readonly signal?: AbortSignal;
  readonly name?: string;
  readonly environmentId?: string;
  readonly maxSessions?: number;
  readonly pollWaitMs?: number;
  readonly worker?: Pick<SessionWorkerOptions, "pollWaitMs" | "heartbeatMs">;
  /** Liczniki czytane przez serwer stanu; pętla je uzupełnia. */
  readonly metrics?: RunnerMetrics;
}

/** Stała zawiera kod wyjścia programu wykonawczego po poprawnym zakończeniu pracy. */
const EXIT_OK = 0;

/** Stała zawiera kod wyjścia programu wykonawczego po błędzie uwierzytelnienia albo błędzie bramy. */
const EXIT_FAILED = 1;

/** Stała zawiera kod wyjścia programu wykonawczego, gdy usługa jest niedostępna („do dokończenia”). */
const EXIT_UNAVAILABLE = UNAVAILABLE_EXIT_CODE;

/** Stała zawiera możliwości zgłaszane bramie przez program wykonawczy. */
const RUNNER_CAPABILITIES: readonly string[] = ["service-protocol", "workspace-per-session"];

/** Funkcja czeka podaną liczbę milisekund albo do przerwania. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}

/** Funkcja zamienia wynik pętli sesji na wynik zgłaszany bramie przy zwolnieniu sesji. */
function releaseOutcome(reason: string, exitCode: number): ReleaseOutcome {
  if (reason === "session_closed" || reason === "aborted") return "stopped";
  return reason === "exited" && exitCode === 0 ? "completed" : "failed";
}

/** Funkcja wybiera rodzaj błędu zgłaszany bramie dla niepowodzenia sesji. */
function failureKind(reason: string): FailureKind {
  return reason === "gateway_lost" ? "timeout" : "crash";
}

/** Funkcja prowadzi jedną przydzieloną sesję od pobrania konfiguracji do zwolnienia i zwraca informację, czy maszyna ma wrócić do stanu początkowego. */
async function handleAssignment(options: RunnerOptions, runnerId: string, assignment: RunnerAssignment): Promise<boolean> {
  const { api, log } = options;
  const sessionId = assignment.sessionId;
  const workspace = join(options.workDir, sessionId);
  try {
    mkdirSync(workspace, { recursive: true });
    const config = await api.getSessionRemote(sessionId, options.signal);
    const child = options.factory(
      {
        sessionId,
        cwd: config.cwd ?? workspace,
        ...(config.model === undefined ? {} : { model: config.model }),
        ...(config.permissionMode === undefined ? {} : { permissionMode: config.permissionMode }),
        ...(config.resumeLocalSessionId === undefined ? {} : { resumeLocalSessionId: config.resumeLocalSessionId }),
        environmentVariables: config.environmentVariables,
      },
      log,
    );
    const result = await runSessionWorker({
      api,
      sessionId,
      process: child,
      log,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...options.worker,
    });
    if (result.reason === "gateway_lost" || (result.reason === "exited" && result.exitCode !== 0)) {
      await api.reportFailure(runnerId, sessionId, `proces sesji zakończył się kodem ${result.exitCode} (${result.reason})`, failureKind(result.reason)).catch(() => false);
    }
    const outcome = releaseOutcome(result.reason, result.exitCode);
    if (options.metrics !== undefined) options.metrics[outcome === "failed" ? "failed" : "completed"] += 1;
    const released = await api.releaseSession(runnerId, sessionId, outcome, result.exitCode);
    return released.reset;
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : String(failure);
    log(`[runner] sesja ${sessionId} nie została uruchomiona: ${message}`);
    if (options.metrics !== undefined) options.metrics.failed += 1;
    await api.reportFailure(runnerId, sessionId, message, "setup").catch(() => false);
    return false;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

/**
 * Funkcja uruchamia program wykonawczy i zwraca kod wyjścia procesu: zero po zakończeniu pracy,
 * jeden po błędzie uwierzytelnienia albo błędzie bramy, a kod niedostępności usługi, gdy usługa nie istnieje.
 */
async function runRunner(options: RunnerOptions): Promise<number> {
  const { api, log } = options;
  const maxSessions = Math.max(1, options.maxSessions ?? 1);
  let registration;
  try {
    registration = await api.registerRunner(
      {
        name: options.name ?? hostname(),
        platform: platform(),
        arch: arch(),
        version: options.version,
        capabilities: RUNNER_CAPABILITIES,
        maxSessions,
        ...(options.environmentId === undefined ? {} : { environmentId: options.environmentId }),
      },
      options.signal,
    );
  } catch (failure) {
    log(failure instanceof Error ? failure.message : String(failure));
    return failure instanceof CloudUnavailableError ? EXIT_UNAVAILABLE : EXIT_FAILED;
  }
  const runnerId = registration.runnerId;
  const metrics = options.metrics;
  if (metrics !== undefined) {
    metrics.runnerId = runnerId;
    metrics.capacity = maxSessions;
  }
  const waitMs = options.pollWaitMs ?? registration.pollWaitMs;
  log(`[runner] zarejestrowano program wykonawczy ${runnerId} w środowisku ${registration.environmentId}`);

  const active = new Set<Promise<void>>();
  const state = { reset: false };
  let code: number = EXIT_OK;
  while (options.signal?.aborted !== true && !state.reset && code === EXIT_OK) {
    if (active.size >= maxSessions) {
      await Promise.race(active);
      continue;
    }
    let assignments: RunnerAssignment[];
    try {
      if (metrics !== undefined) metrics.polls += 1;
      assignments = await api.pollRunner(runnerId, maxSessions - active.size, waitMs, options.signal);
    } catch (failure) {
      if (options.signal?.aborted) break;
      if (metrics !== undefined) metrics.pollErrors += 1;
      log(`[runner] odpytanie bramy nie powiodło się: ${failure instanceof Error ? failure.message : String(failure)}`);
      if (failure instanceof CloudAuthError) code = EXIT_FAILED;
      else await pause(1000, options.signal);
      continue;
    }
    for (const assignment of assignments) {
      const running: Promise<void> = handleAssignment(options, runnerId, assignment)
        .then((resetRequested) => void (state.reset ||= resetRequested))
        .finally(() => {
          active.delete(running);
          if (metrics !== undefined) metrics.active = active.size;
        });
      active.add(running);
      if (metrics !== undefined) metrics.active = active.size;
    }
  }
  if (metrics !== undefined) metrics.stopping = true;
  await Promise.all(active);
  await api.deregisterRunner(runnerId, state.reset ? "reset" : "shutdown").catch(() => undefined);
  log(`[runner] wyrejestrowano program wykonawczy ${runnerId}${state.reset ? "; maszyna wraca do stanu początkowego" : ""}`);
  return code;
}

export { EXIT_FAILED, EXIT_OK, EXIT_UNAVAILABLE, RUNNER_CAPABILITIES, releaseOutcome, runRunner };
export type { RunnerOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
