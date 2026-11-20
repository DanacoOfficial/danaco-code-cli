// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy portów potoku sesji: pamięć i autokompaktacja.

import type { ContextCompactedPayload, ContextLevelReport, CoreConfig, ModelWindowInfo, WindowSetting } from "../core/index.ts";
import type { ContentLimitReport, InstructionFile, InstructionsLoadedPayload, LoadReason } from "../memory/index.ts";
import type { EventInput } from "../core/event.ts";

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

export type { AutoCompactor, AutoCompactorFactory, MemorySession, MemorySessionFactory };
