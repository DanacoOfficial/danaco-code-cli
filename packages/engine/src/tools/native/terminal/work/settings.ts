// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/settings.ts
// Responsibility:   moduł definiuje wartości domyślne ustawień narzędzi Work i Monitor oraz odczytuje te ustawienia z konfiguracji produktu.
// Dependencies:     moduł korzysta z rdzenia narzędzi.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { EnvSource } from "../../core/index.ts";

/** Ustawienia Operatora dla narzędzi Work i Monitor; agent nie ma parametru, który je znosi. */
interface WorkSettings {
  listFoldS: number;
  /** Najwyższa liczba ostatnio zakończonych zadań w wykazie domyślnym; nadwyżka trafia do licznika. */
  listFinishedMax: number;
  listMax: number;
  /** Sekundy bez wyjścia, po których działające zadanie ma stan STALL. */
  stallS: number;
  readMaxBytes: number;
  summaryLines: number;
  filterMax: number;
  progressRegex: string;
  /** Sterowanie Operatora z narzędzia: `ask` pyta bramkę uprawnień, `off` odrzuca. */
  operatorControl: "ask" | "off";
  keepInput: boolean;
  inputsMax: number;
  monitorMax: number;
  monitorPollMs: number;
  monitorIntervalS: number;
  monitorIntervalMinS: number;
  monitorLines: number;
  monitorLinesMax: number;
  monitorReadBytes: number;
}

const PREFIX = "DANACO_CODE_CLI_TOOLS_TERMINAL_";

/** Domyślne wartości ustawień narzędzi Work i Monitor. */
const WORK_DEFAULTS: WorkSettings = {
  listFoldS: 600,
  listFinishedMax: 5,
  listMax: 30,
  stallS: 300,
  readMaxBytes: 1_048_576,
  summaryLines: 5,
  filterMax: 200,
  progressRegex: "",
  operatorControl: "ask",
  keepInput: true,
  inputsMax: 500,
  monitorMax: 8,
  monitorPollMs: 500,
  monitorIntervalS: 30,
  monitorIntervalMinS: 1,
  monitorLines: 50,
  monitorLinesMax: 500,
  monitorReadBytes: 262_144,
};

function integer(env: EnvSource, name: string, fallback: number, minimum: number): number {
  const raw = env[PREFIX + name];
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  return Math.max(minimum, Number.parseInt(raw.trim(), 10));
}

function flag(env: EnvSource, name: string, fallback: boolean): boolean {
  const raw = env[PREFIX + name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return fallback;
  return !["0", "false", "off", "nie"].includes(raw);
}

/**
 * Odczytuje ustawienia narzędzi Work i Monitor ze środowiska, stosując wartości domyślne dla ustawień nieokreślonych lub niepoprawnych.
 *
 * @param env Mapa zmiennych środowiska.
 * @returns Ustawienia narzędzi Work i Monitor.
 */
function readWorkSettings(env: EnvSource): WorkSettings {
  const base = WORK_DEFAULTS;
  return {
    listFoldS: integer(env, "WORK_LIST_FOLD_S", base.listFoldS, 0),
    listFinishedMax: integer(env, "WORK_LIST_FINISHED_MAX", base.listFinishedMax, 0),
    listMax: integer(env, "WORK_LIST_MAX", base.listMax, 1),
    stallS: integer(env, "WORK_STALL_S", base.stallS, 1),
    readMaxBytes: integer(env, "WORK_READ_MAX_BYTES", base.readMaxBytes, 1024),
    summaryLines: integer(env, "WORK_SUMMARY_LINES", base.summaryLines, 1),
    filterMax: integer(env, "WORK_FILTER_MAX", base.filterMax, 1),
    progressRegex: env[PREFIX + "WORK_PROGRESS_REGEX"] ?? base.progressRegex,
    operatorControl: env[PREFIX + "WORK_OPERATOR_CONTROL"]?.trim().toLowerCase() === "off" ? "off" : "ask",
    keepInput: flag(env, "WORK_KEEP_INPUT", base.keepInput),
    inputsMax: integer(env, "WORK_INPUTS_MAX", base.inputsMax, 1),
    monitorMax: integer(env, "MONITOR_MAX", base.monitorMax, 1),
    monitorPollMs: integer(env, "MONITOR_POLL_MS", base.monitorPollMs, 20),
    monitorIntervalS: integer(env, "MONITOR_INTERVAL_S", base.monitorIntervalS, 0),
    monitorIntervalMinS: integer(env, "MONITOR_INTERVAL_MIN_S", base.monitorIntervalMinS, 0),
    monitorLines: integer(env, "MONITOR_LINES", base.monitorLines, 1),
    monitorLinesMax: integer(env, "MONITOR_LINES_MAX", base.monitorLinesMax, 1),
    monitorReadBytes: integer(env, "MONITOR_READ_BYTES", base.monitorReadBytes, 1024),
  };
}

export { WORK_DEFAULTS, readWorkSettings };
export type { WorkSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
