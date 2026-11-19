// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Klasyfikacja bloków do segmentów T0, T1 i T2.

import type { Block, BlockInput, BlockKind, Segment } from "./block.ts";

interface SegmentRules {
  t1MinAgeTurns: number;
}

/** Narzędzia i system to T0, kontekst T1, tury od progu wieku T1, pozostałe tury T2. */
function classifyKind(kind: BlockKind, age: number, rules: SegmentRules): Segment {
  if (kind === "tool" || kind === "system") return "T0";
  if (kind === "context") return "T1";
  return age >= rules.t1MinAgeTurns ? "T1" : "T2";
}

function classify(input: BlockInput, rules: SegmentRules): Segment {
  return classifyKind(input.kind, input.age ?? 0, rules);
}

function orderedBySegment(blocks: readonly Block[]): boolean {
  let rank = 0;
  for (const block of blocks) {
    const next = block.segment === "T0" ? 0 : block.segment === "T1" ? 1 : 2;
    if (next < rank) return false;
    rank = next;
  }
  return true;
}

/** Granice segmentów są kandydatami na znaczniki. */
function segmentBoundaries(blocks: readonly Block[]): number[] {
  const boundaries: number[] = [];
  for (let i = 1; i < blocks.length; i++) {
    const prev = blocks[i - 1];
    const cur = blocks[i];
    if (prev !== undefined && cur !== undefined && prev.segment !== cur.segment) boundaries.push(i);
  }
  return boundaries;
}

export { classify, classifyKind, orderedBySegment, segmentBoundaries };
export type { SegmentRules };
