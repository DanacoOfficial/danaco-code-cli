// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rozliczania usage dla cache. Odpowiada za normalizację obiektu usage z odpowiedzi
// (brakujące pola jako zero), podział tokenów zapisu na koszyki 5m i 1h z klamrą do sumy,
// scalanie klatek strumienia po maksimum per pole oraz ocenę, czy upstream zgłosił cache.

import type { Usage } from "../sdk/types.ts";

// --- Postać znormalizowana i podział koszyków ---
/** Usage po normalizacji: wszystkie liczniki cache jako liczby, koszyki zawsze obecne. */
interface NormalizedUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  cacheCreation5m: number;
  cacheCreation1h: number;
  webSearchRequests: number;
}

/** Tokeny zapisu cache z pola zbiorczego, a w jego braku z sumy koszyków 5m i 1h. */
function creationTotal(usage: Usage): number {
  const total = usage.cache_creation_input_tokens ?? undefined;
  const buckets = (usage.cache_creation?.ephemeral_5m_input_tokens ?? 0) + (usage.cache_creation?.ephemeral_1h_input_tokens ?? 0);
  return !total && buckets > 0 ? buckets : (total ?? 0);
}

/** Ogranicza wartość do przedziału. */
function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * Dzieli tokeny zapisu na koszyki: 1h ograniczone do sumy, 5m do reszty; brak koszyków
 * oznacza, że cały zapis liczy się jako 5m, jak w pierwowzorze.
 */
function creationSplit(usage: Usage): { fiveMinute: number; oneHour: number } {
  const total = creationTotal(usage);
  const oneHour = clamp(usage.cache_creation?.ephemeral_1h_input_tokens ?? 0, 0, total);
  const fiveMinute = usage.cache_creation === undefined || usage.cache_creation === null ? total - oneHour : clamp(usage.cache_creation.ephemeral_5m_input_tokens ?? 0, 0, total - oneHour);
  return { fiveMinute, oneHour };
}

/** Normalizuje usage: null i brak pól jako zero, koszyki wyliczone podziałem. */
function normalizeUsage(usage: Usage): NormalizedUsage {
  const split = creationSplit(usage);
  return {
    inputTokens: usage.input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheCreationTokens: creationTotal(usage),
    cacheCreation5m: split.fiveMinute,
    cacheCreation1h: split.oneHour,
    webSearchRequests: usage.server_tool_use?.web_search_requests ?? 0,
  };
}

// --- Scalanie klatek strumienia ---
/**
 * Scala kolejną klatkę usage ze stanem: liczniki wejścia i cache przyjmują maksimum między
 * klatkami (klatki powtarzają sumy narastające), koszyki maksimum per klucz, tokeny wyjścia
 * ostatnią wartość, a użycie narzędzi serwera ostatnią niepustą.
 */
function mergeUsageFrame(state: Usage, frame: Partial<Usage>): Usage {
  const next: Usage = { ...state };
  const higher = (incoming: number | null | undefined, current: number | null | undefined): number | undefined =>
    incoming !== undefined && incoming !== null && incoming > (current ?? 0) ? incoming : undefined;
  const input = higher(frame.input_tokens, next.input_tokens);
  if (input !== undefined) next.input_tokens = input;
  const read = higher(frame.cache_read_input_tokens, next.cache_read_input_tokens);
  if (read !== undefined) next.cache_read_input_tokens = read;
  const creation = higher(creationTotal(frame as Usage), next.cache_creation_input_tokens);
  if (creation !== undefined) next.cache_creation_input_tokens = creation;
  for (const bucket of ["ephemeral_5m_input_tokens", "ephemeral_1h_input_tokens"] as const) {
    const incoming = frame.cache_creation?.[bucket];
    if (incoming !== undefined && incoming !== null && incoming > (next.cache_creation?.[bucket] ?? 0))
      next.cache_creation = { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0, ...next.cache_creation, [bucket]: incoming };
  }
  if (frame.output_tokens !== undefined) next.output_tokens = frame.output_tokens;
  if (frame.server_tool_use !== undefined && frame.server_tool_use !== null) next.server_tool_use = frame.server_tool_use;
  return next;
}

/** Czy upstream zgłosił jakiekolwiek tokeny cache w tym usage. */
function reportsCache(usage: Usage): boolean {
  return (usage.cache_read_input_tokens ?? 0) + creationTotal(usage) > 0;
}

export { creationSplit, creationTotal, mergeUsageFrame, normalizeUsage, reportsCache };
export type { NormalizedUsage };
