// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł symulacji. Odpowiada za porównanie scenariuszy (przypięcia, polityka)
// z planem bazowym bez wpływu na stan allocatora.

import type { Allocator, AllocatorInput, CachePlan } from "./allocator.ts";
import type { PolicyMode } from "./keys.ts";

// --- Scenariusz, wiersz i wynik symulacji ---
interface Scenario {
  label: string;
  pins?: readonly string[];
  policy?: PolicyMode;
}

interface SimulationRow {
  label: string;
  breakpoints: number;
  expectedGain: number;
  deltaGain: number;
  ttls: string;
}

interface Simulation {
  baseline: CachePlan;
  rows: SimulationRow[];
}

// --- Symulacja scenariuszy względem planu bazowego ---
function simulate(allocator: Allocator, input: AllocatorInput, scenarios: readonly Scenario[]): Simulation | undefined {
  const base = allocator.plan(input);
  if (!base.ok) return undefined;
  const rows = scenarios.flatMap((scenario) => {
    const pins = scenario.pins ?? input.pins;
    const policy = scenario.policy ?? input.policy;
    const result = allocator.plan({ blocks: input.blocks, ...(pins !== undefined ? { pins } : {}), ...(policy !== undefined ? { policy } : {}) });
    if (!result.ok) return [];
    return [
      {
        label: scenario.label,
        breakpoints: result.value.breakpoints.length,
        expectedGain: result.value.expectedGain,
        deltaGain: result.value.expectedGain - base.value.expectedGain,
        ttls: result.value.breakpoints.map((b) => b.ttl).join(","),
      },
    ];
  });
  return { baseline: base.value, rows };
}

export { simulate };
export type { Scenario, Simulation, SimulationRow };
