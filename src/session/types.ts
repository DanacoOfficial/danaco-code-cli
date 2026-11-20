// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy sesji Code CLI: sposób otwarcia sesji, wpisy transkryptu JSONL, wczytana rozmowa, magazyn sesji
// oraz porty obrazów jądra sesji i blokady sesji.

import type { Message, MessageParam } from "../sdk/types.ts";
import type { TurnRecord } from "../engine/turns.ts";
import type { LoopEvents } from "../engine/loop.ts";
import type { LoopSignals } from "../engine/signals.ts";
import type { SessionKernel } from "../core/session-kernel.ts";
import type { AppendOnlyJournal } from "../core/journal.ts";
import type { ContentStore } from "../core/content-store.ts";
import type { ContentBlob } from "../core/store.ts";
import type { SessionImage } from "../core/snapshot.ts";
import type { EventBus } from "../core/event-bus.ts";

type SessionLaunch =
  | {
      kind: "new";
      sessionId?: string;
      persist: boolean;
      /** Jądro sesji zamykanej poleceniem `/clear`. */
      clearOf?: SessionKernel;
    }
  | {
      kind: "resume";
      target: { sessionId: string } | { path: string };
      fork: boolean;
      newSessionId?: string;
      resumeAt?: string;
      dropsTurn?: string;
      persist: boolean;
      replyOnResume?: boolean;
    };

type SessionEntrypoint = "terminal" | "print" | "service";
type SessionTransition = "new" | "fork" | "branch" | "clear" | "migrated";
type TurnEnd = "completed" | "max_turns" | "aborted" | "failed";
interface UserOrigin {
  kind: "human" | "task-notification" | "auto-continuation";
}
type CutReason = "rewind" | "restore" | "resume_at";
type PermissionRequestState = "asked" | "answered" | "withdrawn";
type TitleSource = "user" | "hook" | "branch";
type Interruption = "none" | "interrupted_prompt" | "interrupted_turn";

interface ForkSource {
  sessionId: string;
  messageUuid: string;
}

/** Pola wspólne wpisów rozmowy; `sessionId` to sesja pliku, sesję źródłową kopii niesie `forkedFrom`. */
interface EntryBase {
  uuid: string;
  parentUuid: string | null;
  sessionId: string;
  timestamp: string;
  cwd: string;
  version: string;
  isSidechain: false;
  userType: "external";
  entrypoint?: SessionEntrypoint;
  sessionKind?: string;
  gitBranch?: string;
  forkedFrom?: ForkSource;
}

interface UserEntry extends EntryBase {
  type: "user";
  message: MessageParam;
  turn?: number;
  promptId?: string;
  origin?: UserOrigin;
  /** Tekst wiadomości Operatora, gdy treść po hookach różni się od niego. */
  operatorText?: string;
  isMeta?: boolean;
  isCompactSummary?: true;
  sourceToolAssistantUUID?: string;
}

interface AssistantEntry extends EntryBase {
  type: "assistant";
  message: Message | MessageParam;
  requestId?: string;
}

interface SessionStartFields {
  subtype: "session_start";
  transition: SessionTransition;
  model: string;
  parentSessionId?: string;
  parentLeafUuid?: string;
  source?: string;
}

interface TurnDurationFields {
  subtype: "turn_duration";
  turn: number;
  end: TurnEnd;
  durationMs: number;
  messageCount: number;
}

interface CompactMetadata {
  trigger: "auto" | "manual";
  preTokens: number;
  messagesSummarized: number;
}

interface CompactBoundaryFields {
  subtype: "compact_boundary";
  content: string;
  level: "info";
  logicalParentUuid?: string;
  compactMetadata: CompactMetadata;
}

interface CompactedConversation {
  boundary: { compactMetadata: Omit<CompactMetadata, "trigger"> & { trigger: string } };
  summary: MessageParam | undefined;
}

interface SessionResumedFields {
  subtype: "session_resumed";
  interruption: Interruption;
  tail?: string;
  stale: boolean;
  ageMinutes: number;
  continued: boolean;
}

type SystemFields = SessionStartFields | TurnDurationFields | CompactBoundaryFields | SessionResumedFields;

type SystemEntry = EntryBase & { type: "system"; isMeta: true } & SystemFields;

type ConversationEntry = UserEntry | AssistantEntry | SystemEntry;

interface FileHistorySnapshotEntry {
  type: "file-history-snapshot";
  messageId: string;
  snapshot: { messageId: string; turn: number; checkpointTurn: number; tool: "SessionCheckpoint"; timestamp: string };
  isSnapshotUpdate: false;
}

/** Wpisy metadanych zapisywane przez `SessionStore.record`. */
type RecordedMetadata =
  | { type: "custom-title"; customTitle: string; source: TitleSource }
  | { type: "model"; model: string }
  | { type: "permission-mode"; permissionMode: string }
  | { type: "permission-request"; requestId: string; toolUseId: string; tool: string; state: PermissionRequestState };

type LastPromptFields = { type: "last-prompt"; leafUuid: string; explicit: true; reason: CutReason; lastPrompt: string };

type MetadataEntry = ((RecordedMetadata | LastPromptFields) & { sessionId: string; timestamp: string }) | FileHistorySnapshotEntry;

type TranscriptEntry = ConversationEntry | MetadataEntry;

/** Wpis przyjmowany przez `SessionStore.record`: metadane albo wpis `system` o podtypie `session_resumed`. */
type RecordedEntry = RecordedMetadata | ({ type: "system" } & SessionResumedFields);

interface PendingPermission {
  requestId: string;
  toolUseId: string;
  tool: string;
}

/** Wpisy łańcucha tworzące jedną wiadomość historii: pierwszy, ostatni i liczba bloków treści. */
interface MessageAnchor {
  first: string;
  last: string;
  blocks: number;
}

interface LoadedTranscript {
  sessionId: string;
  cwd: string;
  model: string | undefined;
  title: string;
  messages: MessageParam[];
  turns: TurnRecord[];
  /** `uuid` wiadomości rozpoczynającej turę; ten sam indeks co w `turns`. */
  turnIds: string[];
  /** Łańcuch wpisów rozmowy od korzenia (wpis `session_start` albo ostatnia granica kompakcji) do liścia. */
  entries: ConversationEntry[];
  /** Pozycje `messages` w łańcuchu; ten sam indeks co w `messages`. */
  anchors: MessageAnchor[];
  leafUuid: string;
  permissionMode: string | undefined;
  pendingPermissions: PendingPermission[];
  lastActivity: number;
  skippedLines: number;
}

interface ImagePort {
  latest(sessionId: string): SessionImage | undefined;
  store: ContentStore;
  afterTurn(kernel: SessionKernel, turn: number): void;
  /** Obraz przy zamknięciu sesji. */
  seal(kernel: SessionKernel): void;
  /** Jądro potomne z obrazu rodzica zmienionego przez `rewrite`, zapisane w katalogu sesji potomnej. */
  derive(parent: SessionKernel, newId: string, bus: EventBus, rewrite: BlobRewrite): SessionKernel;
}

type BlobRewrite = (blobs: Readonly<Record<string, ContentBlob>>) => Record<string, ContentBlob>;

interface LockPort {
  acquire(dir: string, sessionId: string): void;
  release(): void;
}

interface SessionStore {
  readonly id: string;
  readonly dir: string;
  /** Ścieżka transkryptu; pusty napis bez zapisu sesji na dysk. */
  readonly transcriptPath: string;
  readonly persist: boolean;
  readonly restored: LoadedTranscript | undefined;
  readonly kernel: SessionKernel;
  /** Dziennik zdarzeń jądra sesji, wspólny z zapisem zużycia `usage.settled`. */
  readonly journal: AppendOnlyJournal;
  record(entry: RecordedEntry): void;
  sync(history: MessageParam[], turns: readonly TurnRecord[]): void;
  compacted(outcome: CompactedConversation): void;
  cut(leafUuid: string, reason: CutReason): void;
  /** Liść przechodzi na gałąź `leafUuid` spoza bieżącego łańcucha; `messages` to jej wiadomości w historii rozmowy. */
  restore(leafUuid: string, messages: readonly MessageParam[]): void;
  /** Nasłuch sygnałów tur; wynik dokłada zapis transkryptu do zdarzeń pętli rozmowy. */
  follow(signals: LoopSignals, history: MessageParam[], turns: readonly TurnRecord[]): (events: LoopEvents) => LoopEvents;
  close(): Promise<void>;
}

export type {
  AssistantEntry,
  BlobRewrite,
  CompactBoundaryFields,
  CompactedConversation,
  CompactMetadata,
  ConversationEntry,
  CutReason,
  EntryBase,
  FileHistorySnapshotEntry,
  ForkSource,
  ImagePort,
  Interruption,
  LastPromptFields,
  LoadedTranscript,
  LockPort,
  MessageAnchor,
  MetadataEntry,
  PendingPermission,
  PermissionRequestState,
  RecordedEntry,
  RecordedMetadata,
  SessionEntrypoint,
  SessionLaunch,
  SessionResumedFields,
  SessionStartFields,
  SessionStore,
  SessionTransition,
  SystemEntry,
  SystemFields,
  TitleSource,
  TranscriptEntry,
  TurnDurationFields,
  TurnEnd,
  UserEntry,
  UserOrigin,
};
