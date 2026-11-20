// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wpisy transkryptu i łańcuch rozmowy w pamięci: każdy wpis rozmowy dostaje `parentUuid` równy liściowi.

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

const CODE_CLI_VERSION = "1.1.0";
const COMPACT_CONTENT = "Conversation compacted";

interface EntryContext {
  sessionId: string;
  cwd: string;
  now(): number;
  entrypoint?: SessionEntrypoint;
  sessionKind?: string;
  gitBranch?(): string | undefined;
}

type ChainKind = "message" | "extension" | "system";

/** `prompt` to tekst wiadomości Operatora rozpoczynającej turę. */
interface ChainItem {
  uuid: string;
  kind: ChainKind;
  role?: "user" | "assistant";
  prompt?: string;
}

type ConversationFields =
  | ({ type: "user" } & Omit<UserEntry, keyof EntryBase | "type">)
  | ({ type: "assistant" } & Omit<AssistantEntry, keyof EntryBase | "type">)
  | ({ type: "system" } & SystemFields);

function isoTime(ms: number): string {
  return new Date(ms).toISOString();
}

function contentBlocks(content: string | ContentBlockParam[]): ContentBlockParam[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}

function blockCount(message: MessageParam): number {
  return typeof message.content === "string" ? 1 : message.content.length;
}

function contentText(content: string | ContentBlockParam[]): string {
  if (typeof content === "string") return content;
  return content.map((block) => (block.type === "text" ? block.text : "")).filter((text) => text !== "").join("\n");
}

function isConversationEntry(entry: { type?: unknown; uuid?: unknown }): entry is ConversationEntry {
  return (entry.type === "user" || entry.type === "assistant" || entry.type === "system") && typeof entry.uuid === "string";
}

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

function itemOf(entry: ConversationEntry, kind: ChainKind): ChainItem {
  const item: ChainItem = { uuid: entry.uuid, kind };
  if (entry.type !== "system") item.role = entry.type;
  const prompt = promptOf(entry);
  if (prompt !== undefined) item.prompt = prompt;
  return item;
}

/** Pozycje łańcucha wczytanej rozmowy: pierwszy wpis każdej wiadomości, jej rozszerzenia i wpisy `system`. */
function chainItems(restored: Pick<LoadedTranscript, "entries" | "anchors">): ChainItem[] {
  const firsts = new Set(restored.anchors.map((anchor) => anchor.first));
  return restored.entries.map((entry) => itemOf(entry, entry.type === "system" ? "system" : firsts.has(entry.uuid) ? "message" : "extension"));
}

function lastPrompt(items: readonly ChainItem[]): string {
  return [...items].reverse().find((item) => item.prompt !== undefined)?.prompt ?? "";
}

/** Łańcuch bieżącej rozmowy; wpis trafia do łańcucha dopiero po zapisie w ujściu. */
class TranscriptChain {
  readonly context: EntryContext;
  readonly #sink: EntrySink;
  #items: ChainItem[] = [];
  readonly #positions = new Map<string, number>();

  constructor(context: EntryContext, sink: EntrySink, items: readonly ChainItem[] = []) {
    this.context = context;
    this.#sink = sink;
    for (const item of items) this.#index(item);
  }

  get leaf(): string | undefined {
    return this.#items.at(-1)?.uuid;
  }

  get items(): readonly ChainItem[] {
    return this.#items;
  }

  position(uuid: string): number | undefined {
    return this.#positions.get(uuid);
  }

  append(fields: ConversationFields, kind: ChainKind, uuid?: string): ConversationEntry {
    const entry = conversationEntry(this.context, fields, this.leaf ?? null, uuid);
    this.#sink.append([entry]);
    this.#index(itemOf(entry, kind));
    return entry;
  }

  /** Granica kompakcji bez rodzica zaczyna nowy łańcuch; `logicalParentUuid` wskazuje poprzedni liść. */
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

  metadata(fields: RecordedMetadata | LastPromptFields): void {
    this.#sink.append([{ ...fields, sessionId: this.context.sessionId, timestamp: isoTime(this.context.now()) }]);
  }

  snapshot(messageId: string, turn: number): void {
    this.#sink.append([fileHistorySnapshot(this.context, messageId, turn)]);
  }

  /** Liść wraca na pozycję `position`; dalsze wpisy zostają w pliku poza łańcuchem. */
  cutTo(position: number, reason: CutReason): void {
    for (const item of this.#items.slice(position + 1)) this.#positions.delete(item.uuid);
    this.#items = this.#items.slice(0, position + 1);
    this.#markLeaf(reason);
  }

  /** Łańcuch przechodzi na gałąź `items` tego samego pliku; bieżące wpisy zostają w pliku poza łańcuchem. */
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
