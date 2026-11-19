// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource } from "../core/index.ts";

/** Ustawienia Operatora programu `cron` (zmienne `DANACO_TOOLS_CRON_<NAZWA>`). */
interface CronSettings {
  maxActive: number;
  minIntervalS: number;
  maxRuntimeS: number;
  timeoutS: number;
  misfireS: number;
  historyKeep: number;
  /** Okres ponowienia terminu nieprzyjętego przez wykonawcę. */
  retryS: number;
  consentEachRun: boolean;
}

const PREFIX = "DANACO_TOOLS_CRON_";

function integer(env: EnvSource, name: string, fallback: number, low: number, high: number): number {
  const raw = env[PREFIX + name];
  const value = raw === undefined || !/^[0-9]+$/.test(raw.trim()) ? fallback : Number(raw.trim());
  return Math.min(high, Math.max(low, value));
}

function flag(env: EnvSource, name: string): boolean {
  return ["1", "true", "yes", "on"].includes((env[PREFIX + name] ?? "").trim().toLowerCase());
}

function readCronSettings(env: EnvSource): CronSettings {
  const maxRuntimeS = integer(env, "MAX_RUNTIME_S", 86_400, 1, 604_800);
  return {
    maxActive: integer(env, "MAX_ACTIVE", 50, 1, 1000),
    minIntervalS: integer(env, "MIN_INTERVAL_S", 30, 1, 86_400),
    maxRuntimeS,
    timeoutS: Math.min(maxRuntimeS, integer(env, "TIMEOUT_S", 900, 1, 604_800)),
    misfireS: integer(env, "MISFIRE_S", 120, 1, 86_400),
    historyKeep: integer(env, "HISTORY_KEEP", 20, 5, 500),
    retryS: integer(env, "RETRY_S", 60, 1, 3600),
    consentEachRun: flag(env, "CONSENT_EACH_RUN"),
  };
}

export { readCronSettings };
export type { CronSettings };
