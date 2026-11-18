// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł widoku panelu cache. Odpowiada za model widoku dla operatora:
// pasek segmentów, znaczniki, sumy księgi i ostrzeżenie o utracie prefiksu.

import type { Segment } from "./block.ts";
import type { Block } from "./block.ts";
import type { CachePlan } from "./allocator.ts";
import type { LedgerTotals } from "./ledger.ts";
import type { Invalidation } from "./invalidation.ts";

// --- Elementy modelu widoku ---
/** Pasek jednego segmentu w panelu: tokeny, udział i liczba znaczników. */
interface SegmentBar {
  segment: Segment;
  tokens: number;
  share: number;
  breakpoints: number;
}

/** Model widoku panelu cache dla operatora. */
interface CachePanelView {
  kind: "cache-panel";
  title: string;
  bars: SegmentBar[];
  breakpoints: Array<{ blockId: string; segment: Segment; ttl: string }>;
  totals: LedgerTotals;
  invalidation: Invalidation | undefined;
  reasons: string[];
  severity: "info" | "warning";
}

// --- Budowa modelu widoku panelu ---
/**
 * Buduje model widoku: paski segmentów, znaczniki, sumy księgi; utrata prefiksu podnosi
 * ważność do ostrzeżenia.
 */
function cachePanelView(blocks: readonly Block[], plan: CachePlan, totals: LedgerTotals, invalidation: Invalidation | undefined): CachePanelView {
  const tokensBySegment: Record<Segment, number> = { T0: 0, T1: 0, T2: 0 };
  const marksBySegment: Record<Segment, number> = { T0: 0, T1: 0, T2: 0 };
  for (const block of blocks) tokensBySegment[block.segment] += block.tokens;
  for (const breakpoint of plan.breakpoints) {
    const block = blocks[breakpoint.index];
    if (block !== undefined) marksBySegment[block.segment]++;
  }
  const total = Math.max(1, plan.totalTokens);
  const bars = (["T0", "T1", "T2"] as const).map((segment) => ({
    segment,
    tokens: tokensBySegment[segment],
    share: tokensBySegment[segment] / total,
    breakpoints: marksBySegment[segment],
  }));
  return {
    kind: "cache-panel",
    title: "Prompt cache",
    bars,
    breakpoints: plan.breakpoints.map((b) => ({ blockId: b.blockId, segment: blocks[b.index]?.segment ?? "T2", ttl: b.ttl })),
    totals,
    invalidation,
    reasons: plan.reasons,
    severity: invalidation !== undefined && invalidation.reason !== "unchanged" && invalidation.lostTokens > 0 ? "warning" : "info",
  };
}

export { cachePanelView };
export type { CachePanelView, SegmentBar };
