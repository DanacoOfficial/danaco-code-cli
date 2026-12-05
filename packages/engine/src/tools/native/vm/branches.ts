// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/branches.ts
// Responsibility:   moduł definiuje przedrostki gałęzi konfiguracji (wspólnej oraz właściwych dla formy lokalnej i formy chmury) oraz dostarcza odczyt wartości tych gałęzi ze źródła zmiennych środowiskowych z walidacją typów i wartościami domyślnymi.
// Dependencies:     moduł korzysta z typu EnvSource rdzenia narzędzi.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { EnvSource } from "../core/index.ts";

/** To przedrostek gałęzi wspólnej konfiguracji pul maszyn wirtualnych. */
const COMMON_PREFIX = "DANACO_CODE_CLI_TOOLS_VM_";
/** To przedrostek gałęzi konfiguracji właściwej dla formy lokalnej. */
const LOCAL_PREFIX = "DANACO_CODE_CLI_VM_LOCAL_";
/** To przedrostek gałęzi konfiguracji właściwej dla formy chmury. */
const CLOUD_PREFIX = "DANACO_CODE_CLI_VM_CLOUD_";

/** To pojedyncza wartość ustawienia: liczbowa, tekstowa albo logiczna. */
type Setting = number | string | boolean;
/** To mapa wartości domyślnych gałęzi, od nazwy ustawienia do jego wartości. */
type SettingDefaults = Readonly<Record<string, Setting>>;
/** To odczytana gałąź konfiguracji: dla każdej nazwy wartość tego samego rodzaju co wartość domyślna. */
type Branch<T extends SettingDefaults> = { -readonly [K in keyof T]: T[K] extends number ? number : T[K] extends boolean ? boolean : string };

const FALSE_WORDS = ["0", "false", "off", "no", "nie"];
const TRUE_WORDS = ["1", "true", "on", "yes", "tak"];

/**
 * Interpretuje surową wartość tekstową zgodnie z rodzajem wartości domyślnej.
 *
 * @param raw Surowa wartość odczytana ze zmiennej środowiskowej.
 * @param fallback Wartość domyślna wyznaczająca oczekiwany rodzaj ustawienia.
 * @returns Wartość liczbowa, logiczna albo tekstowa; wartość domyślna, gdy liczba jest nieskończona lub ujemna, a przy rodzaju logicznym gdy tekst nie odpowiada żadnemu ze słów rozpoznawanych.
 */
function settingOf(raw: string, fallback: Setting): Setting {
  if (typeof fallback === "number") {
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  }
  if (typeof fallback === "boolean") {
    const word = raw.toLowerCase();
    if (FALSE_WORDS.includes(word)) return false;
    return TRUE_WORDS.includes(word) ? true : fallback;
  }
  return raw;
}

/**
 * Odczytuje gałąź konfiguracji ze źródła zmiennych środowiskowych pod kluczem `<przedrostek><NAZWA>`.
 * Dla każdej nazwy z mapy wartości domyślnych pobiera zmienną środowiskową; wartość pusta albo nieczytelna
 * powoduje przyjęcie wartości domyślnej.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości.
 * @param prefix Przedrostek nazw zmiennych wyznaczający gałąź konfiguracji.
 * @param defaults Mapa nazw ustawień i ich wartości domyślnych.
 * @returns Gałąź z wartościami odczytanymi lub domyślnymi, o rodzajach zgodnych z wartościami domyślnymi.
 */
function readBranch<T extends SettingDefaults>(env: EnvSource, prefix: string, defaults: T): Branch<T> {
  const values: Record<string, Setting> = {};
  for (const [name, fallback] of Object.entries(defaults)) {
    const raw = (env[prefix + name] ?? "").trim();
    values[name] = raw === "" ? fallback : settingOf(raw, fallback);
  }
  return values as Branch<T>;
}

export { COMMON_PREFIX, LOCAL_PREFIX, CLOUD_PREFIX, readBranch };
export type { Setting, SettingDefaults, Branch };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
