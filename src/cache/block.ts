// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł bloku promptu. Odpowiada za typ bloku z segmentem T0/T1/T2, hashem,
// liczbą tokenów i przypięciem oraz za pomocnicze predykaty segmentów.

// --- Segmenty i rodzaje bloków ---
type Segment = "T0" | "T1" | "T2";
type BlockKind = "tool" | "system" | "context" | "turn";

interface Block {
  id: string;
  kind: BlockKind;
  text: string;
  tokens: number;
  hash: string;
  segment: Segment;
  pinned: boolean;
  age: number;
}

interface BlockInput {
  id: string;
  kind: BlockKind;
  text: string;
  age?: number;
  pinned?: boolean;
}

// --- Porządek segmentów i predykaty ---
const SEGMENT_ORDER: readonly Segment[] = ["T0", "T1", "T2"];

function segmentRank(segment: Segment): number {
  return SEGMENT_ORDER.indexOf(segment);
}

function isSegment(value: string): value is Segment {
  return SEGMENT_ORDER.includes(value as Segment);
}

function isBlockKind(value: string): value is BlockKind {
  return value === "tool" || value === "system" || value === "context" || value === "turn";
}

export { SEGMENT_ORDER, isBlockKind, isSegment, segmentRank };
export type { Block, BlockInput, BlockKind, Segment };
