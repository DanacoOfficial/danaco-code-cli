// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
/**
 * Moduł: tools/schedule/keys — klucze konfiguracji harmonogramu.
 *
 * Odpowiedzialność: moduł definiuje grupę kluczy konfiguracji `DANACO_SCHEDULE_*` podsystemu
 * harmonogramu, określającą granice terminu oraz największe długości tekstów, i rozwiązuje je do
 * postaci konfiguracji.
 *
 * Zależności: moduł korzysta z modułu konfiguracji Code CLI.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

/**
 * Grupa kluczy konfiguracji `DANACO_SCHEDULE_*`: najkrótszy i najdłuższy termin wybudzenia w sekundach
 * oraz największe długości promptu, uzasadnienia i nazwy zdarzenia.
 */
const SCHEDULE = defineGroup("SCHEDULE", {
  MAX_AHEAD_S: { kind: "number", fallback: 604800 },
  MIN_AHEAD_S: { kind: "number", fallback: 1 },
  PROMPT_MAX: { kind: "number", fallback: 4000 },
  REASON_MAX: { kind: "number", fallback: 2000 },
  EVENT_MAX: { kind: "number", fallback: 200 },
});

/**
 * Konfiguracja harmonogramu: granice terminu w sekundach oraz największe długości tekstów.
 */
interface ScheduleConfig {
  readonly minAheadS: number;
  readonly maxAheadS: number;
  readonly promptMax: number;
  readonly reasonMax: number;
  readonly eventMax: number;
}

/**
 * Rozwiązuje konfigurację harmonogramu; liczby są zaokrąglane w dół i sprowadzane do wartości
 * nie mniejszych niż jeden, a najdłuższy termin nie jest krótszy od najkrótszego.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Konfiguracja harmonogramu.
 */
function resolveScheduleConfig(env: EnvSource): ScheduleConfig {
  const values = readGroup(SCHEDULE, env);
  const minAheadS = Math.max(1, Math.floor(values.MIN_AHEAD_S));
  const maxAheadS = Math.max(minAheadS, Math.floor(values.MAX_AHEAD_S));
  return {
    minAheadS,
    maxAheadS,
    promptMax: Math.max(1, Math.floor(values.PROMPT_MAX)),
    reasonMax: Math.max(1, Math.floor(values.REASON_MAX)),
    eventMax: Math.max(1, Math.floor(values.EVENT_MAX)),
  };
}

export { SCHEDULE, resolveScheduleConfig };
export type { ScheduleConfig };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
