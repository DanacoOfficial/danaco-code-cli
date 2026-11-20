// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy portów potoku sesji. Kontrakt:
// /danaco-nexus/danaco-projects/danaco-code/docs/pipeline-wiring-contract.md

import type { MessageCreateParams, MessageParam, TextBlockParam, Usage } from "../sdk/types.ts";
import type { CacheKeys, DegradationAction, NormalizedUsage, PlannedRequest, RequestHookResult } from "../cache/index.ts";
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

// Kontekst wyliczany przez integratora i podawany portom.
interface PipelineContext {
  querySource: string;
  subscriber: boolean;
  usingOverage: boolean;
  window: ModelWindowInfo;
  windowSetting: WindowSetting;
  coreConfig: CoreConfig;
}

interface PlacementFacts {
  systemMarkedBeforeLast: boolean;
  apiSystemTailMarked: boolean;
  hasSecondMarker: boolean;
}

// A1 CACHE.
interface CachePort {
  prepare(params: MessageCreateParams, context: PipelineContext): RequestHookResult;
  onWireError(status: number, message: string, facts: PlacementFacts): DegradationAction;
  onRetrySucceeded(): void;
  placementFactsOf(plan: PlannedRequest): PlacementFacts;
  normalizeUsage(usage: Usage): NormalizedUsage;
  mergeUsageFrame(state: Usage, frame: Partial<Usage>): Usage;
}

type CachePortFactory = (keys: CacheKeys) => CachePort;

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

// A6 GRANICA PROMPTU.
interface SystemPromptParts {
  staticBlocks: TextBlockParam[];
  dynamicBlocks: { text: string; segment: "T0" | "T1" | "T2" }[];
  projectBlocks: Set<string>;
  globalStrategy: boolean;
  withheld: string[];
}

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
  CachePort,
  CachePortFactory,
  MemorySession,
  MemorySessionFactory,
  PipelineContext,
  PlacementFacts,
  RichTranscriptExtras,
  SessionOps,
  SessionOpsFactory,
  SystemPromptParts,
  TranscriptEntryMeta,
};
