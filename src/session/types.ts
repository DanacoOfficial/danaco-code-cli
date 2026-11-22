// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-types (sektor session Danaco Code).
// Odpowiedzialność: moduł gromadzi definicje typów współdzielonych przez sektor sesji Code CLI. Moduł
//   opisuje sposób otwarcia sesji, wpisy transkryptu w formacie JSONL i ich klasy, wczytaną rozmowę,
//   interfejs magazynu sesji oraz porty obrazów jądra sesji i blokady sesji. Moduł nie zawiera logiki
//   wykonywalnej, lecz wyłącznie kontrakty typów używane przez pozostałe moduły sektora.
// Zależności: typy wiadomości z warstwy pośredniczącej modelu, typy rekordu tury, zdarzeń i sygnałów
//   pętli rozmowy oraz typy jądra sesji, dziennika, magazynu treści, obrazu sesji i magistrali zdarzeń
//   z sektora rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/**
 * Sposób otwarcia sesji. Wariant nowej sesji opisuje utworzenie sesji od podstaw, opcjonalnie po
 * wyczyszczeniu bieżącej rozmowy, a wariant wznowienia opisuje otwarcie istniejącej sesji wskazanej
 * identyfikatorem albo ścieżką, z opcjonalnym rozwidleniem i ucięciem rozmowy do wskazanego wpisu.
 */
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

/** Punkt wejścia, przez który otwarto sesję: terminal interaktywny, tryb wydruku albo tryb usługi. */
type SessionEntrypoint = "terminal" | "print" | "service";
/** Rodzaj przejścia zapisywany we wpisie rozpoczęcia sesji. */
type SessionTransition = "new" | "fork" | "branch" | "clear" | "migrated";
/** Sposób zakończenia tury: zakończona, przerwana limitem tur, przerwana żądaniem albo zakończona błędem. */
type TurnEnd = "completed" | "max_turns" | "aborted" | "failed";
/** Pochodzenie wiadomości użytkownika: Operator, powiadomienie o zadaniu w tle albo automatyczna kontynuacja. */
interface UserOrigin {
  kind: "human" | "task-notification" | "auto-continuation";
}
/** Powód cofnięcia liścia łańcucha: przewinięcie, przywrócenie gałęzi albo ucięcie przy wznowieniu. */
type CutReason = "rewind" | "restore" | "resume_at";
/** Stan żądania zgody: zadane, rozstrzygnięte albo wycofane. */
type PermissionRequestState = "asked" | "answered" | "withdrawn";
/** Źródło tytułu sesji: Operator, konfiguracja systemowa albo nazwa gałęzi. */
type TitleSource = "user" | "hook" | "branch";
/** Rodzaj przerwania rozmowy przy wznowieniu: brak, przerwana wiadomość albo przerwana tura. */
type Interruption = "none" | "interrupted_prompt" | "interrupted_turn";

/** Odniesienie do sesji źródłowej kopii wpisu: identyfikator sesji oraz identyfikator wiadomości źródłowej. */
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

/** Wpis rozmowy pochodzący od użytkownika wraz z metadanymi tury, pochodzenia i oznaczeń technicznych. */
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

/** Wpis rozmowy pochodzący od modelu wraz z opcjonalnym identyfikatorem żądania. */
interface AssistantEntry extends EntryBase {
  type: "assistant";
  message: Message | MessageParam;
  requestId?: string;
}

/** Pola wpisu systemowego rozpoczęcia sesji: rodzaj przejścia, model oraz odniesienia do sesji rodzica. */
interface SessionStartFields {
  subtype: "session_start";
  transition: SessionTransition;
  model: string;
  parentSessionId?: string;
  parentLeafUuid?: string;
  source?: string;
}

/** Pola wpisu systemowego czasu trwania tury: numer tury, sposób zakończenia, czas trwania i liczba wiadomości. */
interface TurnDurationFields {
  subtype: "turn_duration";
  turn: number;
  end: TurnEnd;
  durationMs: number;
  messageCount: number;
}

/** Metadane kompakcji: wyzwalacz, liczba żetonów przed kompakcją oraz liczba streszczonych wiadomości. */
interface CompactMetadata {
  trigger: "auto" | "manual";
  preTokens: number;
  messagesSummarized: number;
}

/** Pola wpisu systemowego granicy kompakcji: treść, poziom, logiczny rodzic oraz metadane kompakcji. */
interface CompactBoundaryFields {
  subtype: "compact_boundary";
  content: string;
  level: "info";
  logicalParentUuid?: string;
  compactMetadata: CompactMetadata;
}

/** Wynik kompakcji rozmowy: metadane granicy kompakcji oraz streszczenie zastępujące skompaktowane wiadomości. */
interface CompactedConversation {
  boundary: { compactMetadata: Omit<CompactMetadata, "trigger"> & { trigger: string } };
  summary: MessageParam | undefined;
}

/** Pola wpisu systemowego wznowienia sesji: rodzaj przerwania, klasa ogona, nieaktualność i wiek rozmowy. */
interface SessionResumedFields {
  subtype: "session_resumed";
  interruption: Interruption;
  tail?: string;
  stale: boolean;
  ageMinutes: number;
  continued: boolean;
}

/** Suma pól właściwych dla poszczególnych rodzajów wpisów systemowych. */
type SystemFields = SessionStartFields | TurnDurationFields | CompactBoundaryFields | SessionResumedFields;

/** Wpis systemowy transkryptu łączący pola wspólne wpisu, oznaczenie metadanych oraz pola właściwe dla rodzaju. */
type SystemEntry = EntryBase & { type: "system"; isMeta: true } & SystemFields;

/** Wpis rozmowy: wpis użytkownika, wpis modelu albo wpis systemowy. */
type ConversationEntry = UserEntry | AssistantEntry | SystemEntry;

/** Wpis znacznika stanu plików powiązany z wiadomością i turą, zapisywany na potrzeby przywracania plików. */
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

/** Pola wpisu ostatniej wiadomości tury zapisywanego przy cofnięciu albo przełączeniu liścia łańcucha. */
type LastPromptFields = { type: "last-prompt"; leafUuid: string; explicit: true; reason: CutReason; lastPrompt: string };

/** Wpis metadanych transkryptu: metadane sesji, wpis ostatniej wiadomości tury albo znacznik stanu plików. */
type MetadataEntry = ((RecordedMetadata | LastPromptFields) & { sessionId: string; timestamp: string }) | FileHistorySnapshotEntry;

/** Dowolny wpis transkryptu: wpis rozmowy albo wpis metadanych. */
type TranscriptEntry = ConversationEntry | MetadataEntry;

/** Wpis przyjmowany przez `SessionStore.record`: metadane albo wpis `system` o podtypie `session_resumed`. */
type RecordedEntry = RecordedMetadata | ({ type: "system" } & SessionResumedFields);

/** Oczekujące pytanie o zgodę: identyfikator żądania, identyfikator wywołania narzędzia oraz nazwa narzędzia. */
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

/** Odtworzony stan rozmowy wczytany z transkryptu: tożsamość sesji, wiadomości, tury, łańcuch i metadane. */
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

/** Port obrazów jądra sesji: udostępnia najnowszy obraz, utrwala obrazy cykliczne i przy zamknięciu oraz wyprowadza jądro potomne. */
interface ImagePort {
  /** Zwraca najnowszy kompletny obraz wskazanej sesji albo wartość `undefined`, gdy żadnego nie da się odtworzyć. */
  latest(sessionId: string): SessionImage | undefined;
  /** Magazyn treści obejmujący bloby wczytanych i utrwalonych obrazów. */
  store: ContentStore;
  /** Utrwala obraz jądra sesji po zakończeniu tury zgodnie z polityką obrazów. */
  afterTurn(kernel: SessionKernel, turn: number): void;
  /** Utrwala obraz jądra sesji przy zamknięciu sesji. */
  seal(kernel: SessionKernel): void;
  /** Wyprowadza jądro potomne z obrazu jądra rodzica poddanego przepisaniu magazynów i utrwala je w katalogu sesji potomnej. */
  derive(parent: SessionKernel, newId: string, bus: EventBus, rewrite: BlobRewrite): SessionKernel;
}

/** Funkcja przepisująca magazyny obrazu rodzica na magazyny jądra potomnego. */
type BlobRewrite = (blobs: Readonly<Record<string, ContentBlob>>) => Record<string, ContentBlob>;

/** Port blokady sesji: zakłada i zwalnia blokadę zapewniającą wyłączność otwarcia sesji. */
interface LockPort {
  /** Zakłada blokadę sesji w katalogu sesji; zajęta sesja kończy się błędem dziedziny. */
  acquire(dir: string, sessionId: string): void;
  /** Zwalnia blokadę założoną przez ten port. */
  release(): void;
}

/**
 * Magazyn otwartej sesji wiążący katalog sesji, plik transkryptu, dziennik zdarzeń oraz jądro sesji.
 *
 * Magazyn udostępnia zapis metadanych, synchronizację historii z transkryptem, oznaczanie kompakcji,
 * ucięcie i przywrócenie gałęzi rozmowy, podłączenie zapisu transkryptu do zdarzeń pętli rozmowy oraz
 * uporządkowane zamknięcie sesji.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
