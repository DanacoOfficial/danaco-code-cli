// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: simulation (sektor cache Danaco Code).
// Odpowiedzialność: moduł porównuje scenariusze planowania bufora, różniące się przypięciami
//   oraz trybem polityki, a także plan odczytany z żądania względem planu bazowego wyznaczonego
//   przez koordynatora planowania, i zestawia wyniki w tabelę.
// Zależności: typy koordynatora planowania, danych wejściowych oraz planu bufora, a także typ
//   trybu polityki z modułu konfiguracji sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Allocator, AllocatorInput, CachePlan } from "./allocator.ts";
import type { PolicyMode } from "./keys.ts";

/**
 * Scenariusz symulacji. Pole `label` zawiera etykietę, a opcjonalne `pins` oraz `policy` przypięcia
 * i tryb polityki nadpisujące wartości danych wejściowych.
 */
interface Scenario {
  label: string;
  pins?: readonly string[];
  policy?: PolicyMode;
}

/**
 * Wiersz tabeli symulacji. Pola zawierają etykietę, liczbę znaczników, oczekiwany zysk, różnicę
 * zysku względem planu bazowego oraz tekstowe zestawienie czasów życia znaczników.
 */
interface SimulationRow {
  label: string;
  breakpoints: number;
  expectedGain: number;
  deltaGain: number;
  ttls: string;
}

/**
 * Wynik symulacji. Pole `baseline` zawiera plan bazowy, a `rows` wiersze porównania scenariuszy.
 */
interface Simulation {
  baseline: CachePlan;
  rows: SimulationRow[];
}

/**
 * Składa wiersz tabeli symulacji z planu oraz planu bazowego.
 *
 * @param label Etykieta wiersza.
 * @param plan Plan bufora danego scenariusza.
 * @param baseline Plan bazowy stanowiący punkt odniesienia.
 * @returns Wiersz tabeli symulacji z zyskiem oraz różnicą zysku.
 */
function row(label: string, plan: CachePlan, baseline: CachePlan): SimulationRow {
  return {
    label,
    breakpoints: plan.breakpoints.length,
    expectedGain: plan.expectedGain,
    deltaGain: plan.expectedGain - baseline.expectedGain,
    ttls: plan.breakpoints.map((b) => b.ttl).join(","),
  };
}

/**
 * Przeprowadza symulację planowania bufora dla zestawu scenariuszy. Niepoprawny plan bazowy daje
 * wynik niezdefiniowany, a scenariusz zakończony błędem jest pomijany. Plan obserwowany, gdy podany,
 * jest umieszczany jako pierwszy wiersz.
 *
 * @param allocator Koordynator planowania bufora.
 * @param input Dane wejściowe planowania.
 * @param scenarios Lista scenariuszy do porównania.
 * @param observed Opcjonalny plan obserwowany wraz z etykietą.
 * @returns Wynik symulacji albo wartość niezdefiniowana, gdy plan bazowy jest niepoprawny.
 */
function simulate(allocator: Allocator, input: AllocatorInput, scenarios: readonly Scenario[], observed?: { label: string; plan: CachePlan }): Simulation | undefined {
  const base = allocator.plan(input);
  if (!base.ok) return undefined;
  const rows = scenarios.flatMap((scenario) => {
    const pins = scenario.pins ?? input.pins;
    const policy = scenario.policy ?? input.policy;
    const result = allocator.plan({ blocks: input.blocks, ...(pins !== undefined ? { pins } : {}), ...(policy !== undefined ? { policy } : {}) });
    return result.ok ? [row(scenario.label, result.value, base.value)] : [];
  });
  return { baseline: base.value, rows: observed === undefined ? rows : [row(observed.label, observed.plan, base.value), ...rows] };
}

export { simulate };
export type { Scenario, Simulation, SimulationRow };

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
