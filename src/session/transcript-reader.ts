// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-transcript-reader (sektor session Danaco Code).
// Odpowiedzialność: moduł odczytuje plik transkryptu sesji i odtwarza z niego stan rozmowy. Moduł
//   wyznacza liść łańcucha, składa łańcuch wpisów po odniesieniach nadrzędnych z rodzicem zastępczym
//   dla wpisów osieroconych, wyznacza linię wpisów sięgającą poprzez granice kompakcji, buduje
//   wiadomości i rekordy tur oraz odczytuje metadane sesji. Moduł udostępnia także wyznaczenie liścia
//   wznowienia uciętego do wskazanego wpisu wraz z kontrolą odcinanego zakresu jednej tury.
// Zależności: funkcja odczytu pliku ze standardowej biblioteki środowiska uruchomieniowego, typ błędu
//   dziedziny z sektora współdzielonego, konwersja wiadomości z pętli rozmowy, typy wiadomości i
//   rekordu tury oraz narzędzia i typy wpisów z modułów sektora session.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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
const FALLBACK_WINDOW_MS = 5000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWN_SUBTYPES: readonly string[] = ["session_start", "turn_duration", "compact_boundary", "session_resumed"];

/** Wynik rozbioru pliku transkryptu: odczytane wpisy oraz liczba wierszy pominiętych jako nieczytelne. */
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

/**
 * Rozbiera tekst pliku transkryptu na wpisy, pomijając wiersze puste oraz wiersze, których nie da się
 * odczytać jako obiektu z polem typu.
 *
 * @param text Pełna treść pliku transkryptu.
 * @returns Odczytane wpisy wraz z liczbą wierszy pominiętych jako nieczytelne.
 */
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

/**
 * Odczytuje plik transkryptu ze wskazanej ścieżki i rozbiera jego treść na wpisy.
 *
 * @param path Ścieżka pliku transkryptu.
 * @returns Odczytane wpisy wraz z liczbą wierszy pominiętych jako nieczytelne.
 */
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

/**
 * Rodzic zastępczy wpisu z brakującym albo już odwiedzonym rodzicem: najpóźniejszy
 * wpis rozmowy spoza łańcucha ze znacznikiem czasu nie późniejszym niż wpis i co najwyżej 5 s wcześniejszym.
 */
function timestampFallback(byUuid: ReadonlyMap<string, ConversationEntry>, entry: ConversationEntry, seen: ReadonlySet<string>): ConversationEntry | undefined {
  const time = Date.parse(entry.timestamp);
  if (Number.isNaN(time)) return undefined;
  let best: ConversationEntry | undefined;
  let bestTime = -Infinity;
  for (const candidate of byUuid.values()) {
    const at = Date.parse(candidate.timestamp);
    if (seen.has(candidate.uuid) || Number.isNaN(at) || at > time || at <= bestTime) continue;
    best = candidate;
    bestTime = at;
  }
  return best !== undefined && time - bestTime <= FALLBACK_WINDOW_MS ? best : undefined;
}

/** Wpisy od korzenia do `leaf`; bez rodzica i rodzica zastępczego albo przy pętli wynikiem jest łańcuch częściowy. */
function chainTo(byUuid: ReadonlyMap<string, ConversationEntry>, leaf: string): ConversationEntry[] {
  const chain: ConversationEntry[] = [];
  const seen = new Set<string>();
  let current = byUuid.get(leaf);
  while (current !== undefined && !seen.has(current.uuid)) {
    seen.add(current.uuid);
    chain.push(current);
    if (current.parentUuid === null) break;
    const parent = byUuid.get(current.parentUuid);
    current = parent === undefined || seen.has(parent.uuid) ? timestampFallback(byUuid, current, seen) : parent;
  }
  return chain.reverse();
}

function boundaryParent(entry: ConversationEntry | undefined): string | undefined {
  return entry?.type === "system" && entry.subtype === "compact_boundary" ? entry.logicalParentUuid : undefined;
}

/** Łańcuch poprzedzony wpisami sprzed granic kompakcji osiągalnymi po `logicalParentUuid`; wpis już obecny kończy dołączanie. */
function lineageOf(byUuid: ReadonlyMap<string, ConversationEntry>, chain: ConversationEntry[]): ConversationEntry[] {
  let lineage = chain;
  const seen = new Set(chain.map((entry) => entry.uuid));
  for (let parent = boundaryParent(lineage[0]); parent !== undefined && byUuid.has(parent) && !seen.has(parent); parent = boundaryParent(lineage[0])) {
    const earlier = chainTo(byUuid, parent).filter((entry) => !seen.has(entry.uuid));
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

/**
 * Odnajduje wpis rozpoczęcia sesji wśród wpisów transkryptu.
 *
 * @param entries Wpisy transkryptu w kolejności zapisu.
 * @returns Wpis rozpoczęcia sesji albo wartość `undefined`, gdy takiego wpisu nie ma.
 */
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

/**
 * Składa linię wpisów rozmowy od korzenia do wskazanego liścia wraz z wpisami poprzedzającymi granice
 * kompakcji.
 *
 * @param parsed Wynik rozbioru pliku transkryptu.
 * @param leaf Identyfikator liścia, do którego prowadzi linia wpisów.
 * @returns Wpisy rozmowy tworzące linię od korzenia do liścia.
 */
function lineageTo(parsed: ParsedTranscript, leaf: string): ConversationEntry[] {
  const byUuid = conversationOf(parsed.entries);
  return lineageOf(byUuid, chainTo(byUuid, leaf));
}

/**
 * Odtwarza pełny stan rozmowy od wskazanego liścia albo od liścia wyznaczonego z pliku, składając
 * wiadomości, rekordy tur, linię wpisów, metadane oraz stan oczekujących pytań o zgodę.
 *
 * @param parsed Wynik rozbioru pliku transkryptu.
 * @param path Ścieżka pliku transkryptu, używana w komunikacie błędu.
 * @param leaf Identyfikator liścia; domyślnie liść wyznaczony z pliku.
 * @returns Odtworzony stan rozmowy.
 * @throws Błąd dziedziny wznowienia, gdy liścia nie da się ustalić albo łańcuch wpisów jest uszkodzony.
 */
function loadEntries(parsed: ParsedTranscript, path: string, leaf: string | undefined = leafOf(parsed.entries)): LoadedTranscript {
  const byUuid = conversationOf(parsed.entries);
  const chain = leaf === undefined ? [] : chainTo(byUuid, leaf);
  if (leaf === undefined || chain.length === 0) throw brokenChain(path);
  const lineage = lineageOf(byUuid, chain);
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

function described(entry: ConversationEntry, index: number): string {
  return `entry ${index} [type=${entry.type}, uuid=${entry.uuid}]`;
}

/** Wpis Operatora albo kontynuacji tury; powiadomienie o zadaniu w tle pochodzi spoza tury. */
function ownOrigin(entry: UserEntry): boolean {
  return entry.origin === undefined || entry.origin.kind === "human" || entry.origin.kind === "auto-continuation";
}

function onlyToolResults(entry: UserEntry): boolean {
  const content = entry.message.content;
  return Array.isArray(content) && content.length > 0 && content.every((block) => block.type === "tool_result");
}

/** Wpis odcinanego zakresu po wiadomości tury: odpowiedzi, wpisy `system`, wyniki narzędzi i kontynuacje należą do tury. */
function laterRefusal(entry: ConversationEntry, index: number, turnId: string): string | undefined {
  if (entry.type === "assistant") return undefined;
  if (entry.type === "system") return KNOWN_SUBTYPES.includes(entry.subtype) ? undefined : `range contains an unrecognized entry; ${described(entry, index)}`;
  if (entry.uuid === turnId) return undefined;
  if (entry.isCompactSummary === true) return `range contains a compaction summary; ${described(entry, index)}`;
  if (!ownOrigin(entry)) return `range contains an externally-sourced user entry; ${described(entry, index)}`;
  if (onlyToolResults(entry) || (entry.isMeta === true && entry.turn === undefined)) return undefined;
  return `range contains a user entry not attributable to the declared turn; ${described(entry, index)}`;
}

/** Kontrola odcinanego zakresu w ustalonej kolejności wraz z powodami odmowy; `undefined` dopuszcza odcięcie. */
function droppedTurnRefusal(range: readonly ConversationEntry[], turnId: string): string | undefined {
  if (!UUID_PATTERN.test(turnId)) return `declared turn id is not a UUID: ${turnId}`;
  const start = range.findIndex((entry) => !isFurniture(entry));
  const first = range[start];
  if (first === undefined) return undefined;
  if (first.type !== "user" || first.uuid !== turnId) return `range does not start with the declared turn prompt; first discarded ${described(first, start)}`;
  if (first.turn === undefined || first.isCompactSummary === true || onlyToolResults(first)) return `declared turn id names a non-prompt user entry; ${described(first, start)}`;
  if (!ownOrigin(first)) return `declared turn id names an externally-sourced entry; ${described(first, start)}`;
  for (let index = start + 1; index < range.length; index++) {
    const entry = range[index];
    const reason = entry === undefined ? undefined : laterRefusal(entry, index, turnId);
    if (reason !== undefined) return reason;
  }
  return undefined;
}

/**
 * Wyznacza liść wznowienia ucięty do wskazanego wpisu. Gdy podano identyfikator odcinanej tury,
 * odcięcie jest dopuszczane wyłącznie wtedy, gdy zakres za wpisem zawiera jedynie wpisy tej tury.
 *
 * @param parsed Wynik rozbioru pliku transkryptu.
 * @param at Identyfikator wpisu, do którego ucinany jest łańcuch.
 * @param dropsTurn Identyfikator odcinanej tury albo wartość `undefined`, gdy kontrola tury jest wyłączona.
 * @returns Identyfikator liścia wznowienia równy wskazanemu wpisowi.
 * @throws Błąd dziedziny wznowienia, gdy wskazanego wpisu nie ma w łańcuchu albo gdy odcięcie
 *   naruszyłoby wpisy spoza wskazanej tury.
 */
function resumeLeaf(parsed: ParsedTranscript, at: string, dropsTurn: string | undefined): string {
  const byUuid = conversationOf(parsed.entries);
  const leaf = leafOf(parsed.entries);
  const chain = leaf === undefined ? [] : chainTo(byUuid, leaf);
  const position = chain.findIndex((entry) => entry.uuid === at);
  if (position === -1) throw new DanacoError("ERR_ENGINE_RESUME", `No message found with message.uuid of: ${at}`);
  if (dropsTurn === undefined) return at;
  const reason = droppedTurnRefusal(chain.slice(position + 1), dropsTurn);
  if (reason === undefined) return at;
  throw new DanacoError(
    "ERR_ENGINE_RESUME",
    `Resume rejected by --resume-drops-turn: resuming at ${at} would discard entries not attributable to turn ${dropsTurn}: ${reason}`,
  );
}

export { lineageTo, loadEntries, parseTranscript, readTranscriptFile, resumeLeaf, sessionStartOf };
export type { ParsedTranscript };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
