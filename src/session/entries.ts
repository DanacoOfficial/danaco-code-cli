// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-entries (sektor session Danaco Code).
// Odpowiedzialność: moduł buduje wpisy transkryptu sesji oraz utrzymuje w pamięci łańcuch bieżącej
//   rozmowy. Każdemu nowemu wpisowi rozmowy nadawane jest odniesienie nadrzędne wskazujące dotychczasowy
//   liść łańcucha, a dopisanie wpisu do łańcucha następuje dopiero po jego utrwaleniu w ujściu zapisu.
//   Moduł udostępnia także konwersje treści wiadomości, rozpoznanie wpisów rozmowy oraz odtworzenie
//   łańcucha z wczytanej rozmowy, w tym operacje przejścia na inną gałąź i cofnięcia liścia.
// Zależności: generator identyfikatorów ze standardowej biblioteki środowiska uruchomieniowego, typy
//   bloków i wiadomości z warstwy pośredniczącej modelu, typ ujścia zapisu transkryptu oraz typy wpisów
//   transkryptu z modułów sektora session.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { randomUUID } from "node:crypto";
import type { ContentBlockParam, MessageParam } from "../sdk/types.ts";
import type { EntrySink } from "./transcript-writer.ts";
import type {
  AssistantEntry,
  CompactMetadata,
  ConversationEntry,
  CutReason,
  EntryBase,
  FileHistorySnapshotEntry,
  LastPromptFields,
  LoadedTranscript,
  RecordedMetadata,
  SessionEntrypoint,
  SystemEntry,
  SystemFields,
  UserEntry,
} from "./types.ts";

/** Wersja Code CLI zapisywana w polu wersji każdego wpisu rozmowy. */
const CODE_CLI_VERSION = "1.1.0";
/** Treść wpisu granicy kompakcji rozmowy. */
const COMPACT_CONTENT = "Conversation compacted";

/** Kontekst budowy wpisów rozmowy: tożsamość sesji, katalog roboczy, źródło czasu oraz metadane pochodzenia. */
interface EntryContext {
  sessionId: string;
  cwd: string;
  now(): number;
  entrypoint?: SessionEntrypoint;
  sessionKind?: string;
  gitBranch?(): string | undefined;
}

/** Rodzaj elementu łańcucha rozmowy: wiadomość, rozszerzenie albo wpis systemowy. */
type ChainKind = "message" | "extension" | "system";

/** `prompt` to tekst wiadomości Operatora rozpoczynającej turę. */
interface ChainItem {
  uuid: string;
  kind: ChainKind;
  role?: "user" | "assistant";
  prompt?: string;
}

/** Pola wpisu rozmowy zależne od jego rodzaju: użytkownika, asystenta albo systemowy. */
type ConversationFields =
  | ({ type: "user" } & Omit<UserEntry, keyof EntryBase | "type">)
  | ({ type: "assistant" } & Omit<AssistantEntry, keyof EntryBase | "type">)
  | ({ type: "system" } & SystemFields);

/**
 * Formatuje znacznik czasu w milisekundach jako napis w notacji daty i czasu standardu ISO 8601.
 *
 * @param ms Znacznik czasu w milisekundach od epoki.
 * @returns Napis daty i czasu w notacji ISO 8601.
 */
function isoTime(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * Normalizuje treść wiadomości do postaci listy bloków treści, opakowując treść tekstową w pojedynczy
 * blok tekstowy.
 *
 * @param content Treść wiadomości jako napis albo lista bloków treści.
 * @returns Lista bloków treści.
 */
function contentBlocks(content: string | ContentBlockParam[]): ContentBlockParam[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}

/**
 * Zlicza bloki treści wiadomości, traktując treść tekstową jako pojedynczy blok.
 *
 * @param message Wiadomość, której bloki treści są zliczane.
 * @returns Liczba bloków treści wiadomości.
 */
function blockCount(message: MessageParam): number {
  return typeof message.content === "string" ? 1 : message.content.length;
}

/**
 * Wyodrębnia treść tekstową wiadomości, łącząc teksty kolejnych bloków tekstowych znakami końca wiersza
 * i pomijając bloki pozostałych rodzajów.
 *
 * @param content Treść wiadomości jako napis albo lista bloków treści.
 * @returns Połączona treść tekstowa.
 */
function contentText(content: string | ContentBlockParam[]): string {
  if (typeof content === "string") return content;
  return content.map((block) => (block.type === "text" ? block.text : "")).filter((text) => text !== "").join("\n");
}

/**
 * Rozpoznaje, czy wpis jest wpisem rozmowy, czyli wpisem użytkownika, modelu albo systemowym z
 * identyfikatorem w postaci napisu.
 *
 * @param entry Wpis o nieustalonym typie poddawany rozpoznaniu.
 * @returns Wartość logiczna prawda, gdy wpis jest wpisem rozmowy.
 */
function isConversationEntry(entry: { type?: unknown; uuid?: unknown }): entry is ConversationEntry {
  return (entry.type === "user" || entry.type === "assistant" || entry.type === "system") && typeof entry.uuid === "string";
}

/**
 * Buduje kompletny wpis rozmowy, uzupełniając pola wspólne wpisu na podstawie kontekstu sesji oraz
 * pola właściwe dla rodzaju wpisu. Wpisy systemowe otrzymują dodatkowo oznaczenie wpisu metadanych.
 *
 * @param context Kontekst budowy wpisów rozmowy.
 * @param fields Pola właściwe dla rodzaju budowanego wpisu.
 * @param parentUuid Identyfikator wpisu nadrzędnego albo wartość pusta dla korzenia łańcucha.
 * @param uuid Identyfikator wpisu; domyślnie generowany nowy identyfikator.
 * @returns Kompletny wpis rozmowy.
 */
function conversationEntry(context: EntryContext, fields: ConversationFields, parentUuid: string | null, uuid: string = randomUUID()): ConversationEntry {
  const branch = context.gitBranch?.();
  const base: EntryBase = {
    uuid,
    parentUuid,
    sessionId: context.sessionId,
    timestamp: isoTime(context.now()),
    cwd: context.cwd,
    version: CODE_CLI_VERSION,
    isSidechain: false,
    userType: "external",
    ...(context.entrypoint === undefined ? {} : { entrypoint: context.entrypoint }),
    ...(context.sessionKind === undefined ? {} : { sessionKind: context.sessionKind }),
    ...(branch === undefined ? {} : { gitBranch: branch }),
  };
  if (fields.type !== "system") {
    const { type, ...rest } = fields;
    return { type, ...base, ...rest } as ConversationEntry;
  }
  const { type, subtype, ...rest } = fields;
  return { type, subtype, ...base, isMeta: true, ...rest } as SystemEntry;
}

function fileHistorySnapshot(context: EntryContext, messageId: string, turn: number): FileHistorySnapshotEntry {
  const snapshot = { messageId, turn, checkpointTurn: turn - 1, tool: "SessionCheckpoint" as const, timestamp: isoTime(context.now()) };
  return { type: "file-history-snapshot", messageId, snapshot, isSnapshotUpdate: false };
}

function promptOf(entry: ConversationEntry): string | undefined {
  if (entry.type !== "user" || entry.turn === undefined) return undefined;
  return entry.operatorText ?? contentText(entry.message.content);
}

/**
 * Tworzy pozycję łańcucha odpowiadającą wpisowi rozmowy, zapisując jej rodzaj, rolę dla wpisów
 * niesystemowych oraz tekst wiadomości Operatora rozpoczynającej turę, jeżeli występuje.
 *
 * @param entry Wpis rozmowy, dla którego tworzona jest pozycja łańcucha.
 * @param kind Rodzaj pozycji łańcucha.
 * @returns Pozycja łańcucha odpowiadająca wpisowi.
 */
function itemOf(entry: ConversationEntry, kind: ChainKind): ChainItem {
  const item: ChainItem = { uuid: entry.uuid, kind };
  if (entry.type !== "system") item.role = entry.type;
  const prompt = promptOf(entry);
  if (prompt !== undefined) item.prompt = prompt;
  return item;
}

/**
 * Odtwarza pozycje łańcucha z wczytanej rozmowy. Pierwszy wpis każdej wiadomości staje się pozycją
 * wiadomości, kolejne wpisy tej samej wiadomości pozycjami rozszerzenia, a wpisy systemowe pozycjami
 * systemowymi.
 *
 * @param restored Wczytane wpisy rozmowy wraz z pozycjami wiadomości.
 * @returns Lista pozycji łańcucha odtworzona z wczytanej rozmowy.
 */
function chainItems(restored: Pick<LoadedTranscript, "entries" | "anchors">): ChainItem[] {
  const firsts = new Set(restored.anchors.map((anchor) => anchor.first));
  return restored.entries.map((entry) => itemOf(entry, entry.type === "system" ? "system" : firsts.has(entry.uuid) ? "message" : "extension"));
}

function lastPrompt(items: readonly ChainItem[]): string {
  return [...items].reverse().find((item) => item.prompt !== undefined)?.prompt ?? "";
}

/**
 * Łańcuch bieżącej rozmowy utrzymywany w pamięci i powiązany z ujściem zapisu transkryptu.
 *
 * Nowy wpis jest najpierw utrwalany w ujściu, a dopiero potem dołączany do łańcucha jako jego pozycja,
 * dzięki czemu łańcuch odzwierciedla wyłącznie wpisy zapisane. Łańcuch obsługuje dopisanie wpisu
 * rozmowy, zapis granicy kompakcji rozpoczynającej nowy łańcuch, zapis metadanych i znaczników stanu
 * plików oraz operacje cofnięcia liścia i przejścia na inną gałąź tego samego pliku.
 */
class TranscriptChain {
  /** Kontekst budowy wpisów rozmowy wspólny dla całego łańcucha. */
  readonly context: EntryContext;
  readonly #sink: EntrySink;
  #items: ChainItem[] = [];
  readonly #positions = new Map<string, number>();

  /**
   * Tworzy łańcuch na podanym kontekście i ujściu zapisu, indeksując początkowe pozycje odtworzone
   * z wczytanej rozmowy.
   *
   * @param context Kontekst budowy wpisów rozmowy.
   * @param sink Ujście zapisu transkryptu.
   * @param items Początkowe pozycje łańcucha; domyślnie łańcuch pusty.
   */
  constructor(context: EntryContext, sink: EntrySink, items: readonly ChainItem[] = []) {
    this.context = context;
    this.#sink = sink;
    for (const item of items) this.#index(item);
  }

  /** Zwraca identyfikator liścia, czyli ostatniej pozycji łańcucha, albo wartość `undefined` dla łańcucha pustego. */
  get leaf(): string | undefined {
    return this.#items.at(-1)?.uuid;
  }

  /** Zwraca pozycje łańcucha w kolejności dołączenia. */
  get items(): readonly ChainItem[] {
    return this.#items;
  }

  /**
   * Zwraca pozycję wpisu w łańcuchu wskazaną jego identyfikatorem.
   *
   * @param uuid Identyfikator wpisu.
   * @returns Indeks pozycji w łańcuchu albo wartość `undefined`, gdy wpis nie należy do łańcucha.
   */
  position(uuid: string): number | undefined {
    return this.#positions.get(uuid);
  }

  /**
   * Buduje i utrwala wpis rozmowy jako dziecko bieżącego liścia, a następnie dołącza odpowiadającą mu
   * pozycję do łańcucha.
   *
   * @param fields Pola właściwe dla rodzaju budowanego wpisu.
   * @param kind Rodzaj pozycji łańcucha odpowiadającej wpisowi.
   * @param uuid Opcjonalny identyfikator wpisu; domyślnie generowany nowy identyfikator.
   * @returns Utrwalony wpis rozmowy.
   */
  append(fields: ConversationFields, kind: ChainKind, uuid?: string): ConversationEntry {
    const entry = conversationEntry(this.context, fields, this.leaf ?? null, uuid);
    this.#sink.append([entry]);
    this.#index(itemOf(entry, kind));
    return entry;
  }

  /**
   * Zapisuje wpis granicy kompakcji rozpoczynający nowy łańcuch. Granica nie ma odniesienia
   * nadrzędnego, a dotychczasowy liść jest zapamiętywany jako jej logiczny rodzic.
   *
   * @param metadata Metadane kompakcji: wyzwalacz, liczba żetonów przed kompakcją i liczba streszczonych wiadomości.
   * @returns Utrwalony wpis granicy kompakcji.
   */
  compactBoundary(metadata: CompactMetadata): ConversationEntry {
    const fields: ConversationFields = {
      type: "system",
      subtype: "compact_boundary",
      content: COMPACT_CONTENT,
      level: "info",
      ...(this.leaf === undefined ? {} : { logicalParentUuid: this.leaf }),
      compactMetadata: { trigger: metadata.trigger, preTokens: metadata.preTokens, messagesSummarized: metadata.messagesSummarized },
    };
    const entry = conversationEntry(this.context, fields, null);
    this.#sink.append([entry]);
    this.#items = [];
    this.#positions.clear();
    this.#index(itemOf(entry, "system"));
    return entry;
  }

  /**
   * Zapisuje wpis metadanych sesji, uzupełniając go o identyfikator sesji i znacznik czasu.
   *
   * @param fields Pola wpisu metadanych albo wpisu ostatniej wiadomości tury.
   */
  metadata(fields: RecordedMetadata | LastPromptFields): void {
    this.#sink.append([{ ...fields, sessionId: this.context.sessionId, timestamp: isoTime(this.context.now()) }]);
  }

  /**
   * Zapisuje wpis znacznika stanu plików powiązany z wiadomością i turą.
   *
   * @param messageId Identyfikator wiadomości, z którą powiązany jest znacznik.
   * @param turn Numer tury, dla której utrwalany jest stan plików.
   */
  snapshot(messageId: string, turn: number): void {
    this.#sink.append([fileHistorySnapshot(this.context, messageId, turn)]);
  }

  /**
   * Cofa liść łańcucha do wskazanej pozycji. Dalsze pozycje są usuwane z łańcucha, natomiast
   * odpowiadające im wpisy pozostają w pliku poza bieżącym łańcuchem.
   *
   * @param position Indeks pozycji, do której cofany jest liść.
   * @param reason Powód cofnięcia liścia zapisywany we wpisie ostatniej wiadomości tury.
   */
  cutTo(position: number, reason: CutReason): void {
    for (const item of this.#items.slice(position + 1)) this.#positions.delete(item.uuid);
    this.#items = this.#items.slice(0, position + 1);
    this.#markLeaf(reason);
  }

  /**
   * Przestawia łańcuch na inną gałąź tego samego pliku transkryptu. Dotychczasowe pozycje są
   * zastępowane podanymi, a odpowiadające im wpisy pozostają w pliku poza bieżącym łańcuchem.
   *
   * @param items Pozycje łańcucha gałęzi docelowej.
   * @param reason Powód przejścia zapisywany we wpisie ostatniej wiadomości tury.
   */
  switchTo(items: readonly ChainItem[], reason: CutReason): void {
    this.#items = [];
    this.#positions.clear();
    for (const item of items) this.#index(item);
    this.#markLeaf(reason);
  }

  #markLeaf(reason: CutReason): void {
    const leaf = this.leaf;
    if (leaf !== undefined) this.metadata({ type: "last-prompt", leafUuid: leaf, explicit: true, reason, lastPrompt: lastPrompt(this.#items) });
  }

  #index(item: ChainItem): void {
    this.#positions.set(item.uuid, this.#items.length);
    this.#items.push(item);
  }
}

export {
  CODE_CLI_VERSION,
  TranscriptChain,
  blockCount,
  chainItems,
  contentBlocks,
  contentText,
  conversationEntry,
  isConversationEntry,
  isoTime,
  itemOf,
};
export type { ChainItem, ChainKind, ConversationFields, EntryContext };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
