// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-loops-settings.
//
// Odpowiedzialność: moduł wyznacza ustawienia pętli procesów działających w tle — obserwatora,
// nadzorcy oraz debugera — na podstawie zmiennych konfiguracyjnych, stosując wartości domyślne
// i dolne granice dla wartości czasowych.
//
// Zależności: moduł config (grupy zmiennych) oraz moduły work-mode python-coerce i python-string-ops.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { floatOf, intOf } from "./python-coerce.ts";
import { isValueError } from "./python-string-ops.ts";

/** Grupa zmiennych konfiguracyjnych sterujących interwałami i trybami pętli pracy. */
const WORK_LOOPS = defineGroup("WORK", {
  INTERVAL: { kind: "optional" },
  INTERRUPT: { kind: "optional" },
  DELAY: { kind: "optional" },
  RESUME: { kind: "optional" },
  OBSERVER: { kind: "optional" },
  IDLE: { kind: "optional" },
  TRANSCRIPT_WAIT: { kind: "optional" },
});

/** Grupa zmiennych konfiguracyjnych określająca, czy nadzorca działa jako proces w tle. */
const SUPERVISOR_PROCESS = defineGroup("SUPERVISOR", { PROCESS: { kind: "optional" } });

/** Zbiór wartości domyślnych oraz granicznych wyrażonych w sekundach dla ustawień pętli pracy. */
const DEFAULT_INTERVAL_S = 0.05;
const LEAST_INTERVAL_S = 0.02;
const DEFAULT_INTERRUPTION_DELAY_S = 1.0;
const DEFAULT_RESUME_S = 5.0;
const DEFAULT_TRANSCRIPT_WAIT_S = 30;
const DEFAULT_IDLENESS_S = 43200;
const INTERRUPTION_RETRY_S = 0.5;
const TAKEOVER_DEADLINE_S = 1.0;
const TAKEOVER_POLL_S = 0.02;
const OBSERVER_COMMAND_MARKERS: readonly string[] = ["event_handler.py", "obsluga_zdarzen.py"];

/** Komplet rozstrzygniętych ustawień pętli procesów w tle. */
interface LoopSettings {
  readonly observerInterval: number;
  readonly interrupt: boolean;
  readonly interruptionDelay: number;
  readonly resumeAfter: number;
  readonly observer: boolean;
  readonly idleness: number;
  readonly transcriptWait: number;
  readonly supervisorInBackground: boolean;
  readonly interruptionRetry: number;
  readonly takeoverDeadline: number;
  readonly takeoverPoll: number;
  readonly commandMarkers: readonly string[];
}

/**
 * Odczytuje wartość czasową w sekundach z tekstu konfiguracji, stosując wartość domyślną oraz
 * dolną granicę. Jawnie podane zero traktowane jest jako wartość, natomiast tekst nieczytelny jako
 * liczba zwraca wartość domyślną bez stosowania dolnej granicy.
 *
 * @param raw Tekst wartości odczytany z konfiguracji albo wartość pusta.
 * @param fallback Wartość domyślna stosowana przy braku lub nieczytelności tekstu.
 * @param least Dolna granica wartości.
 * @returns Wartość czasowa w sekundach.
 */
function secondsFrom(raw: string | undefined, fallback: number, least: number): number {
  try {
    const value = floatOf(raw ? raw : fallback);
    return value > least ? value : least;
  } catch (failure) {
    if (isValueError(failure)) return fallback;
    throw failure;
  }
}

/**
 * Wyznacza komplet ustawień pętli procesów w tle na podstawie zmiennych konfiguracyjnych.
 *
 * @param env Źródło zmiennych konfiguracyjnych.
 * @returns Struktura rozstrzygniętych ustawień pętli pracy.
 */
function resolveLoopSettings(env: EnvSource): LoopSettings {
  const work = readGroup(WORK_LOOPS, env);
  const idle = intOf(work.IDLE ? work.IDLE : String(DEFAULT_IDLENESS_S));
  return {
    observerInterval: secondsFrom(work.INTERVAL, DEFAULT_INTERVAL_S, LEAST_INTERVAL_S),
    interrupt: (work.INTERRUPT ?? "1") !== "0",
    interruptionDelay: secondsFrom(work.DELAY, DEFAULT_INTERRUPTION_DELAY_S, 0),
    resumeAfter: secondsFrom(work.RESUME, DEFAULT_RESUME_S, 0),
    observer: (work.OBSERVER ?? "1") !== "0",
    idleness: idle > 1 ? idle : 1,
    transcriptWait: secondsFrom(work.TRANSCRIPT_WAIT, DEFAULT_TRANSCRIPT_WAIT_S, 0),
    supervisorInBackground: (readGroup(SUPERVISOR_PROCESS, env).PROCESS ?? "1") !== "0",
    interruptionRetry: INTERRUPTION_RETRY_S,
    takeoverDeadline: TAKEOVER_DEADLINE_S,
    takeoverPoll: TAKEOVER_POLL_S,
    commandMarkers: OBSERVER_COMMAND_MARKERS,
  };
}

export { resolveLoopSettings, secondsFrom };
export type { LoopSettings };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
