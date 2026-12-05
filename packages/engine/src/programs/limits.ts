// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/limits.ts
// Responsibility:   moduł wyznacza limity transportu na podstawie konfiguracji, obejmujące czas nawiązania połączenia, limit czasu pojedynczego wywołania oraz górny rozmiar wyniku w bajtach wyprowadzony z dopuszczalnej liczby tokenów wyniku i współczynnika liczby znaków na token.
// Dependencies:     moduł korzysta z funkcji readGroup oraz typu EnvSource modułu config, z grupy PROGRAMS, z odczytu konfiguracji połączeń z programami, z ustawień rdzenia narzędzi oraz z typu TransportLimits.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { PROGRAMS } from "./keys.ts";
import { readProgramsMcp } from "./mcp-keys.ts";
import { coreSettings } from "../tools/core/settings.ts";
import type { TransportLimits } from "./transport-types.ts";

const MIN_OUTPUT_BYTES = 1;
const DEFAULT_CALL_TIMEOUT_MS = 60000;

/**
 * Wyznacza dopuszczalną liczbę tokenów wyniku. Pierwszeństwo ma dodatnia wartość skonfigurowana dla
 * połączeń z programami; w razie jej braku stosowana jest dodatnia wartość z ustawień rdzenia narzędzi,
 * a gdy żadna nie jest dostępna, zwracana jest minimalna dopuszczalna wartość.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są limity wyniku.
 * @returns Dodatnia liczba tokenów wyniku jako liczba całkowita.
 */
function outputTokens(env: EnvSource): number {
  const mcp = readProgramsMcp(env).MAX_OUTPUT_TOKENS;
  if (Number.isFinite(mcp) && mcp > 0) return Math.trunc(mcp);
  const core = coreSettings(env).OUTPUT_TOKENS;
  return Number.isFinite(core) && core > 0 ? Math.trunc(core) : MIN_OUTPUT_BYTES;
}

/**
 * Wyznacza górny rozmiar wyniku w bajtach jako iloczyn dopuszczalnej liczby tokenów wyniku oraz
 * współczynnika liczby znaków przypadających na token, nie mniejszy niż minimalna dopuszczalna wartość.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są limity wyniku i współczynnik.
 * @returns Górny rozmiar wyniku w bajtach jako dodatnia liczba całkowita.
 */
function maxOutputBytes(env: EnvSource): number {
  const tokens = outputTokens(env);
  const perToken = coreSettings(env).CHARS_PER_TOKEN;
  const factor = Number.isFinite(perToken) && perToken > 0 ? perToken : 1;
  return Math.max(MIN_OUTPUT_BYTES, Math.trunc(tokens * factor));
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function positiveOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback;
}

/**
 * Składa zestaw limitów transportu z konfiguracji. Czas nawiązania połączenia przyjmuje wartość
 * nieujemną, limit czasu pojedynczego wywołania przyjmuje wartość dodatnią albo wartość domyślną, a
 * górny rozmiar wyniku jest wyznaczany na podstawie liczby tokenów wyniku.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są parametry transportu.
 * @returns Struktura TransportLimits z limitami czasu oraz górnym rozmiarem wyniku.
 */
function buildTransportLimits(env: EnvSource): TransportLimits {
  const base = readGroup(PROGRAMS, env);
  return {
    connectTimeoutMs: nonNegative(base.CONNECT_TIMEOUT_MS),
    callTimeoutMs: positiveOr(base.CALL_TIMEOUT_MS, DEFAULT_CALL_TIMEOUT_MS),
    maxOutputBytes: maxOutputBytes(env),
  };
}

export { buildTransportLimits, maxOutputBytes, outputTokens };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
