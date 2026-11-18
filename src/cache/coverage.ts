// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pokrycia cache. Odpowiada za wykrycie, że mimo znaczników na drucie odpowiedzi nie
// niosą rozliczenia cache (endpoint pośredni może zdejmować cache_control), oraz za regułę
// pierwowzoru, że znacznik na ogonie api_system bez dowodu cache przy małym wejściu oznacza
// brak wsparcia po stronie dostawcy.

import type { Usage } from "../sdk/types.ts";
import type { CacheKeys } from "./keys.ts";

// --- Stan detektora i wynik oceny ---
/** Stan detektora na jedno źródło zapytań: kolejne żądania bez pokrycia i flagi jednorazowe. */
interface CoverageState {
  consecutive: number;
  fired: boolean;
  okEmitted: boolean;
}

/** Wynik oceny jednego żądania przez detektor pokrycia. */
type CoverageVerdict =
  | { kind: "already_fired" }
  | { kind: "no_usage" }
  | { kind: "confirm" }
  | { kind: "healthy" }
  | { kind: "counted"; consecutive: number }
  | { kind: "fire"; consecutive: number; inputTokens: number; cacheReadTokens: number; cacheCreationTokens: number };

/** Tokeny zapisu cache z usage: pole zbiorcze, a w jego braku suma koszyków 5m i 1h. */
function creationTokens(usage: Usage | undefined): number {
  const total = usage?.cache_creation_input_tokens ?? 0;
  if (total > 0) return total;
  return (usage?.cache_creation?.ephemeral_5m_input_tokens ?? 0) + (usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0);
}

// --- Detektor pokrycia cache ---
/**
 * Ocenia usage żądania ze znacznikiem na drucie. Małe wejście albo tokeny cache rzędu co
 * najmniej progu procentowego wejścia są zdrowe (pierwszy dowód cache daje potwierdzenie);
 * duże wejście bez tokenów cache liczy kolejne wystąpienia i po progu zgłasza alarm raz.
 */
function assessCoverage(states: Map<string, CoverageState>, source: string, usage: Usage | undefined, keys: CacheKeys): CoverageVerdict {
  const existing = states.get(source);
  if (existing?.fired) return { kind: "already_fired" };
  const input = usage?.input_tokens ?? 0;
  const read = usage?.cache_read_input_tokens ?? 0;
  const creation = creationTokens(usage);
  if (input + read + creation <= 0) return { kind: "no_usage" };
  const state = existing ?? { consecutive: 0, fired: false, okEmitted: false };
  if (existing === undefined) states.set(source, state);
  if (input < keys.coverageMinInputTokens || creation >= keys.coverageMinCacheRatio * input) {
    state.consecutive = 0;
    if (!state.okEmitted && read + creation > 0) {
      state.okEmitted = true;
      return { kind: "confirm" };
    }
    return { kind: "healthy" };
  }
  state.consecutive++;
  if (state.consecutive >= keys.coverageFireAfter) {
    state.fired = true;
    return { kind: "fire", consecutive: state.consecutive, inputTokens: input, cacheReadTokens: read, cacheCreationTokens: creation };
  }
  return { kind: "counted", consecutive: state.consecutive };
}

/**
 * Reguła ogona api_system: gdy znacznik stał na api_system i odpowiedź nie niesie żadnego
 * usage, albo niesie zapis cache przy wejściu poniżej progu, dostawca nie wspiera znacznika.
 */
function apiSystemMarkerUnsupported(usage: Usage | undefined, keys: CacheKeys): boolean {
  const input = usage?.input_tokens ?? 0;
  const read = usage?.cache_read_input_tokens ?? 0;
  const creation = creationTokens(usage) + (usage?.cache_creation?.ephemeral_5m_input_tokens ?? 0) + (usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0);
  const anyUsage = input + read + creation > 0;
  const lowInputWrite = creation > 0 && input < keys.apiSystemMinInputTokens;
  return !anyUsage || lowInputWrite;
}

export { apiSystemMarkerUnsupported, assessCoverage, creationTokens };
export type { CoverageState, CoverageVerdict };
