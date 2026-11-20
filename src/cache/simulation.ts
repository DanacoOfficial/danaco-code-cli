// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Porównanie scenariuszy (przypięcia, polityka) i planu z żądania z planem bazowym allocatora.

import type { Allocator, AllocatorInput, CachePlan } from "./allocator.ts";
import type { PolicyMode } from "./keys.ts";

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

function row(label: string, plan: CachePlan, baseline: CachePlan): SimulationRow {
  return {
    label,
    breakpoints: plan.breakpoints.length,
    expectedGain: plan.expectedGain,
    deltaGain: plan.expectedGain - baseline.expectedGain,
    ttls: plan.breakpoints.map((b) => b.ttl).join(","),
  };
}

/** Nieprawidłowy plan bazowy daje undefined, a scenariusz z błędem jest pomijany. */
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
