// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł segmentacji. Odpowiada za przypisanie bloku do segmentu T0/T1/T2
// według rodzaju i wieku oraz za kontrolę porządku i granic segmentów.

import type { Block, BlockInput, BlockKind, Segment } from "./block.ts";

// --- Reguły segmentacji ---
/** Reguły segmentacji: od ilu tur wieku blok rozmowy przechodzi z T2 do T1. */
interface SegmentRules {
  t1MinAgeTurns: number;
}

// --- Klasyfikacja bloku do segmentu ---
/**
 * Przypisuje segment według rodzaju bloku i wieku: narzędzia i system T0, kontekst T1,
 * tury starsze niż próg T1, świeże T2.
 */
function classifyKind(kind: BlockKind, age: number, rules: SegmentRules): Segment {
  if (kind === "tool" || kind === "system") return "T0";
  if (kind === "context") return "T1";
  return age >= rules.t1MinAgeTurns ? "T1" : "T2";
}

/** Klasyfikuje blok wejściowy; brak wieku traktuje jak zero tur. */
function classify(input: BlockInput, rules: SegmentRules): Segment {
  return classifyKind(input.kind, input.age ?? 0, rules);
}

// --- Porządek i granice segmentów w liście bloków ---
/**
 * Czy lista bloków zachowuje porządek T0 → T1 → T2; porządek jest warunkiem stabilnego prefiksu.
 */
function orderedBySegment(blocks: readonly Block[]): boolean {
  let rank = 0;
  for (const block of blocks) {
    const next = block.segment === "T0" ? 0 : block.segment === "T1" ? 1 : 2;
    if (next < rank) return false;
    rank = next;
  }
  return true;
}

/** Indeksy bloków, od których zaczyna się kolejny segment; kandydaci na znaczniki. */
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
