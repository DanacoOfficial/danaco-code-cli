// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Model widoku panelu cache dla Operatora: stan z dziennika, znaczniki ostatniego żądania,
// udział segmentów, wyjaśnienie unieważnienia i symulacja polityk.

import type { Block, Segment } from "./block.ts";
import type { CachePlan } from "./allocator.ts";
import type { Invalidation } from "./invalidation.ts";
import type { RequestSnapshot, SnapshotMarker } from "./request-snapshot.ts";
import type { Simulation } from "./simulation.ts";
import type { CacheStatus } from "./status.ts";

interface SegmentBar {
  segment: Segment;
  tokens: number;
  share: number;
  breakpoints: number;
}

interface PanelMarker extends SnapshotMarker {
  blockId: string;
  segment: Segment;
}

interface ForecastView {
  gapSeconds: number | null;
  expectedReads: number;
  samples: number;
  charsPerToken: number;
}

interface CachePanelView {
  kind: "cache-panel";
  title: string;
  status: CacheStatus;
  bars: SegmentBar[];
  markers: PanelMarker[];
  plan: CachePlan | undefined;
  invalidation: Invalidation | undefined;
  simulation: Simulation | undefined;
  forecast: ForecastView;
  severity: "info" | "warning";
}

interface PanelInput {
  status: CacheStatus;
  snapshot: RequestSnapshot | undefined;
  plan: CachePlan | undefined;
  invalidation: Invalidation | undefined;
  simulation: Simulation | undefined;
  forecast: ForecastView;
}

function segmentBars(blocks: readonly Block[], plan: CachePlan | undefined): SegmentBar[] {
  const tokens: Record<Segment, number> = { T0: 0, T1: 0, T2: 0 };
  const marks: Record<Segment, number> = { T0: 0, T1: 0, T2: 0 };
  for (const block of blocks) tokens[block.segment] += block.tokens;
  for (const mark of plan?.breakpoints ?? []) {
    const block = blocks[mark.index];
    if (block !== undefined) marks[block.segment]++;
  }
  const total = Math.max(1, tokens.T0 + tokens.T1 + tokens.T2);
  return (["T0", "T1", "T2"] as const).map((segment) => ({ segment, tokens: tokens[segment], share: tokens[segment] / total, breakpoints: marks[segment] }));
}

function lossy(invalidation: Invalidation | undefined): boolean {
  return invalidation !== undefined && invalidation.reason !== "unchanged" && invalidation.reason !== "appended" && invalidation.lostTokens > 0;
}

/** Strata prefiksu, chybienie, wyczerpana degradacja albo alarm pokrycia podnoszą ważność do ostrzeżenia. */
function cachePanelView(input: PanelInput): CachePanelView {
  const blocks = input.snapshot?.blocks ?? [];
  const status = input.status;
  const warning = lossy(input.invalidation) || status.last?.outcome === "miss" || status.degraded?.state === "spent" || status.coverage === "fire";
  return {
    kind: "cache-panel",
    title: "Prompt cache",
    status,
    bars: segmentBars(blocks, input.plan),
    markers: (input.snapshot?.markers ?? []).map((marker) => ({ ...marker, blockId: blocks[marker.block]?.id ?? "", segment: blocks[marker.block]?.segment ?? "T2" })),
    plan: input.plan,
    invalidation: input.invalidation,
    simulation: input.simulation,
    forecast: input.forecast,
    severity: warning ? "warning" : "info",
  };
}

export { cachePanelView };
export type { CachePanelView, ForecastView, PanelInput, PanelMarker, SegmentBar };
