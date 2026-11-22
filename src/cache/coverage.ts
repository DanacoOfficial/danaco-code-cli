// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: coverage (sektor cache Danaco Code).
// Odpowiedzialność: moduł wykrywa brak pokrycia bufora, w którym mimo obecności znaczników
//   odpowiedzi nie niosą rozliczenia bufora, na przykład gdy pośredniczący serwer usuwa pole
//   kontroli bufora; udostępnia także regułę rozpoznającą brak wsparcia znacznika dla ogona
//   konfiguracji systemowej.
// Zależności: typ `Usage` z sektora usługi modelu oraz typ `CacheKeys` z modułu konfiguracji
//   sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Usage } from "../sdk/types.ts";
import type { CacheKeys } from "./keys.ts";

/**
 * Stan śledzenia pokrycia bufora dla jednego źródła. Pole `consecutive` zlicza kolejne żądania
 * bez pokrycia, `fired` wskazuje jednorazowe zgłoszenie alarmu, a `okEmitted` jednorazowe
 * potwierdzenie poprawnego pokrycia.
 */
interface CoverageState {
  consecutive: number;
  fired: boolean;
  okEmitted: boolean;
}

/**
 * Werdykt oceny pokrycia bufora. Wartość `already_fired` oznacza wcześniejsze zgłoszenie alarmu,
 * `no_usage` brak danych rozliczeniowych, `confirm` pierwsze potwierdzenie pokrycia, `healthy`
 * pokrycie uznane za poprawne, `counted` zliczenie kolejnego żądania bez pokrycia, a `fire`
 * przekroczenie progu i zgłoszenie braku pokrycia wraz z danymi rozliczeniowymi.
 */
type CoverageVerdict =
  | { kind: "already_fired" }
  | { kind: "no_usage" }
  | { kind: "confirm" }
  | { kind: "healthy" }
  | { kind: "counted"; consecutive: number }
  | { kind: "fire"; consecutive: number; inputTokens: number; cacheReadTokens: number; cacheCreationTokens: number };

/**
 * Wyznacza liczbę tokenów zapisanych do bufora na podstawie danych rozliczeniowych, uwzględniając
 * zarówno wartość łączną, jak i rozbicie na czasy życia.
 *
 * @param usage Dane rozliczeniowe odpowiedzi albo wartość niezdefiniowana.
 * @returns Liczba tokenów zapisanych do bufora; zero przy braku danych.
 */
function creationTokens(usage: Usage | undefined): number {
  const total = usage?.cache_creation_input_tokens ?? 0;
  if (total > 0) return total;
  return (usage?.cache_creation?.ephemeral_5m_input_tokens ?? 0) + (usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0);
}

/**
 * Ocenia pokrycie bufora dla kolejnego żądania danego źródła i aktualizuje jego stan. Niewielkie
 * wejście albo liczba tokenów bufora powyżej progu udziału jest uznawana za pokrycie poprawne.
 * Duże wejście pozbawione tokenów bufora jest zliczane kolejno, a po przekroczeniu progu alarm
 * braku pokrycia jest zgłaszany jednorazowo.
 *
 * @param states Odwzorowanie źródła na jego stan pokrycia, aktualizowane w miejscu.
 * @param source Identyfikator źródła żądania.
 * @param usage Dane rozliczeniowe odpowiedzi albo wartość niezdefiniowana.
 * @param keys Konfiguracja sektora zawierająca progi oceny pokrycia.
 * @returns Werdykt opisujący wynik oceny pokrycia dla danego żądania.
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
 * Rozpoznaje, czy dostawca nie wspiera znacznika ogona konfiguracji systemowej. Brak danych
 * rozliczeniowych albo zapis do bufora przy małym wejściu jest traktowany jako brak wsparcia.
 *
 * @param usage Dane rozliczeniowe odpowiedzi albo wartość niezdefiniowana.
 * @param keys Konfiguracja sektora zawierająca próg minimalnego wejścia.
 * @returns Wartość prawda, gdy znacznik ogona konfiguracji systemowej nie jest wspierany.
 */
function apiSystemMarkerUnsupported(usage: Usage | undefined, keys: CacheKeys): boolean {
  const input = usage?.input_tokens ?? 0;
  const read = usage?.cache_read_input_tokens ?? 0;
  const creation = creationTokens(usage);
  const anyUsage = input + read + creation > 0;
  const lowInputWrite = creation > 0 && input < keys.apiSystemMinInputTokens;
  return !anyUsage || lowInputWrite;
}

export { apiSystemMarkerUnsupported, assessCoverage, creationTokens };
export type { CoverageState, CoverageVerdict };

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
