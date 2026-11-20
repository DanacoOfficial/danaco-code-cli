// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Blok promptu bez treści.

type Segment = "T0" | "T1" | "T2";
type BlockKind = "tool" | "system" | "context" | "turn";

interface Block {
  id: string;
  kind: BlockKind;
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

export type { Block, BlockInput, BlockKind, Segment };
