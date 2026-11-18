// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ustawień podsystemu cron. Odpowiada za grupę zmiennych TOOLS_CRON (limity, czasy,
// katalogi chronione) oraz za odczyt wartości z zastosowaniem dolnych i górnych granic.

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

// --- Grupa zmiennych TOOLS_CRON z wartościami domyślnymi pierwowzoru ---
/**
 * Grupa zmiennych podsystemu cron. Każda liczba z pierwowzoru jest tu zmienną z tą samą wartością
 * domyślną; nazwy pełne mają postać `DANACO_TOOLS_CRON_<NAZWA>`.
 */
const TOOLS_CRON = defineGroup("TOOLS_CRON", {
  MAX_JOBS: { kind: "number", fallback: 50 },
  TICK_S: { kind: "number", fallback: 1 },
  TIMEOUT_S: { kind: "number", fallback: 900 },
  MAX_TIMEOUT_S: { kind: "number", fallback: 86400 },
  KILL_GRACE_S: { kind: "number", fallback: 3 },
  EXIT_GRACE_S: { kind: "number", fallback: 1 },
  MISSED_GRACE_S: { kind: "number", fallback: 120 },
  MIN_INTERVAL_S: { kind: "number", fallback: 30 },
  MAX_INTERVAL_DAYS: { kind: "number", fallback: 366 },
  SEARCH_DAYS: { kind: "number", fallback: 1830 },
  MAX_COMMAND: { kind: "number", fallback: 4000 },
  MAX_TEXT: { kind: "number", fallback: 2000 },
  MAX_RUNS_LIMIT: { kind: "number", fallback: 100000 },
  MAX_NAME: { kind: "number", fallback: 80 },
  MAX_ID: { kind: "number", fallback: 64 },
  KEEP_LOGS_PER_JOB: { kind: "number", fallback: 10 },
  TAIL_LINES: { kind: "number", fallback: 5 },
  TAIL_LINE_CHARS: { kind: "number", fallback: 200 },
  PREVIEW_COMMAND_CHARS: { kind: "number", fallback: 120 },
  COMMAND_SHA_CHARS: { kind: "number", fallback: 16 },
  LOCK_WAIT_MS: { kind: "number", fallback: 5000 },
  LOCK_RETRY_MS: { kind: "number", fallback: 10 },
  PROTECTED_ROOTS: { kind: "list", fallback: ["/etc/danaco/secrets"] },
});

// --- Ustawienia po odczycie i normalizacji ---
/**
 * Ustawienia podsystemu w kształcie wygodnym dla kodu. Wartości są już przycięte do dozwolonych
 * granic: `maxJobs` co najmniej 1, `tickS` co najmniej 0,05, `timeoutS` między 1 a `maxTimeoutS`.
 */
interface CronSettings {
  maxJobs: number;
  tickS: number;
  timeoutS: number;
  maxTimeoutS: number;
  killGraceS: number;
  exitGraceS: number;
  missedGraceS: number;
  minIntervalS: number;
  maxIntervalS: number;
  searchDays: number;
  maxCommand: number;
  maxText: number;
  maxRunsLimit: number;
  maxName: number;
  maxId: number;
  keepLogsPerJob: number;
  tailLines: number;
  tailLineChars: number;
  previewCommandChars: number;
  commandShaChars: number;
  lockWaitMs: number;
  lockRetryMs: number;
  protectedRoots: string[];
}

/** Najmniejszy dopuszczalny okres obiegu wykonawcy w sekundach (jak w pierwowzorze). */
const MIN_TICK_S = 0.05;

/** Liczba sekund w dobie, używana do przeliczenia dni interwału. */
const SECONDS_PER_DAY = 86400;

/**
 * Czyta grupę `TOOLS_CRON` z przekazanego środowiska i normalizuje wartości: limit zadań co
 * najmniej 1, okres obiegu co najmniej 0,05 s, limit czasu polecenia od 1 s do górnej granicy,
 * pozostałe liczby zaokrąglone w dół do całkowitych tam, gdzie pierwowzór używa liczb całkowitych.
 */
function readCronSettings(env: EnvSource): CronSettings {
  const values = readGroup(TOOLS_CRON, env);
  const maxTimeoutS = Math.max(1, Math.floor(values.MAX_TIMEOUT_S));
  return {
    maxJobs: Math.max(1, Math.floor(values.MAX_JOBS)),
    tickS: Math.max(MIN_TICK_S, values.TICK_S),
    timeoutS: Math.min(maxTimeoutS, Math.max(1, Math.floor(values.TIMEOUT_S))),
    maxTimeoutS,
    killGraceS: Math.max(0, values.KILL_GRACE_S),
    exitGraceS: Math.max(0, values.EXIT_GRACE_S),
    missedGraceS: Math.max(0, values.MISSED_GRACE_S),
    minIntervalS: Math.max(1, Math.floor(values.MIN_INTERVAL_S)),
    maxIntervalS: Math.max(1, Math.floor(values.MAX_INTERVAL_DAYS)) * SECONDS_PER_DAY,
    searchDays: Math.max(1, Math.floor(values.SEARCH_DAYS)),
    maxCommand: Math.max(1, Math.floor(values.MAX_COMMAND)),
    maxText: Math.max(1, Math.floor(values.MAX_TEXT)),
    maxRunsLimit: Math.max(1, Math.floor(values.MAX_RUNS_LIMIT)),
    maxName: Math.max(1, Math.floor(values.MAX_NAME)),
    maxId: Math.max(1, Math.floor(values.MAX_ID)),
    keepLogsPerJob: Math.max(0, Math.floor(values.KEEP_LOGS_PER_JOB)),
    tailLines: Math.max(0, Math.floor(values.TAIL_LINES)),
    tailLineChars: Math.max(1, Math.floor(values.TAIL_LINE_CHARS)),
    previewCommandChars: Math.max(1, Math.floor(values.PREVIEW_COMMAND_CHARS)),
    commandShaChars: Math.max(1, Math.floor(values.COMMAND_SHA_CHARS)),
    lockWaitMs: Math.max(0, values.LOCK_WAIT_MS),
    lockRetryMs: Math.max(1, values.LOCK_RETRY_MS),
    protectedRoots: values.PROTECTED_ROOTS,
  };
}

export { TOOLS_CRON, SECONDS_PER_DAY, readCronSettings };
export type { CronSettings };
