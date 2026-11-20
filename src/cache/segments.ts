// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Segmenty bloków.

import type { Block, BlockKind, Segment } from "./block.ts";

interface SegmentRules {
  t1MinAgeTurns: number;
}

function classifyKind(kind: BlockKind, age: number, rules: SegmentRules): Segment {
  if (kind === "tool" || kind === "system") return "T0";
  if (kind === "context") return "T1";
  return age >= rules.t1MinAgeTurns ? "T1" : "T2";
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

export { classifyKind, orderedBySegment };
export type { SegmentRules };
