// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/auto-background.ts
// Responsibility:   moduł rozstrzyga automatyczne przejście polecenia pierwszego planu do pracy w tle po przekroczeniu progu czasu: wylicza efektywny limit czasu oraz ustala przeniesienie w tło na podstawie upływu czasu albo głosu klasyfikatora.
// Dependencies:     typ konfiguracji pracy w tle z modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { AutoBackgroundConfig } from "./shared-types.ts";

/** To dolna granica efektywnego progu pracy w tle wyrażona w milisekundach. */
const AUTO_BACKGROUND_FLOOR_MS = 1000;

/** To domyślna konfiguracja pracy w tle z mechanizmem wyłączonym i zerowym progiem czasu. */
const DEFAULT_AUTO_BACKGROUND_CONFIG: AutoBackgroundConfig = {
  enabled: false,
  timeoutMs: 0,
  classifierModel: "",
};

/**
 * To zestaw wejściowy rozstrzygania pracy w tle: żądany limit czasu, znacznik agenta głównego,
 * dopuszczalność pracy w tle, opcjonalny pułap rodzica oraz opcjonalna konfiguracja.
 */
interface AutoBackgroundInput {
  requestedTimeoutMs: number;
  isMainAgent: boolean;
  canAutoBackground: boolean;
  subagentCapMs?: number;
  config?: AutoBackgroundConfig;
}

/** To przyczyna rozstrzygnięcia pracy w tle: wyłączenie, upływ lub brak upływu limitu albo głos klasyfikatora. */
type AutoBackgroundReason = "disabled" | "within-timeout" | "timeout-elapsed" | "classifier-yes" | "classifier-no";

/**
 * To rozstrzygnięcie pracy w tle: znacznik przeniesienia w tło, przyczyna rozstrzygnięcia oraz
 * efektywny limit czasu.
 */
interface AutoBackgroundDecision {
  background: boolean;
  reason: AutoBackgroundReason;
  effectiveTimeoutMs: number;
}

/** To zestaw oceny pracy w tle rozszerzający zestaw wejściowy o upłynięty czas oraz głos klasyfikatora. */
interface AutoBackgroundEvaluation extends AutoBackgroundInput {
  elapsedMs: number;
  classifierVote?: boolean;
}

/** To klasyfikator pracy w tle oceniający próbkę wyjścia i zwracający głos za przeniesieniem w tło. */
interface AutoBackgroundClassifier {
  classify(sample: string): Promise<boolean>;
}

function configOf(input: AutoBackgroundInput): AutoBackgroundConfig {
  return input.config ?? DEFAULT_AUTO_BACKGROUND_CONFIG;
}

/**
 * Ustala pułap czasu pracy w tle w zależności od tego, czy chodzi o agenta głównego.
 *
 * @param input Zestaw wejściowy rozstrzygania pracy w tle.
 * @returns Pułap czasu w milisekundach: dla agenta głównego limit z konfiguracji, w przeciwnym razie pułap podrzędny albo zero.
 */
function autoBackgroundCap(input: AutoBackgroundInput): number {
  return input.isMainAgent ? configOf(input).timeoutMs : input.subagentCapMs ?? 0;
}

/**
 * Ustala, czy mechanizm pracy w tle jest aktywny dla podanego zestawu wejściowego.
 *
 * @param input Zestaw wejściowy rozstrzygania pracy w tle.
 * @returns Wartość prawdziwa, gdy praca w tle jest dopuszczalna, włączona i ma dodatni pułap.
 */
function autoBackgroundActive(input: AutoBackgroundInput): boolean {
  const cap = autoBackgroundCap(input);
  return input.canAutoBackground && configOf(input).enabled && Number.isFinite(cap) && cap > 0;
}

/**
 * Wylicza efektywny próg czasu pracy w tle. Gdy mechanizm nie jest aktywny, zwracany jest czas
 * żądany; w przeciwnym razie czas żądany jest zawężany do pułapu rodzica.
 *
 * @param input Zestaw wejściowy rozstrzygania pracy w tle.
 * @returns Efektywny próg czasu w milisekundach.
 */
function resolveAutoBackgroundTimeout(input: AutoBackgroundInput): number {
  if (!autoBackgroundActive(input)) return input.requestedTimeoutMs;
  const cap = Math.max(autoBackgroundCap(input), AUTO_BACKGROUND_FLOOR_MS);
  return Math.min(input.requestedTimeoutMs, cap);
}

/**
 * Rozstrzyga przeniesienie polecenia do pracy w tle. Głos klasyfikatora przeciwny wstrzymuje
 * przeniesienie, głos potwierdzający je wymusza, a przy braku głosu rozstrzyga upływ limitu czasu.
 *
 * @param input Zestaw oceny pracy w tle.
 * @returns Rozstrzygnięcie pracy w tle ze znacznikiem przeniesienia, przyczyną i efektywnym limitem.
 */
function evaluateAutoBackground(input: AutoBackgroundEvaluation): AutoBackgroundDecision {
  const effectiveTimeoutMs = resolveAutoBackgroundTimeout(input);
  if (!autoBackgroundActive(input)) return { background: false, reason: "disabled", effectiveTimeoutMs };
  if (input.classifierVote === false) return { background: false, reason: "classifier-no", effectiveTimeoutMs };
  if (input.classifierVote === true) return { background: true, reason: "classifier-yes", effectiveTimeoutMs };
  if (input.elapsedMs >= effectiveTimeoutMs) return { background: true, reason: "timeout-elapsed", effectiveTimeoutMs };
  return { background: false, reason: "within-timeout", effectiveTimeoutMs };
}

/**
 * Wywołuje klasyfikator pracy w tle dla próbki wyjścia, o ile klasyfikator i jego model są dostępne.
 *
 * @param sample Próbka wyjścia przekazywana klasyfikatorowi.
 * @param config Konfiguracja pracy w tle; brak modelu klasyfikatora wstrzymuje wywołanie.
 * @param classifier Opcjonalny klasyfikator pracy w tle.
 * @returns Głos klasyfikatora albo wartość undefined, gdy klasyfikator lub jego model nie jest dostępny.
 * @remarks Metoda może wywołać zewnętrzny klasyfikator w trybie asynchronicznym.
 */
async function classifyForBackground(
  sample: string,
  config: AutoBackgroundConfig = DEFAULT_AUTO_BACKGROUND_CONFIG,
  classifier?: AutoBackgroundClassifier,
): Promise<boolean | undefined> {
  if (config.classifierModel.length === 0 || classifier === undefined) return undefined;
  return classifier.classify(sample);
}

export {
  AUTO_BACKGROUND_FLOOR_MS,
  DEFAULT_AUTO_BACKGROUND_CONFIG,
  autoBackgroundActive,
  autoBackgroundCap,
  classifyForBackground,
  evaluateAutoBackground,
  resolveAutoBackgroundTimeout,
};
export type {
  AutoBackgroundClassifier,
  AutoBackgroundDecision,
  AutoBackgroundEvaluation,
  AutoBackgroundInput,
  AutoBackgroundReason,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
