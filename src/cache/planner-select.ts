// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wybór planisty znaczników wiadomości zmienną DANACO_CACHE_PLANNER: planista zgodny z
// pierwowzorem albo allocator, który wybiera pozycje w tym samym budżecie znaczników.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { createAllocator } from "./allocator.ts";
import { createEstimator } from "./estimator.ts";
import { createForecast } from "./forecast.ts";
import { isStampableEntry, selectMarkerIndices } from "./placement.ts";
import type { BlockInput } from "./block.ts";
import type { CacheKeys } from "./keys.ts";
import type { Placement, PlacementInput, TranscriptEntry } from "./placement.ts";

const CACHE_PLANNER = defineGroup("CACHE", { PLANNER: { kind: "string", fallback: "prototype" } });

type PlannerName = "prototype" | "allocator";

interface MarkerSelector {
  name: PlannerName;
  select(input: PlacementInput): Placement;
}

/** Wartość nieznana oznacza planistę zgodnego z pierwowzorem. */
function plannerName(env: EnvSource): PlannerName {
  return readGroup(CACHE_PLANNER, env).PLANNER === "allocator" ? "allocator" : "prototype";
}

function markable(entry: TranscriptEntry, whitespaceUnstampable: boolean): boolean {
  if (entry.type === "api_system" || (entry.type === "user" && entry.ephemeral === true)) return false;
  return isStampableEntry(entry, whitespaceUnstampable);
}

/** Kandydaci leżą nie dalej niż ostatni znacznik pierwowzoru, więc reguły skipCacheWrite i ogona api_system zostają. */
function candidates(input: PlacementInput, base: Placement): number[] {
  const found = new Set(base.markerIndices);
  input.entries.forEach((entry, index) => {
    if (index <= base.lastMarkerIndex && markable(entry, input.whitespaceUnstampable)) found.add(index);
  });
  return [...found].sort((a, b) => a - b);
}

/** Blok kończy się na kandydacie; wiekiem jest liczba późniejszych wiadomości użytkownika. */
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

function createMarkerSelector(name: PlannerName, keys: CacheKeys, now: () => number = Date.now): MarkerSelector {
  return { name, select: name === "allocator" ? allocatorSelector(keys, now) : selectMarkerIndices };
}

export { createMarkerSelector, plannerName };
export type { MarkerSelector, PlannerName };
