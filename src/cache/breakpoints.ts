// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł doboru znaczników. Odpowiada za wybór najwyżej k pozycji znaczników
// programowaniem dynamicznym z karą za niestabilne bloki i z przypięciami operatora.

import type { Block, Segment } from "./block.ts";
import type { CostModel } from "./cost-model.ts";
import type { Ttl } from "./keys.ts";

// --- Model stabilności, plan i opcje doboru ---
/** Model stabilności bloku: prawdopodobieństwo, że blok nie zmieni się do następnego wywołania. */
interface StabilityModel {
  stability(block: Block): number;
}

/** Wynik doboru: posortowane indeksy znaczników i oczekiwany zysk planu. */
interface BreakpointPlan {
  positions: number[];
  expectedGain: number;
}

/** Opcje doboru: limit znaczników, oczekiwane odczyty, przypięcia operatora i TTL zapisu. */
interface BreakpointOptions {
  maxBreakpoints: number;
  expectedReads: number;
  pins: readonly number[];
  writeTtl: Ttl;
}

// --- Stabilność z tabeli per segment ---
/** Model stabilności z tabeli wartości per segment. */
function segmentStability(table: Record<Segment, number>): StabilityModel {
  return { stability: (block) => table[block.segment] };
}

// --- Oczekiwany zysk odcinka między znacznikami ---
/**
 * Oczekiwany zysk odcinka bloków między znacznikami: odczyty razy najsłabsza stabilność razy
 * oszczędność minus koszt zapisu odcinka.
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

// --- Dobór znaczników programowaniem dynamicznym ---
/**
 * Dobiera najwyżej k znaczników programowaniem dynamicznym po pozycji i liczbie użytych
 * znaczników; plan musi obejmować przypięcia, które są dołączane po wyborze.
 */
function selectBreakpoints(blocks: readonly Block[], model: StabilityModel, cost: CostModel, options: BreakpointOptions): BreakpointPlan {
  const n = blocks.length;
  const k = Math.min(options.maxBreakpoints, n);
  if (n === 0 || k === 0) return { positions: [], expectedGain: 0 };
  const reads = Math.max(1, options.expectedReads);
  const pins = new Set(options.pins.filter((p) => p >= 0 && p < n));
  const gain = (from: number, to: number): number => spanGain(blocks, from, to, model, cost, reads, options.writeTtl);
  const best: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n).fill(Number.NEGATIVE_INFINITY));
  const prev: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n).fill(-1));
  for (let i = 0; i < n; i++) best[1]![i] = gain(0, i);
  for (let j = 2; j <= k; j++)
    for (let i = j - 1; i < n; i++)
      for (let p = j - 2; p < i; p++) {
        const candidate = best[j - 1]![p]! + gain(p + 1, i);
        if (candidate > best[j]![i]!) {
          best[j]![i] = candidate;
          prev[j]![i] = p;
        }
      }
  let bestJ = 0;
  let bestI = -1;
  let bestValue = 0;
  for (let j = 1; j <= k; j++)
    for (let i = 0; i < n; i++) {
      const value = best[j]![i]!;
      const covers = [...pins].every((pin) => pin <= i);
      if (covers && value > bestValue) {
        bestValue = value;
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

export { segmentStability, selectBreakpoints, spanGain };
export type { BreakpointOptions, BreakpointPlan, StabilityModel };
