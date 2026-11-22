// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: settings (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł odczytuje ustawienia Operatora składowej debugowania ze zmiennych
//   środowiskowych o ustalonym przedrostku, stosując wartości domyślne i dolne granice.
// Zależności: typ `EnvSource` rdzenia narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../../core/index.ts";

const PREFIX = "DANACO_TOOLS_AGENTS_DEBUG_";

/** Ustawienia Operatora składowej debugowania; agent nie ma parametru, który je zmienia. */
interface DebugSettings {
  pageLines: number;
  pageChars: number;
  contextChars: number;
  maxParallel: number;
  stallNotice: number;
}

/** Domyślne wartości ustawień agenta debugowania. */
const DEFAULTS: DebugSettings = { pageLines: 2000, pageChars: 200_000, contextChars: 600_000, maxParallel: 4, stallNotice: 10 };

/** Najmniejsze dopuszczalne wartości ustawień agenta debugowania. */
const MINIMUM: DebugSettings = { pageLines: 1, pageChars: 200, contextChars: 2000, maxParallel: 1, stallNotice: 1 };

const NAMES: Readonly<Record<keyof DebugSettings, string>> = { pageLines: "PAGE_LINES", pageChars: "PAGE_CHARS", contextChars: "CONTEXT_CHARS", maxParallel: "MAX_PARALLEL", stallNotice: "STALL_NOTICE" };

function readNumber(env: EnvSource, key: keyof DebugSettings): number {
  const raw = env[PREFIX + NAMES[key]];
  const value = raw === undefined ? Number.NaN : Number(raw);
  return Number.isInteger(value) && value >= MINIMUM[key] ? value : DEFAULTS[key];
}

/**
 * Odczytuje pełny zestaw ustawień Operatora składowej debugowania ze zmiennych środowiskowych.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Ustawienia składowej debugowania z zastosowanymi wartościami domyślnymi.
 */
function readSettings(env: EnvSource): DebugSettings {
  return {
    pageLines: readNumber(env, "pageLines"),
    pageChars: readNumber(env, "pageChars"),
    contextChars: readNumber(env, "contextChars"),
    maxParallel: readNumber(env, "maxParallel"),
    stallNotice: readNumber(env, "stallNotice"),
  };
}

export { readSettings, DEFAULTS };
export type { DebugSettings };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
