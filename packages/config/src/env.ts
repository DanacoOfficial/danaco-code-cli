// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/src/env.ts
// Responsibility:   Tolerancyjny odczyt zmiennej środowiska: pusta wartość to brak, a błędna jest zastępowana domyślną.
// Dependencies:     brak zależności zewnętrznych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { EnvSource } from "./environment.ts";

function raw(env: EnvSource, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}

/** Zwraca wartość tekstową zmiennej albo wartość zapasową, gdy zmienna nie jest ustawiona. */
function envString(env: EnvSource, name: string, fallback: string): string {
  return raw(env, name) ?? fallback;
}

/**
 * Zwraca wartość liczbową zmiennej albo wartość zapasową, gdy zmienna jest nieustawiona, pusta
 * lub nie jest liczbą.
 */
function envNumber(env: EnvSource, name: string, fallback: number): number {
  const value = raw(env, name);
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Przełącznik rozpoznaje `1`, `true`, `yes`, `on` oraz `0`, `false`, `no`, `off` w dowolnej
 * wielkości liter.
 */
function envBoolean(env: EnvSource, name: string, fallback: boolean): boolean {
  const value = raw(env, name)?.toLowerCase().trim();
  if (value === undefined) return fallback;
  if (value === "1" || value === "true" || value === "yes" || value === "on") return true;
  if (value === "0" || value === "false" || value === "no" || value === "off") return false;
  return fallback;
}

/** Zwraca listę wartości zmiennej albo listę zapasową, gdy zmienna nie jest ustawiona. */
function envList(env: EnvSource, name: string, fallback: string[]): string[] {
  const value = raw(env, name);
  if (value === undefined) return fallback;
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Zwraca wartość zmiennej albo `undefined`, gdy zmienna nie jest ustawiona. */
function envOptional(env: EnvSource, name: string): string | undefined {
  return raw(env, name);
}

export { envString, envNumber, envBoolean, envList, envOptional };
export type { EnvSource };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
