// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Odczyt transkryptu: liść, łańcuch wpisów po `parentUuid`, wiadomości od ostatniej kompakcji, tury
// i metadane sesji.

import { readFileSync } from "node:fs";
import { DanacoError } from "../shared/index.ts";
import { toParam } from "../engine/loop.ts";
import type { Message, MessageParam } from "../sdk/types.ts";
import type { TurnRecord } from "../engine/turns.ts";
import { blockCount, contentBlocks, contentText, isConversationEntry } from "./entries.ts";
import type {
  AssistantEntry,
  ConversationEntry,
  LoadedTranscript,
  MessageAnchor,
  PendingPermission,
  PermissionRequestState,
  SystemEntry,
  TranscriptEntry,
  UserEntry,
} from "./types.ts";

const TITLE_LENGTH = 100;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWN_SUBTYPES: readonly string[] = ["session_start", "turn_duration", "compact_boundary", "session_resumed"];

interface ParsedTranscript {
  entries: TranscriptEntry[];
  skippedLines: number;
}

interface ChainMessages {
  messages: MessageParam[];
  anchors: MessageAnchor[];
  positions: Map<string, number>;
}

interface Metadata {
  title?: string;
  model?: string;
  permissionMode?: string;
  permissions: Map<string, PendingPermission & { state: PermissionRequestState }>;
}

function parseTranscript(text: string): ParsedTranscript {
  const entries: TranscriptEntry[] = [];
  let skippedLines = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === "object" && parsed !== null && typeof (parsed as { type?: unknown }).type === "string") entries.push(parsed as TranscriptEntry);
      else skippedLines++;
    } catch {
      skippedLines++;
    }
  }
  return { entries, skippedLines };
}

function readTranscriptFile(path: string): ParsedTranscript {
  return parseTranscript(readFileSync(path, "utf8"));
}

function brokenChain(path: string): DanacoError {
  return new DanacoError("ERR_ENGINE_RESUME", `The saved conversation in ${path} has a broken entry chain.`);
}

function conversationOf(entries: readonly TranscriptEntry[]): Map<string, ConversationEntry> {
  const byUuid = new Map<string, ConversationEntry>();
  for (const entry of entries) if (isConversationEntry(entry)) byUuid.set(entry.uuid, entry);
  return byUuid;
}

/** Ostatni wpis rozmowy w kolejności pliku albo wpis wskazany przez `last-prompt`. */
function leafOf(entries: readonly TranscriptEntry[]): string | undefined {
  let leaf: string | undefined;
  for (const entry of entries) {
    if (isConversationEntry(entry)) leaf = entry.uuid;
    else if (entry.type === "last-prompt" && entry.explicit) leaf = entry.leafUuid;
  }
  return leaf;
}

/** Wpisy od korzenia do `leaf`; pętla albo brak rodzica kończy odczyt błędem. */
function chainTo(byUuid: ReadonlyMap<string, ConversationEntry>, leaf: string, path: string): ConversationEntry[] {
  const chain: ConversationEntry[] = [];
  const seen = new Set<string>();
  let current = byUuid.get(leaf);
  while (current !== undefined) {
    if (seen.has(current.uuid)) throw brokenChain(path);
    seen.add(current.uuid);
    chain.push(current);
    if (current.parentUuid === null) return chain.reverse();
    current = byUuid.get(current.parentUuid);
  }
  throw brokenChain(path);
}

function boundaryParent(entry: ConversationEntry | undefined): string | undefined {
  return entry?.type === "system" && entry.subtype === "compact_boundary" ? entry.logicalParentUuid : undefined;
}

/** Łańcuch poprzedzony wpisami sprzed granic kompakcji osiągalnymi po `logicalParentUuid`. */
function lineageOf(byUuid: ReadonlyMap<string, ConversationEntry>, chain: ConversationEntry[], path: string): ConversationEntry[] {
  let lineage = chain;
  const seen = new Set(chain.map((entry) => entry.uuid));
  for (let parent = boundaryParent(lineage[0]); parent !== undefined && byUuid.has(parent); parent = boundaryParent(lineage[0])) {
    const earlier = chainTo(byUuid, parent, path);
    if (earlier.some((entry) => seen.has(entry.uuid))) throw brokenChain(path);
    for (const entry of earlier) seen.add(entry.uuid);
    lineage = [...earlier, ...lineage];
  }
  return lineage;
}

function isFullMessage(message: Message | MessageParam): message is Message {
  return (message as { type?: unknown }).type === "message";
}

function toMessage(entry: UserEntry | AssistantEntry): MessageParam {
  if (entry.type === "user") return { role: "user", content: entry.message.content };
  const message = entry.message;
  return { role: "assistant", content: isFullMessage(message) ? message.content.map(toParam) : message.content };
}

/** Wpis `user` bez numeru tury i bez streszczenia dołącza do poprzedniej wiadomości `user`. */
function joins(previous: MessageParam | undefined, entry: UserEntry | AssistantEntry): boolean {
  return entry.type === "user" && previous?.role === "user" && entry.turn === undefined && entry.isCompactSummary !== true;
}

function messagesOf(chain: readonly ConversationEntry[]): ChainMessages {
  const result: ChainMessages = { messages: [], anchors: [], positions: new Map() };
  for (const entry of chain) {
    if (entry.type === "system") continue;
    const previous = result.messages.at(-1);
    const anchor = result.anchors.at(-1);
    if (previous !== undefined && anchor !== undefined && joins(previous, entry)) {
      previous.content = [...contentBlocks(previous.content), ...contentBlocks(entry.message.content)];
      anchor.last = entry.uuid;
      anchor.blocks = blockCount(previous);
    } else {
      const message = toMessage(entry);
      result.messages.push(message);
      result.anchors.push({ first: entry.uuid, last: entry.uuid, blocks: blockCount(message) });
    }
    result.positions.set(entry.uuid, result.messages.length - 1);
  }
  return result;
}

function turnsOf(lineage: readonly ConversationEntry[], positions: ReadonlyMap<string, number>): { turns: TurnRecord[]; turnIds: string[] } {
  const records = new Map<number, { record: TurnRecord; id: string }>();
  for (const entry of lineage) {
    if (entry.type === "user" && entry.turn !== undefined) {
      const message = entry.operatorText ?? contentText(entry.message.content);
      const record = { number: entry.turn, message, startedAt: Date.parse(entry.timestamp), endedAt: null, index: positions.get(entry.uuid) ?? null };
      records.set(entry.turn, { record, id: entry.uuid });
    } else if (entry.type === "system" && entry.subtype === "turn_duration") {
      const known = records.get(entry.turn);
      if (known !== undefined) known.record.endedAt = Date.parse(entry.timestamp);
    }
  }
  const known = [...records.values()];
  return { turns: known.map((item) => item.record), turnIds: known.map((item) => item.id) };
}

function foldMetadata(meta: Metadata, entry: TranscriptEntry): void {
  if (entry.type === "custom-title") meta.title = entry.customTitle;
  else if (entry.type === "model") meta.model = entry.model;
  else if (entry.type === "permission-mode") meta.permissionMode = entry.permissionMode;
  else if (entry.type === "permission-request") meta.permissions.set(entry.requestId, { requestId: entry.requestId, toolUseId: entry.toolUseId, tool: entry.tool, state: entry.state });
}

function metadataOf(entries: readonly TranscriptEntry[]): Metadata {
  const meta: Metadata = { permissions: new Map() };
  for (const entry of entries) foldMetadata(meta, entry);
  return meta;
}

/** Bez wpisu `custom-title`: początek pierwszej wiadomości Operatora z odstępami zwiniętymi do spacji. */
function fallbackTitle(lineage: readonly ConversationEntry[]): string {
  const first = lineage.find((entry): entry is UserEntry => entry.type === "user" && entry.turn !== undefined);
  const text = first === undefined ? "" : (first.operatorText ?? contentText(first.message.content));
  return text.replace(/\s+/g, " ").trim().slice(0, TITLE_LENGTH);
}

function sessionStartOf(entries: readonly TranscriptEntry[]): SystemEntry | undefined {
  return entries.find((entry): entry is SystemEntry => entry.type === "system" && entry.subtype === "session_start");
}

/** Identyfikator, katalog i model z wpisu `session_start`, a bez niego z ostatniego wpisu łańcucha. */
function originOf(entries: readonly TranscriptEntry[], last: ConversationEntry): { sessionId: string; cwd: string; model: string | undefined } {
  const start = sessionStartOf(entries);
  if (start === undefined || start.subtype !== "session_start") return { sessionId: last.sessionId, cwd: last.cwd, model: undefined };
  return { sessionId: start.sessionId, cwd: start.cwd, model: start.model };
}

function pendingOf(meta: Metadata): PendingPermission[] {
  return [...meta.permissions.values()].filter((item) => item.state === "asked").map(({ requestId, toolUseId, tool }) => ({ requestId, toolUseId, tool }));
}

/** Wpisy rozmowy od korzenia do `leaf` razem z wpisami sprzed granic kompakcji. */
function lineageTo(parsed: ParsedTranscript, path: string, leaf: string): ConversationEntry[] {
  const byUuid = conversationOf(parsed.entries);
  return lineageOf(byUuid, chainTo(byUuid, leaf, path), path);
}

/** Rozmowa od liścia `leaf` albo od liścia wyznaczonego z pliku. */
function loadEntries(parsed: ParsedTranscript, path: string, leaf: string | undefined = leafOf(parsed.entries)): LoadedTranscript {
  const byUuid = conversationOf(parsed.entries);
  if (leaf === undefined) throw brokenChain(path);
  const chain = chainTo(byUuid, leaf, path);
  const lineage = lineageOf(byUuid, chain, path);
  const { messages, anchors, positions } = messagesOf(chain);
  const meta = metadataOf(parsed.entries);
  const last = chain[chain.length - 1] as ConversationEntry;
  const origin = originOf(parsed.entries, last);
  return {
    sessionId: origin.sessionId,
    cwd: origin.cwd,
    model: meta.model ?? origin.model,
    title: meta.title ?? fallbackTitle(lineage),
    messages,
    ...turnsOf(lineage, positions),
    entries: chain,
    anchors,
    leafUuid: leaf,
    permissionMode: meta.permissionMode,
    pendingPermissions: pendingOf(meta),
    lastActivity: Date.parse(last.timestamp),
    skippedLines: parsed.skippedLines,
  };
}

/** Wpisy bez treści tury na początku odcinanego zakresu: wpisy `system` i techniczne wpisy `user` bez numeru tury. */
function isFurniture(entry: ConversationEntry): boolean {
  return entry.type === "system" || (entry.type === "user" && entry.isMeta === true && entry.turn === undefined);
}

function droppedTurnRefusal(range: readonly ConversationEntry[], declared: ConversationEntry | undefined, turnId: string): string | undefined {
  if (!UUID_PATTERN.test(turnId)) return `declared turn id is not a UUID: ${turnId}`;
  const start = range.findIndex((entry) => !isFurniture(entry));
  if (start === -1) return undefined;
  if (declared?.type === "user" && declared.turn === undefined) return "declared turn id names a non-prompt user entry";
  if (range[start]?.uuid !== turnId) return "range does not start with the declared turn prompt";
  for (const entry of range.slice(start + 1)) {
    if (entry.type === "user" && entry.isCompactSummary === true) return "range contains a compaction summary";
    if (entry.type === "user" && entry.turn !== undefined) return "range contains a user entry not attributable to the declared turn";
    if (entry.type === "system" && !KNOWN_SUBTYPES.includes(entry.subtype)) return "range contains an unrecognized entry";
  }
  return undefined;
}

/** Liść wznowienia ucięty do wpisu `at`; `dropsTurn` dopuszcza odcięcie wyłącznie wpisów jednej tury. */
function resumeLeaf(parsed: ParsedTranscript, path: string, at: string, dropsTurn: string | undefined): string {
  const byUuid = conversationOf(parsed.entries);
  const leaf = leafOf(parsed.entries);
  const chain = leaf === undefined ? [] : chainTo(byUuid, leaf, path);
  const position = chain.findIndex((entry) => entry.uuid === at);
  if (position === -1) throw new DanacoError("ERR_ENGINE_RESUME", `No message found with message.uuid of: ${at}`);
  if (dropsTurn === undefined) return at;
  const reason = droppedTurnRefusal(chain.slice(position + 1), byUuid.get(dropsTurn), dropsTurn);
  if (reason === undefined) return at;
  throw new DanacoError(
    "ERR_ENGINE_RESUME",
    `Resume rejected by --resume-drops-turn: resuming at ${at} would discard entries not attributable to turn ${dropsTurn}: ${reason}`,
  );
}

export { lineageTo, loadEntries, parseTranscript, readTranscriptFile, resumeLeaf, sessionStartOf };
export type { ParsedTranscript };
