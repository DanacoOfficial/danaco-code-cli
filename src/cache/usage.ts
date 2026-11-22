// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: usage (sektor cache Danaco Code).
// Odpowiedzialność: moduł normalizuje dane rozliczeniowe odpowiedzi usługi modelu: uzupełnia
//   brakujące pola wartością zero, rozdziela zapis do bufora na koszyki krótkiego i długiego
//   czasu życia oraz scala kolejne klatki strumienia zawierające sumy narastające. Z modułu
//   korzystają dziennik, brama jakości, sektor usługi modelu, cennik oraz wynik trybu usługi.
// Zależności: typ `Usage` z sektora usługi modelu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Usage } from "../sdk/types.ts";

/**
 * Znormalizowane dane rozliczeniowe. Pola zawierają kolejno liczbę tokenów wejścia, wyjścia,
 * tokenów odczytanych z bufora, łączną liczbę tokenów zapisanych do bufora oraz jej rozbicie na
 * koszyk krótkiego i długiego czasu życia, a także liczbę żądań wyszukiwania sieciowego.
 */
interface NormalizedUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  cacheCreation5m: number;
  cacheCreation1h: number;
  webSearchRequests: number;
}

/**
 * Wyznacza łączną liczbę tokenów zapisanych do bufora, preferując pole zbiorcze, a w razie jego
 * braku sumując koszyki krótkiego i długiego czasu życia.
 *
 * @param usage Dane rozliczeniowe odpowiedzi.
 * @returns Łączna liczba tokenów zapisanych do bufora.
 */
function creationTotal(usage: Usage): number {
  const total = usage.cache_creation_input_tokens ?? undefined;
  const buckets = (usage.cache_creation?.ephemeral_5m_input_tokens ?? 0) + (usage.cache_creation?.ephemeral_1h_input_tokens ?? 0);
  return !total && buckets > 0 ? buckets : (total ?? 0);
}

/**
 * Ogranicza wartość do zadanego przedziału domkniętego.
 *
 * @param value Wartość wejściowa.
 * @param low Dolna granica przedziału.
 * @param high Górna granica przedziału.
 * @returns Wartość sprowadzona do przedziału od dolnej do górnej granicy.
 */
function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * Rozdziela liczbę tokenów zapisanych do bufora na koszyk krótkiego i długiego czasu życia. Brak
 * rozbicia koszyków w danych oznacza zaliczenie całości do koszyka krótkiego czasu życia.
 *
 * @param usage Dane rozliczeniowe odpowiedzi.
 * @returns Rozbicie zapisu do bufora na koszyk krótkiego oraz długiego czasu życia.
 */
function creationSplit(usage: Usage): { fiveMinute: number; oneHour: number } {
  const total = creationTotal(usage);
  const oneHour = clamp(usage.cache_creation?.ephemeral_1h_input_tokens ?? 0, 0, total);
  const fiveMinute = usage.cache_creation === undefined || usage.cache_creation === null ? total - oneHour : clamp(usage.cache_creation.ephemeral_5m_input_tokens ?? 0, 0, total - oneHour);
  return { fiveMinute, oneHour };
}

/**
 * Sprowadza wartość do nieujemnej liczby całkowitej stanowiącej poprawny licznik; każda wartość
 * niespełniająca tego warunku jest traktowana jako zero.
 *
 * @param value Wartość wejściowa dowolnego typu.
 * @returns Nieujemna liczba całkowita albo zero.
 */
function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * Przekształca dane rozliczeniowe odpowiedzi w strukturę znormalizowaną o licznikach nieujemnych.
 *
 * @param usage Dane rozliczeniowe odpowiedzi.
 * @returns Znormalizowane dane rozliczeniowe.
 */
function normalizeUsage(usage: Usage): NormalizedUsage {
  const split = creationSplit(usage);
  return {
    inputTokens: count(usage.input_tokens),
    outputTokens: count(usage.output_tokens),
    cacheReadTokens: count(usage.cache_read_input_tokens),
    cacheCreationTokens: count(creationTotal(usage)),
    cacheCreation5m: count(split.fiveMinute),
    cacheCreation1h: count(split.oneHour),
    webSearchRequests: count(usage.server_tool_use?.web_search_requests),
  };
}

/**
 * Zwraca dane rozliczeniowe w kształcie interfejsu usługi modelu po normalizacji: liczniki bez
 * wartości pustych, łączny zapis do bufora wyliczony z koszyków w razie braku pola zbiorczego oraz
 * oba koszyki zapisu; pozostałe pola odpowiedzi pozostają niezmienione.
 *
 * @param usage Dane rozliczeniowe odpowiedzi.
 * @returns Dane rozliczeniowe o znormalizowanych licznikach i koszykach zapisu.
 */
function settledUsage(usage: Usage): Usage {
  const normalized = normalizeUsage(usage);
  return {
    ...usage,
    input_tokens: normalized.inputTokens,
    output_tokens: normalized.outputTokens,
    cache_creation_input_tokens: normalized.cacheCreationTokens,
    cache_read_input_tokens: normalized.cacheReadTokens,
    cache_creation: { ephemeral_5m_input_tokens: normalized.cacheCreation5m, ephemeral_1h_input_tokens: normalized.cacheCreation1h },
  };
}

/**
 * Scala kolejną klatkę strumienia z dotychczasowym stanem danych rozliczeniowych. Liczniki wejścia
 * oraz bufora przyjmują wartość większą, ponieważ kolejne klatki powtarzają sumy narastające,
 * natomiast liczba tokenów wyjścia oraz dane użycia narzędzi serwera są nadpisywane.
 *
 * @param state Dotychczasowy stan danych rozliczeniowych.
 * @param frame Cząstkowa klatka strumienia.
 * @returns Zaktualizowany stan danych rozliczeniowych.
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

export { creationSplit, creationTotal, mergeUsageFrame, normalizeUsage, settledUsage };
export type { NormalizedUsage };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
