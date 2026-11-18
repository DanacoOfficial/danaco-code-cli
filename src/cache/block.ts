// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł bloku promptu. Odpowiada za typ bloku z segmentem T0/T1/T2, hashem,
// liczbą tokenów i przypięciem oraz za pomocnicze predykaty segmentów.

// --- Segmenty i rodzaje bloków ---
/**
 * Segment prefiksu: T0 (narzędzia i system), T1 (pół-stabilny kontekst), T2 (zmienne ostatnie
 * tury).
 */
type Segment = "T0" | "T1" | "T2";
/** Rodzaj bloku promptu decydujący o wstępnej klasyfikacji do segmentu. */
type BlockKind = "tool" | "system" | "context" | "turn";

/** Blok promptu po przygotowaniu: tokeny, hash kanoniczny, segment, przypięcie i wiek w turach. */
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

/** Blok promptu na wejściu allocatora, przed oszacowaniem tokenów i policzeniem hasha. */
interface BlockInput {
  id: string;
  kind: BlockKind;
  text: string;
  age?: number;
  pinned?: boolean;
}

// --- Porządek segmentów i predykaty ---
/** Porządek segmentów od najstabilniejszego; indeks w tablicy jest rangą segmentu. */
const SEGMENT_ORDER: readonly Segment[] = ["T0", "T1", "T2"];

/** Ranga segmentu (0 dla T0); używana do kontroli porządku bloków. */
function segmentRank(segment: Segment): number {
  return SEGMENT_ORDER.indexOf(segment);
}

/** Czy napis jest nazwą jednego z segmentów. */
function isSegment(value: string): value is Segment {
  return SEGMENT_ORDER.includes(value as Segment);
}

/** Czy napis jest jednym z rodzajów bloku. */
function isBlockKind(value: string): value is BlockKind {
  return value === "tool" || value === "system" || value === "context" || value === "turn";
}

export { SEGMENT_ORDER, isBlockKind, isSegment, segmentRank };
export type { Block, BlockInput, BlockKind, Segment };
