// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: breakpoints (sektor cache Danaco Code).
// Odpowiedzialność: moduł dobiera rozmieszczenie najwyżej k znaczników bufora metodą
//   programowania dynamicznego, maksymalizując oczekiwany zysk z buforowania; bloki o niższej
//   stabilności obniżają zysk odcinka, a przypięcia operatora są dołączane do wyniku.
// Zależności: typy `Block` oraz `Segment` z modułu opisu bloku, typ `CostModel` z modułu modelu
//   kosztu oraz typ `Ttl` z modułu konfiguracji sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Block, Segment } from "./block.ts";
import type { CostModel } from "./cost-model.ts";
import type { Ttl } from "./keys.ts";

/**
 * Model stabilności bloku. Metoda `stability` zwraca prawdopodobieństwo, że blok pozostanie
 * niezmieniony do następnego wywołania, jako liczbę z przedziału od zera do jednego.
 */
interface StabilityModel {
  stability(block: Block): number;
}

/**
 * Plan rozmieszczenia znaczników. Pole `positions` zawiera posortowane indeksy bloków, na których
 * umieszczany jest znacznik, a `expectedGain` oczekiwany zysk wybranego układu.
 */
interface BreakpointPlan {
  positions: number[];
  expectedGain: number;
}

/**
 * Parametry doboru znaczników. Pole `maxBreakpoints` ogranicza liczbę znaczników, `expectedReads`
 * określa oczekiwaną liczbę odczytów, `pins` indeksy przypięć operatora, `writeTtl` czas życia
 * uwzględniany w koszcie zapisu, a opcjonalne `minPosition` najniższy indeks bloku, na którym
 * wolno umieścić znacznik.
 */
interface BreakpointOptions {
  maxBreakpoints: number;
  expectedReads: number;
  pins: readonly number[];
  writeTtl: Ttl;
  /** Bloki o indeksie poniżej tej wartości nie niosą znacznika (literał tożsamości). */
  minPosition?: number;
}

/**
 * Tworzy model stabilności odczytujący prawdopodobieństwo niezmienności bloku z tablicy segmentów.
 *
 * @param table Tablica przypisująca każdemu segmentowi prawdopodobieństwo stabilności.
 * @returns Model stabilności oparty na segmencie bloku.
 */
function segmentStability(table: Record<Segment, number>): StabilityModel {
  return { stability: (block) => table[block.segment] };
}

/**
 * Oblicza oczekiwany zysk odcinka bloków objętych jednym znacznikiem jako iloczyn liczby odczytów,
 * najniższej stabilności w odcinku oraz oszczędności odczytu, pomniejszony o koszt zapisu znacznika.
 *
 * @param blocks Uporządkowana sekwencja bloków promptu.
 * @param from Indeks pierwszego bloku odcinka.
 * @param to Indeks ostatniego bloku odcinka.
 * @param model Model stabilności bloków.
 * @param cost Model kosztu wyznaczający oszczędność odczytu oraz koszt zapisu.
 * @param reads Oczekiwana liczba odczytów odcinka.
 * @param ttl Czas życia znacznika uwzględniany w koszcie zapisu.
 * @returns Oczekiwany zysk netto odcinka.
 */
function spanGain(blocks: readonly Block[], from: number, to: number, model: StabilityModel, cost: CostModel, reads: number, ttl: Ttl): number {
  let tokens = 0;
  let stability = 1;
  for (let i = from; i <= to; i++) {
    const block = blocks[i];
    if (block === undefined) continue;
    tokens += block.tokens;
    stability = Math.min(stability, model.stability(block));
  }
  return reads * stability * cost.savingPerRead(tokens) - cost.writeCost(tokens, ttl);
}

/**
 * Oblicza oczekiwany zysk zadanego układu znaczników tą samą miarą, którą posługuje się dobór
 * znaczników metodą programowania dynamicznego. Znaczniki są rozpatrywane w kolejności rosnących
 * indeksów, a każdy wyznacza odcinek kończący się na jego pozycji.
 *
 * @param blocks Uporządkowana sekwencja bloków promptu.
 * @param marks Układ znaczników opisany indeksem bloku oraz przypisanym czasem życia.
 * @param model Model stabilności bloków.
 * @param cost Model kosztu wyznaczający oszczędność odczytu oraz koszt zapisu.
 * @param reads Oczekiwana liczba odczytów.
 * @returns Łączny oczekiwany zysk wszystkich odcinków wyznaczonych przez znaczniki.
 */
function positionsGain(blocks: readonly Block[], marks: readonly { index: number; ttl: Ttl }[], model: StabilityModel, cost: CostModel, reads: number): number {
  let from = 0;
  let total = 0;
  for (const mark of [...marks].sort((a, b) => a.index - b.index)) {
    total += spanGain(blocks, from, mark.index, model, cost, Math.max(1, reads), mark.ttl);
    from = mark.index + 1;
  }
  return total;
}

/**
 * Wypełnia tablice programowania dynamicznego, w których element `best[j][i]` zawiera najwyższy zysk
 * układu j znaczników z ostatnim znacznikiem na pozycji i, a `prev[j][i]` pozycję poprzedniego
 * znacznika umożliwiającą odtworzenie rozwiązania.
 *
 * @param blocks Uporządkowana sekwencja bloków promptu.
 * @param k Maksymalna liczba rozpatrywanych znaczników.
 * @param floor Najniższy dopuszczalny indeks znacznika.
 * @param value Funkcja wyznaczająca zysk odcinka z liczby tokenów oraz najniższej stabilności.
 * @param model Model stabilności bloków.
 * @returns Para tablic najwyższego zysku oraz poprzednich pozycji.
 */
function fillTables(blocks: readonly Block[], k: number, floor: number, value: (tokens: number, stability: number) => number, model: StabilityModel): { best: number[][]; prev: number[][] } {
  const n = blocks.length;
  const best: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n).fill(Number.NEGATIVE_INFINITY));
  const prev: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n).fill(-1));
  let tokens = 0;
  let stability = 1;
  blocks.forEach((block, i) => {
    tokens += block.tokens;
    stability = Math.min(stability, model.stability(block));
    if (i >= floor) best[1]![i] = value(tokens, stability);
  });
  for (let j = 2; j <= k; j++)
    for (let i = Math.max(j - 1, floor); i < n; i++) {
      let span = 0;
      let weakest = 1;
      for (let p = i - 1; p >= Math.max(j - 2, floor); p--) {
        span += blocks[p + 1]!.tokens;
        weakest = Math.min(weakest, model.stability(blocks[p + 1]!));
        const candidate = best[j - 1]![p]! + value(span, weakest);
        if (candidate >= best[j]![i]! && candidate > Number.NEGATIVE_INFINITY) {
          best[j]![i] = candidate;
          prev[j]![i] = p;
        }
      }
    }
  return { best, prev };
}

/**
 * Wybiera rozmieszczenie znaczników maksymalizujące oczekiwany zysk z buforowania metodą
 * programowania dynamicznego. Przypięcia operatora są dołączane do planu po wyborze, a wynikowa
 * liczba znaczników nie przekracza zadanego limitu.
 *
 * @param blocks Uporządkowana sekwencja bloków promptu.
 * @param model Model stabilności bloków.
 * @param cost Model kosztu wyznaczający oszczędność odczytu oraz koszt zapisu.
 * @param options Parametry doboru: limit, oczekiwane odczyty, przypięcia, czas życia oraz próg
 *   pozycji.
 * @returns Plan rozmieszczenia znaczników wraz z oczekiwanym zyskiem; plan pusty dla braku bloków
 *   albo zerowego limitu.
 */
function selectBreakpoints(blocks: readonly Block[], model: StabilityModel, cost: CostModel, options: BreakpointOptions): BreakpointPlan {
  const n = blocks.length;
  const k = Math.min(options.maxBreakpoints, n);
  if (n === 0 || k === 0) return { positions: [], expectedGain: 0 };
  const reads = Math.max(1, options.expectedReads);
  const floor = Math.max(0, options.minPosition ?? 0);
  const pins = new Set(options.pins.filter((p) => p >= floor && p < n));
  const value = (tokens: number, stability: number): number => reads * stability * cost.savingPerRead(tokens) - cost.writeCost(tokens, options.writeTtl);
  const { best, prev } = fillTables(blocks, k, floor, value, model);
  const lastPin = Math.max(-1, ...pins);
  let bestJ = 0;
  let bestI = -1;
  let bestValue = 0;
  for (let j = 1; j <= k; j++)
    for (let i = Math.max(floor, lastPin); i < n; i++) {
      const total = best[j]![i]!;
      if (total > bestValue) {
        bestValue = total;
        bestJ = j;
        bestI = i;
      }
    }
  const positions: number[] = [];
  for (let j = bestJ, i = bestI; j >= 1 && i >= 0; j--) {
    positions.unshift(i);
    i = prev[j]![i]!;
  }
  const merged = Array.from(new Set([...positions, ...pins])).sort((a, b) => a - b).slice(-k);
  return { positions: merged, expectedGain: bestValue };
}

export { positionsGain, segmentStability, selectBreakpoints, spanGain };
export type { BreakpointOptions, BreakpointPlan, StabilityModel };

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
