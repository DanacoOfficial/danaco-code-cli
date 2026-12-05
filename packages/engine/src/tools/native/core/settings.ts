// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/core/settings.ts
// Responsibility:   Implements settings.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { variableName } from "@danaco-code-cli/config/vendor-variables.ts";
// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/core/settings.ts
// Responsibility:   moduł odczytuje ustawienia rdzenia narzędzi natywnych ze zmiennych środowiskowych o przedrostku `DANACO_TOOLS_CORE_`, stosując wartości domyślne tam, gdzie zmienna jest nieobecna lub niepoprawna. Obejmuje limity wyniku, równoległość, pule zadań, progi maskowania oraz parametry doręczania definicji narzędzi.
// Dependencies:     brak zależności od innych modułów sektora; moduł korzysta wyłącznie z mapy zmiennych środowiskowych przekazanej przez wywołującego.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Źródło zmiennych środowiska odwzorowane jako mapa nazw na wartości tekstowe albo brak wartości. */
type EnvSource = Record<string, string | undefined>;

const PREFIX = "DANACO_TOOLS_CORE_";

/** Ustawienia rdzenia ze zmiennych `DANACO_TOOLS_CORE_<NAZWA>`; ustawia je Operator. */
interface CoreSettings {
  resultLimit: number;
  resultLimitMax: number;
  parallel: number;
  parallelPerTool: Record<string, number>;
  priorities: Record<string, number>;
  queueMax: number;
  timerThresholdMs: number;
  timerIntervalMs: number;
  stopGraceMs: number;
  maskResults: boolean;
  maskMinValue: number;
  maskMinResultValue: number;
  pathHashLength: number;
  /** Pole dotyczy: limit równoległości puli bez własnego wpisu w `pools`. */
  poolLimit: number;
  pools: Record<string, number>;
  /** Pole dotyczy: przydział narzędzia albo polecenia (`NARZĘDZIE` lub `NARZĘDZIE_POLECENIE`) do puli. */
  toolPools: Record<string, string>;
  /** Zadania utracone obcego pochodzenia: `mark` doręcza zdarzenie oznaczone, `skip` go nie doręcza. */
  lostForeign: "mark" | "skip";
  serviceMax: number;
  deferredMax: number;
  deferredMinIntervalMs: number;
  /** Doręczanie schematu i skilla narzędzia przy pierwszym wywołaniu; działa, gdy integrator włączył katalog. */
  definitionDelivery: boolean;
  /** Pole dotyczy: limit znaków zdarzenia `definition` i części zasadniczej skilla w tym zdarzeniu. */
  definitionLimit: number;
  definitionSkillLimit: number;
  /** Liczba ponownych prób nawiązania połączenia z celem zdalnym po zerwaniu łącza; 0 wyłącza ponawianie. */
  remoteReconnectAttempts: number;
  /** Czas oczekiwania przed pierwszą ponowną próbą połączenia; kolejne próby podwajają odstęp. */
  remoteReconnectDelayMs: number;
  /** Pole dotyczy: górna granica odstępu między ponownymi próbami połączenia. */
  remoteReconnectMaxDelayMs: number;
}

/** Stała dotyczy: wartości domyślne ustawień rdzenia, stosowane dla każdej zmiennej nieobecnej lub niepoprawnej w środowisku. */
const DEFAULTS: CoreSettings = {
  resultLimit: 1000,
  resultLimitMax: 200_000,
  parallel: 8,
  parallelPerTool: {},
  priorities: {},
  queueMax: 256,
  timerThresholdMs: 60_000,
  timerIntervalMs: 60_000,
  stopGraceMs: 2_000,
  maskResults: true,
  maskMinValue: 8,
  maskMinResultValue: 16,
  pathHashLength: 12,
  poolLimit: 16,
  pools: {},
  toolPools: {},
  lostForeign: "mark",
  serviceMax: 16,
  deferredMax: 64,
  deferredMinIntervalMs: 1_000,
  definitionDelivery: true,
  definitionLimit: 24_000,
  definitionSkillLimit: 3_000,
  remoteReconnectAttempts: 3,
  remoteReconnectDelayMs: 500,
  remoteReconnectMaxDelayMs: 8_000,
};

function integer(env: EnvSource, name: string, fallback: number, minimum = 0): number {
  const raw = (env[variableName(PREFIX, name)] ?? "").trim();
  if (!/^\d+$/.test(raw)) return fallback;
  return Math.max(minimum, Number.parseInt(raw, 10));
}

/** Funkcja dotyczy: przełącznik wyłączany wyłącznie wartością `0`, `false`, `no` albo `off`. */
function flag(env: EnvSource, name: string, fallback: boolean): boolean {
  const raw = (env[variableName(PREFIX, name)] ?? "").trim().toLowerCase();
  if (raw === "") return fallback;
  return !["0", "false", "no", "off"].includes(raw);
}

/** Funkcja dotyczy: wartości na narzędzie ze zmiennych `<NAZWA>_<NARZĘDZIE>`; klucz wielkimi literami. */
function perTool(env: EnvSource, name: string, minimum: number): Record<string, number> {
  const head = variableName(PREFIX, name) + "_";
  const found: Record<string, number> = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(head) || value === undefined || !/^-?\d+$/.test(value.trim())) continue;
    found[key.slice(head.length).toUpperCase()] = Math.max(minimum, Number.parseInt(value.trim(), 10));
  }
  return found;
}

/** Stała dotyczy: wzorzec dopuszczalnej nazwy puli zadań: mała litera na początku, dalej małe litery, cyfry i podkreślenia. */
const POOL_NAME = /^[a-z][a-z0-9_]*$/;

/** Przydziały do pul ze zmiennych `WORK_POOL_TOOL_<NARZĘDZIE>`; wartość jest nazwą puli. */
function poolAssignments(env: EnvSource): Record<string, string> {
  const head = variableName(PREFIX, "WORK_POOL_TOOL_");
  const found: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    const pool = (value ?? "").trim().toLowerCase();
    if (key.startsWith(head) && POOL_NAME.test(pool)) found[key.slice(head.length).toUpperCase()] = pool;
  }
  return found;
}

/**
 * Odczytuje komplet ustawień rdzenia ze zmiennych środowiskowych, stosując wartości domyślne oraz
 * dolne ograniczenia poszczególnych pól.
 *
 * @param env Mapa zmiennych środowiskowych będąca źródłem ustawień.
 * @returns Komplet ustawień rdzenia narzędzi natywnych.
 */
function readSettings(env: EnvSource): CoreSettings {
  return {
    resultLimit: integer(env, "RESULT_LIMIT", DEFAULTS.resultLimit),
    resultLimitMax: integer(env, "RESULT_LIMIT_MAX", DEFAULTS.resultLimitMax, 1),
    parallel: integer(env, "WORK_PARALLEL", DEFAULTS.parallel, 1),
    parallelPerTool: perTool(env, "WORK_PARALLEL", 1),
    priorities: perTool(env, "WORK_PRIORITY", -1000),
    queueMax: integer(env, "WORK_QUEUE_MAX", DEFAULTS.queueMax),
    timerThresholdMs: integer(env, "WORK_TIMER_THRESHOLD_MS", DEFAULTS.timerThresholdMs, 1),
    timerIntervalMs: integer(env, "WORK_TIMER_INTERVAL_MS", DEFAULTS.timerIntervalMs, 1),
    stopGraceMs: integer(env, "WORK_STOP_GRACE_MS", DEFAULTS.stopGraceMs),
    maskResults: flag(env, "MASK_RESULTS", DEFAULTS.maskResults),
    maskMinValue: integer(env, "MASK_MIN_VALUE", DEFAULTS.maskMinValue),
    maskMinResultValue: integer(env, "MASK_MIN_RESULT_VALUE", DEFAULTS.maskMinResultValue),
    pathHashLength: integer(env, "PATH_HASH_LEN", DEFAULTS.pathHashLength, 4),
    poolLimit: integer(env, "WORK_POOL_LIMIT", DEFAULTS.poolLimit, 1),
    pools: perTool(env, "WORK_POOL_LIMIT", 1),
    toolPools: poolAssignments(env),
    lostForeign: (env[variableName(PREFIX, "WORK_LOST_FOREIGN")] ?? "").trim().toLowerCase() === "skip" ? "skip" : "mark",
    serviceMax: integer(env, "SERVICE_MAX", DEFAULTS.serviceMax, 1),
    deferredMax: integer(env, "DEFERRED_MAX", DEFAULTS.deferredMax, 1),
    deferredMinIntervalMs: integer(env, "DEFERRED_MIN_INTERVAL_MS", DEFAULTS.deferredMinIntervalMs, 1),
    definitionDelivery: flag(env, "DEFINITION_DELIVERY", DEFAULTS.definitionDelivery),
    definitionLimit: integer(env, "DEFINITION_LIMIT", DEFAULTS.definitionLimit, 200),
    definitionSkillLimit: integer(env, "DEFINITION_SKILL_LIMIT", DEFAULTS.definitionSkillLimit),
    remoteReconnectAttempts: integer(env, "REMOTE_RECONNECT_ATTEMPTS", DEFAULTS.remoteReconnectAttempts),
    remoteReconnectDelayMs: integer(env, "REMOTE_RECONNECT_DELAY_MS", DEFAULTS.remoteReconnectDelayMs),
    remoteReconnectMaxDelayMs: integer(env, "REMOTE_RECONNECT_MAX_DELAY_MS", DEFAULTS.remoteReconnectMaxDelayMs, 1),
  };
}

/**
 * Zwraca wartość ustawienia przypisaną do narzędzia albo wartość zastępczą, gdy przypisanie nie istnieje.
 *
 * @param map Mapa wartości na narzędzie o kluczach zapisanych wielkimi literami.
 * @param tool Nazwa narzędzia; porównanie odbywa się po zamianie na wielkie litery.
 * @param fallback Wartość zwracana przy braku przypisania.
 * @returns Wartość ustawienia dla narzędzia albo wartość zastępcza.
 */
function toolSetting(map: Record<string, number>, tool: string, fallback: number): number {
  return map[tool.toUpperCase()] ?? fallback;
}

export { DEFAULTS, POOL_NAME, readSettings, toolSetting };
export type { CoreSettings, EnvSource };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
