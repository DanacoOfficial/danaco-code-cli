// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: git/settings (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł odczytuje ustawienia Operatora programu git ze zmiennych
//   konfiguracji o przedrostku `DANACO_TOOLS_GIT_` i udostępnia je jako komplet wartości
//   z wartościami domyślnymi (limity czasu, zakres zapisu oraz limity wykazu i
//   przechwytywania wyniku).
// Zależności: typ `EnvSource` z sektora rdzenia narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../core/index.ts";

/** Typ dotyczy: ustawienia Operatora programu `git` czytane ze zmiennych `DANACO_TOOLS_GIT_<NAZWA>`. */
interface GitSettings {
  timeoutMs: number;
  commitTimeoutMs: number;
  conventionalCommits: boolean;
  /** Katalogi zakresu zapisu; pusta lista wyłącza kontrolę zakresu. */
  writeScope: string[];
  subjectMax: number;
  statusLimit: number;
  logMaxCount: number;
  logMaxCountMax: number;
  captureChars: number;
}

const PREFIX = "DANACO_TOOLS_GIT_";

/** Odczytuje liczbowe ustawienie konfiguracji; wartość niepoprawna albo mniejsza niż minimum daje wartość domyślną. */
function numberSetting(env: EnvSource, name: string, fallback: number, minimum: number): number {
  const value = Number(env[PREFIX + name] ?? "");
  return env[PREFIX + name] !== undefined && Number.isFinite(value) && value >= minimum ? Math.floor(value) : fallback;
}

/** Odczytuje ustawienie listowe konfiguracji rozdzielone podanym separatorem; brak zmiennej daje wartość domyślną. */
function listSetting(env: EnvSource, name: string, separator: string, fallback: string[]): string[] {
  const raw = env[PREFIX + name];
  if (raw === undefined) return fallback;
  return raw.split(separator).map((item) => item.trim()).filter((item) => item.length > 0);
}

/** Składa komplet ustawień Operatora programu git na podstawie zmiennych konfiguracji. */
function readGitSettings(env: EnvSource): GitSettings {
  return {
    timeoutMs: numberSetting(env, "TIMEOUT_S", 30, 1) * 1000,
    commitTimeoutMs: numberSetting(env, "COMMIT_TIMEOUT_S", 120, 1) * 1000,
    conventionalCommits: (env[PREFIX + "CONVENTIONAL_COMMITS"] ?? "1").trim() !== "0",
    writeScope: listSetting(env, "WRITE_SCOPE", ":", []),
    subjectMax: numberSetting(env, "SUBJECT_MAX", 72, 20),
    statusLimit: numberSetting(env, "STATUS_LIMIT_DEFAULT", 200, 1),
    logMaxCount: numberSetting(env, "LOG_MAX_COUNT_DEFAULT", 30, 1),
    logMaxCountMax: numberSetting(env, "LOG_MAX_COUNT_MAX", 500, 1),
    captureChars: numberSetting(env, "CAPTURE_CHARS", 400_000, 1000),
  };
}

export { readGitSettings };
export type { GitSettings };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
