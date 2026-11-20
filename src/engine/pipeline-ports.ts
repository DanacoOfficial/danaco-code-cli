// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy portów potoku sesji: operacje sesji, pamięć, autokompaktacja i transkrypt.

import type { MessageParam } from "../sdk/types.ts";
import type {
  ContextCompactedPayload,
  ContextLevelReport,
  CoreConfig,
  ModelWindowInfo,
  SessionIdentityView,
  SessionImage,
  Turn,
  WindowSetting,
} from "../core/index.ts";
import type { ContentLimitReport, InstructionFile, InstructionsLoadedPayload, LoadReason } from "../memory/index.ts";
import type { EventInput } from "../core/event.ts";

// A2 SESJA.
interface SessionOps {
  identityView(): SessionIdentityView;
  beginTurn(startedSeq: number): Turn;
  endTurn(requestIds: readonly string[], compacted: boolean): Turn;
  fork(atTurnId?: string): { newSessionId: string; replay: MessageParam[] };
  rewindTo(turnId: string): { replay: MessageParam[] };
  snapshot(): SessionImage;
  restore(imageHash: string): { replay: MessageParam[] };
}

type SessionOpsFactory = (input: { sessionId: string; resume: string | undefined; cwd: string; config: CoreConfig }) => SessionOps;

// A3 PAMIĘĆ.
interface MemorySession {
  files(): readonly InstructionFile[];
  loadedEvents(reason: LoadReason): readonly EventInput<InstructionsLoadedPayload>[];
  contentLimits(windowTokens: number): ContentLimitReport;
  reloadForCwd(cwd: string): boolean;
  instructionsHash(): string;
}

type MemorySessionFactory = (input: { cwd: string; home: string }) => Promise<MemorySession>;

// A4 AUTOKOMPAKTACJA.
interface AutoCompactor {
  shouldCompact(usedTokens: number): boolean;
  level(usedTokens: number): ContextLevelReport;
  threshold(): number;
  compacted(preTokens: number, postTokens: number, messagesSummarized: number, summaryId: string): ContextCompactedPayload;
}

type AutoCompactorFactory = (input: { model: string; window: ModelWindowInfo; setting: WindowSetting; config: CoreConfig }) => AutoCompactor;

// A5 TRANSKRYPT.
interface TranscriptEntryMeta {
  uuid: string;
  parentUuid: string | null;
  type: "user" | "assistant" | "system" | "compact_boundary";
}

interface RichTranscriptExtras {
  entries?: TranscriptEntryMeta[];
  title?: string;
  compactBoundaries?: string[];
  identity?: SessionIdentityView;
}

export type {
  AutoCompactor,
  AutoCompactorFactory,
  MemorySession,
  MemorySessionFactory,
  RichTranscriptExtras,
  SessionOps,
  SessionOpsFactory,
  TranscriptEntryMeta,
};
