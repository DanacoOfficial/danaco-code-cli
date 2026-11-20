// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dobór najwyżej k znaczników programowaniem dynamicznym; niestabilne bloki obniżają zysk.

import type { Block, Segment } from "./block.ts";
import type { CostModel } from "./cost-model.ts";
import type { Ttl } from "./keys.ts";

/** Stabilność to prawdopodobieństwo, że blok nie zmieni się do następnego wywołania. */
interface StabilityModel {
  stability(block: Block): number;
}

interface BreakpointPlan {
  positions: number[];
  expectedGain: number;
}

interface BreakpointOptions {
  maxBreakpoints: number;
  expectedReads: number;
  pins: readonly number[];
  writeTtl: Ttl;
  /** Bloki o indeksie poniżej tej wartości nie niosą znacznika (literał tożsamości). */
  minPosition?: number;
}

function segmentStability(table: Record<Segment, number>): StabilityModel {
  return { stability: (block) => table[block.segment] };
}

/** Zysk odcinka: odczyty razy najsłabsza stabilność razy oszczędność, minus koszt zapisu. */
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

/** Zysk zadanego układu znaczników liczony tą samą miarą co wybór programowaniem dynamicznym. */
function positionsGain(blocks: readonly Block[], marks: readonly { index: number; ttl: Ttl }[], model: StabilityModel, cost: CostModel, reads: number): number {
  let from = 0;
  let total = 0;
  for (const mark of [...marks].sort((a, b) => a.index - b.index)) {
    total += spanGain(blocks, from, mark.index, model, cost, Math.max(1, reads), mark.ttl);
    from = mark.index + 1;
  }
  return total;
}

/** Tablice programowania dynamicznego: best[j][i] to zysk j znaczników z ostatnim na pozycji i. */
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

/** Przypięcia operatora są dołączane do planu po wyborze znaczników. */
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
