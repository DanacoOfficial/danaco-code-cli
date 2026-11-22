// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: planner-select (sektor cache Danaco Code).
// Odpowiedzialność: moduł wybiera planistę znaczników wiadomości na podstawie zmiennej
//   konfiguracji: planistę bazowy w trybie prototype albo planistę oparty na koordynatorze
//   planowania, który rozmieszcza znaczniki w tym samym budżecie.
// Zależności: funkcje definicji i odczytu grupy konfiguracji oraz typ źródła zmiennych,
//   konstruktory koordynatora planowania, estymatora i prognozy, funkcje i typy modułu
//   rozmieszczania znaczników oraz typy bloku i konfiguracji sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { createAllocator } from "./allocator.ts";
import { createEstimator } from "./estimator.ts";
import { createForecast } from "./forecast.ts";
import { isStampableEntry, selectMarkerIndices } from "./placement.ts";
import type { BlockInput } from "./block.ts";
import type { CacheKeys } from "./keys.ts";
import type { Placement, PlacementInput, TranscriptEntry } from "./placement.ts";

/** Grupa konfiguracji z wyborem planisty znaczników. */
const CACHE_PLANNER = defineGroup("CACHE", { PLANNER: { kind: "string", fallback: "prototype" } });

/** Nazwa planisty znaczników: bazowy w trybie prototype albo oparty na koordynatorze planowania. */
type PlannerName = "prototype" | "allocator";

/**
 * Selektor znaczników wiadomości. Pole `name` zawiera nazwę planisty, a metoda `select` wyznacza
 * rozmieszczenie znaczników dla danych wejściowych.
 */
interface MarkerSelector {
  name: PlannerName;
  select(input: PlacementInput): Placement;
}

/**
 * Odczytuje nazwę planisty znaczników z konfiguracji. Wartość inna niż nazwa planisty opartego na
 * koordynatorze planowania oznacza planistę bazowy w trybie prototype.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Nazwa wybranego planisty znaczników.
 */
function plannerName(env: EnvSource): PlannerName {
  return readGroup(CACHE_PLANNER, env).PLANNER === "allocator" ? "allocator" : "prototype";
}

/**
 * Rozpoznaje, czy wpis transkryptu może zostać oznaczony znacznikiem. Wpisy konfiguracji systemowej
 * oraz ulotne wpisy użytkownika są wykluczone.
 *
 * @param entry Wpis transkryptu.
 * @param whitespaceUnstampable Wartość prawda, gdy wpis złożony wyłącznie z białych znaków nie
 *   podlega oznaczeniu.
 * @returns Wartość prawda, gdy wpis może zostać oznaczony znacznikiem.
 */
function markable(entry: TranscriptEntry, whitespaceUnstampable: boolean): boolean {
  if (entry.type === "api_system" || (entry.type === "user" && entry.ephemeral === true)) return false;
  return isStampableEntry(entry, whitespaceUnstampable);
}

/**
 * Wyznacza indeksy kandydujące do oznaczenia. Kandydaci nie wykraczają poza ostatni znacznik
 * planisty bazowego, dzięki czemu reguły pomijania zapisu bufora oraz ogona konfiguracji systemowej
 * pozostają w mocy.
 *
 * @param input Dane wejściowe rozmieszczania znaczników.
 * @param base Rozmieszczenie wyznaczone przez planistę bazowy.
 * @returns Posortowana lista indeksów kandydujących do oznaczenia.
 */
function candidates(input: PlacementInput, base: Placement): number[] {
  const found = new Set(base.markerIndices);
  input.entries.forEach((entry, index) => {
    if (index <= base.lastMarkerIndex && markable(entry, input.whitespaceUnstampable)) found.add(index);
  });
  return [...found].sort((a, b) => a - b);
}

/**
 * Tworzy bloki wejściowe dla pozycji kandydujących. Każdy blok kończy się na pozycji kandydata,
 * a jego wiekiem jest liczba późniejszych wiadomości użytkownika.
 *
 * @param entries Wpisy transkryptu.
 * @param positions Posortowane pozycje kandydujące.
 * @returns Lista bloków wejściowych odpowiadających pozycjom kandydującym.
 */
function candidateBlocks(entries: readonly TranscriptEntry[], positions: readonly number[]): BlockInput[] {
  const later: number[] = new Array<number>(entries.length + 1).fill(0);
  for (let index = entries.length - 1; index >= 0; index--) later[index] = later[index + 1]! + (entries[index]!.type === "user" ? 1 : 0);
  let start = 0;
  return positions.map((position) => {
    const text = JSON.stringify(entries.slice(start, position + 1).map((entry) => entry.message.content));
    start = position + 1;
    return { id: String(position), kind: "turn", text, age: later[position + 1]! };
  });
}

/**
 * Buduje selektor oparty na koordynatorze planowania. Selektor rejestruje czas wywołania w prognozie,
 * zachowuje przypięte znaczniki planisty bazowego i rozmieszcza pozostałe w dostępnym budżecie.
 *
 * @param keys Konfiguracja sektora buforowania.
 * @param now Funkcja zwracająca bieżący znacznik czasu.
 * @returns Funkcja wyznaczająca rozmieszczenie znaczników dla danych wejściowych.
 */
function allocatorSelector(keys: CacheKeys, now: () => number): (input: PlacementInput) => Placement {
  const forecast = createForecast(keys.forecastAlpha);
  const estimator = createEstimator(keys.charsPerToken, keys.forecastAlpha);
  return (input) => {
    forecast.observe(now());
    const base = selectMarkerIndices(input);
    const pins = [...base.markerIndices].filter((index) => index !== base.lastMarkerIndex);
    const free = base.markerIndices.size - pins.length;
    if (!input.cachingEnabled || free <= 0) return base;
    const positions = candidates(input, base);
    const allocator = createAllocator({ ...keys, maxBreakpoints: free, protectLeadingBlocks: 0 }, estimator, forecast);
    const planned = allocator.plan({ blocks: allocator.prepare(candidateBlocks(input.entries, positions)) });
    if (!planned.ok) return base;
    const chosen = new Set([...pins, ...planned.value.breakpoints.map((mark) => positions[mark.index]!)]);
    return { ...base, markerIndices: chosen, lastMarkerIndex: chosen.size === 0 ? -1 : Math.max(...chosen) };
  };
}

/**
 * Tworzy selektor znaczników dla wskazanego planisty.
 *
 * @param name Nazwa planisty znaczników.
 * @param keys Konfiguracja sektora buforowania.
 * @param now Funkcja zwracająca bieżący znacznik czasu.
 * @returns Selektor znaczników zgodny z wybranym planistą.
 */
function createMarkerSelector(name: PlannerName, keys: CacheKeys, now: () => number = Date.now): MarkerSelector {
  return { name, select: name === "allocator" ? allocatorSelector(keys, now) : selectMarkerIndices };
}

export { createMarkerSelector, plannerName };
export type { MarkerSelector, PlannerName };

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
