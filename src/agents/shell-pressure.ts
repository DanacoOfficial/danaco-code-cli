// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontrola presji powłoki: zbiera procesy osierocone i zombie oraz ogranicza ich liczbę do limitu,
// jak odpowiednik presji powłoki z przełącznikiem wyłączenia.

import type { ShellPressureConfig } from "./shared-types.ts";

const DEFAULT_SHELL_PRESSURE_CONFIG: ShellPressureConfig = {
  enabled: true,
  maxProcesses: 32,
  reapIdleMs: 300000,
};

type ProcessStateKind = "running" | "sleeping" | "zombie" | "stopped";

interface ProcessSample {
  pid: number;
  state: ProcessStateKind;
  lastActivityMs: number;
  group?: number;
  protectedProcess?: boolean;
}

type ReapReason = "zombie" | "idle" | "over-cap";

interface ReapTarget {
  pid: number;
  reason: ReapReason;
}

interface ReapPlan {
  enabled: boolean;
  targets: ReapTarget[];
  remaining: number;
}

interface ProcessProbe {
  list(): ProcessSample[];
  reap(target: ReapTarget): boolean;
}

interface ReapReport {
  enabled: boolean;
  reaped: ReapTarget[];
  failed: number[];
  remaining: number;
}

function idleReached(sample: ProcessSample, reapIdleMs: number, nowMs: number): boolean {
  return reapIdleMs > 0 && sample.state !== "zombie" && nowMs - sample.lastActivityMs >= reapIdleMs;
}

/**
 * Plan zbiórki: zombie zawsze, potem procesy bezczynne ponad próg, na końcu nadmiar ponad limit od
 * najdawniej aktywnych. Procesy chronione (np. dołączone) nie są wybierane.
 */
function selectReapable(samples: ProcessSample[], config: ShellPressureConfig, nowMs: number): ReapPlan {
  if (!config.enabled) return { enabled: false, targets: [], remaining: samples.length };
  const live = samples.filter((sample) => sample.protectedProcess !== true);
  const chosen = new Set<number>();
  const targets: ReapTarget[] = [];
  for (const sample of live) if (sample.state === "zombie") add(targets, chosen, sample.pid, "zombie");
  for (const sample of live) if (!chosen.has(sample.pid) && idleReached(sample, config.reapIdleMs, nowMs)) add(targets, chosen, sample.pid, "idle");
  const survivors = live.filter((sample) => !chosen.has(sample.pid)).sort((a, b) => a.lastActivityMs - b.lastActivityMs);
  const over = config.maxProcesses > 0 ? survivors.length - config.maxProcesses : 0;
  for (let index = 0; index < over; index += 1) {
    const victim = survivors[index];
    if (victim !== undefined) add(targets, chosen, victim.pid, "over-cap");
  }
  return { enabled: true, targets, remaining: samples.length - targets.length };
}

function add(targets: ReapTarget[], chosen: Set<number>, pid: number, reason: ReapReason): void {
  targets.push({ pid, reason });
  chosen.add(pid);
}

/** Wykonuje plan zbiórki przez port procesów; wyłączona kontrola nie rusza żadnego procesu. */
function applyShellPressure(
  probe: ProcessProbe,
  config: ShellPressureConfig = DEFAULT_SHELL_PRESSURE_CONFIG,
  nowMs: number,
): ReapReport {
  const plan = selectReapable(probe.list(), config, nowMs);
  if (!plan.enabled) return { enabled: false, reaped: [], failed: [], remaining: plan.remaining };
  const reaped: ReapTarget[] = [];
  const failed: number[] = [];
  for (const target of plan.targets) {
    if (probe.reap(target)) reaped.push(target);
    else failed.push(target.pid);
  }
  return { enabled: true, reaped, failed, remaining: plan.remaining + failed.length };
}

export {
  DEFAULT_SHELL_PRESSURE_CONFIG,
  applyShellPressure,
  idleReached,
  selectReapable,
};
export type {
  ProcessProbe,
  ProcessSample,
  ProcessStateKind,
  ReapPlan,
  ReapReason,
  ReapReport,
  ReapTarget,
};
