// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/cron/settings.ts
// Responsibility:   moduł odczytuje konfigurację programu harmonogramu ze zmiennych środowiskowych o przedrostku DANACO_TOOLS_CRON_, ogranicza wartości liczbowe do dopuszczalnych zakresów i udostępnia komplet ustawień w jednej strukturze.
// Dependencies:     moduł korzysta z typu źródła zmiennych środowiskowych EnvSource rdzenia narzędzi.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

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

const PREFIX = "DANACO_CODE_CLI_TOOLS_CRON_";

function integer(env: EnvSource, name: string, fallback: number, low: number, high: number): number {
  const raw = env[PREFIX + name];
  const value = raw === undefined || !/^[0-9]+$/.test(raw.trim()) ? fallback : Number(raw.trim());
  return Math.min(high, Math.max(low, value));
}

function flag(env: EnvSource, name: string): boolean {
  return ["1", "true", "yes", "on"].includes((env[PREFIX + name] ?? "").trim().toLowerCase());
}

/**
 * Odczytuje ustawienia programu harmonogramu ze źródła zmiennych środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych, z którego pobierane są wartości o przedrostku DANACO_TOOLS_CRON_.
 * @returns Komplet ustawień programu z wartościami domyślnymi w miejsce brakujących oraz z wartościami
 *   liczbowymi ograniczonymi do dopuszczalnych zakresów; limit pojedynczego uruchomienia nie przekracza
 *   maksymalnego czasu działania zadania.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
