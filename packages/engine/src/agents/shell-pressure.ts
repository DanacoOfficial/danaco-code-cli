// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/shell-pressure.ts
// Responsibility:   moduł kontroluje presję procesów powłoki: wybiera procesy zombie oraz bezczynne do zbiórki, ogranicza całkowitą liczbę procesów do limitu i wykonuje plan zbiórki przez port procesów. Mechanizm można wyłączyć przełącznikiem konfiguracji.
// Dependencies:     typ konfiguracji presji powłoki z modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ShellPressureConfig } from "./shared-types.ts";

/** To domyślna konfiguracja presji powłoki z włączoną kontrolą, limitem procesów oraz progiem bezczynności. */
const DEFAULT_SHELL_PRESSURE_CONFIG: ShellPressureConfig = {
  enabled: true,
  maxProcesses: 32,
  reapIdleMs: 300000,
};

/** To rodzaj stanu procesu: działający, uśpiony, zombie lub zatrzymany. */
type ProcessStateKind = "running" | "sleeping" | "zombie" | "stopped";

/**
 * To próbka stanu procesu: identyfikator procesu, stan, czas ostatniej aktywności, opcjonalna grupa
 * oraz opcjonalny znacznik procesu chronionego.
 */
interface ProcessSample {
  pid: number;
  state: ProcessStateKind;
  lastActivityMs: number;
  group?: number;
  protectedProcess?: boolean;
}

/** To przyczyna zbiórki procesu: stan zombie, bezczynność ponad próg lub nadmiar ponad limit. */
type ReapReason = "zombie" | "idle" | "over-cap";

/** To cel zbiórki: identyfikator procesu oraz przyczyna jego zbiórki. */
interface ReapTarget {
  pid: number;
  reason: ReapReason;
}

/** To plan zbiórki: znacznik włączenia kontroli, lista celów zbiórki oraz liczba procesów pozostałych. */
interface ReapPlan {
  enabled: boolean;
  targets: ReapTarget[];
  remaining: number;
}

/** To port procesów udostępniający odczyt próbek procesów oraz zbiórkę wskazanego celu. */
interface ProcessProbe {
  list(): ProcessSample[];
  reap(target: ReapTarget): boolean;
}

/**
 * Raport zbiórki: znacznik włączenia kontroli, lista zebranych celów, lista identyfikatorów procesów,
 * których zbiórka się nie powiodła, oraz liczba procesów pozostałych.
 */
interface ReapReport {
  enabled: boolean;
  reaped: ReapTarget[];
  failed: number[];
  remaining: number;
}

/**
 * Ustala, czy proces przekroczył próg bezczynności kwalifikujący go do zbiórki.
 *
 * @param sample Próbka stanu procesu.
 * @param reapIdleMs Próg bezczynności w milisekundach; wartość niedodatnia wyłącza zbiórkę z bezczynności.
 * @param nowMs Bieżący znacznik czasu w milisekundach.
 * @returns Wartość prawdziwa, gdy proces nie jest w stanie zombie i przekroczył próg bezczynności.
 */
function idleReached(sample: ProcessSample, reapIdleMs: number, nowMs: number): boolean {
  return reapIdleMs > 0 && sample.state !== "zombie" && nowMs - sample.lastActivityMs >= reapIdleMs;
}

/**
 * Buduje plan zbiórki procesów. Najpierw wybierane są procesy w stanie zombie, następnie procesy
 * bezczynne ponad próg, a na końcu nadmiar ponad limit, począwszy od najdawniej aktywnych. Procesy
 * oznaczone jako chronione nie są wybierane.
 *
 * @param samples Próbki stanu procesów.
 * @param config Konfiguracja presji powłoki; przy kontroli wyłączonej plan nie zawiera celów.
 * @param nowMs Bieżący znacznik czasu w milisekundach.
 * @returns Plan zbiórki z listą celów oraz liczbą procesów pozostałych.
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

/**
 * Wykonuje plan zbiórki przez port procesów. Przy kontroli wyłączonej nie jest zbierany żaden proces.
 *
 * @param probe Port procesów dostarczający próbki i wykonujący zbiórkę.
 * @param config Konfiguracja presji powłoki.
 * @param nowMs Bieżący znacznik czasu w milisekundach.
 * @returns Raport zbiórki z listą procesów zebranych oraz listą zbiórek nieudanych.
 * @remarks Metoda wykonuje zbiórkę procesów za pośrednictwem portu procesów.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
