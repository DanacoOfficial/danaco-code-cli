// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wykrywanie braku pokrycia cache: mimo znaczników odpowiedzi nie niosą rozliczenia cache, np.
// gdy serwer pośredni usuwa cache_control. Zawiera też regułę z oryginału dla ogona api_system.

import type { Usage } from "../sdk/types.ts";
import type { CacheKeys } from "./keys.ts";

interface CoverageState {
  consecutive: number;
  fired: boolean;
  okEmitted: boolean;
}

type CoverageVerdict =
  | { kind: "already_fired" }
  | { kind: "no_usage" }
  | { kind: "confirm" }
  | { kind: "healthy" }
  | { kind: "counted"; consecutive: number }
  | { kind: "fire"; consecutive: number; inputTokens: number; cacheReadTokens: number; cacheCreationTokens: number };

function creationTokens(usage: Usage | undefined): number {
  const total = usage?.cache_creation_input_tokens ?? 0;
  if (total > 0) return total;
  return (usage?.cache_creation?.ephemeral_5m_input_tokens ?? 0) + (usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0);
}

/**
 * Małe wejście albo tokeny cache powyżej progu procentowego uznajemy za zdrowe. Duże wejście bez
 * tokenów cache liczymy kolejno i po przekroczeniu progu zgłaszamy alarm jednorazowo.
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

/** Brak usage albo zapis cache przy małym wejściu oznacza, że dostawca nie wspiera znacznika. */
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
