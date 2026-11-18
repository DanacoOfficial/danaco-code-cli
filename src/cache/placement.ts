// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł rozmieszczania znaczników. Odpowiada za odwzorowanie reguł pierwowzoru:
// które wiadomości transkryptu są stemplowalne, gdzie pada ostatni znacznik, drugi
// znacznik (punkt rozwidlenia odpowiedzi) i przypięcie punktu rozwidlenia, oraz za
// nałożenie znacznika na treść użytkownika, asystenta i bloków zmian narzędzi.

import type { CacheControl, ContentBlockParam, TextBlockParam } from "../sdk/types.ts";

// --- Model wpisu transkryptu widziany przez rozmieszczanie ---
/** Rodzaj wpisu transkryptu: użytkownik, asystent albo wiadomość systemowa api. */
type EntryType = "user" | "assistant" | "api_system";

/**
 * Wpis transkryptu z polami potrzebnymi do rozmieszczenia: efemeryczność, sufiks, id, zmiany
 * narzędzi.
 */
interface TranscriptEntry {
  type: EntryType;
  uuid?: string;
  ephemeral?: boolean;
  ephemeralSuffix?: string;
  message: { id?: string; content: string | ContentBlockParam[] };
  toolAdditions?: string[];
  toolRemovals?: string[];
}

/**
 * Wejście rozmieszczania: wpisy, włączone cache, pominięcie zapisu, zgoda na api_system,
 * przypięcie rozwidlenia, reguła białych znaków, znacznik żądania i identyfikatory rozwidleń.
 */
interface PlacementInput {
  entries: readonly TranscriptEntry[];
  cachingEnabled: boolean;
  skipCacheWrite: boolean;
  canMarkApiSystem: boolean;
  forkCachePin: boolean;
  whitespaceUnstampable: boolean;
  requestLevelMarker: boolean;
  forkPinStepBack: boolean;
  forkPointUuid?: string;
  divergesAtMessageId?: string;
  parentReplyId?: string;
}

/** Wynik rozmieszczenia: zbiór indeksów znaczników, ostatni znacznik i flagi przypięć. */
interface Placement {
  markerIndices: Set<number>;
  lastMarkerIndex: number;
  forkPointPinned: boolean;
  parentPromptEndMarked: boolean;
}

/** Tekst zastępczy, gdy treść użytkownika po obcięciu pustych bloków jest pusta. */
const EMPTY_TEXT_PLACEHOLDER = "(no content)";

// --- Stemplowalność bloku i wpisu ---
/**
 * Czy blok może nieść znacznik: tekst niepusty (z opcjonalną regułą białych znaków),
 * a bloki myślenia nigdy.
 */
function isStampableBlock(block: ContentBlockParam, whitespaceUnstampable: boolean): boolean {
  if (block.type === "text") {
    if (typeof block.text !== "string" || block.text === "") return false;
    return !whitespaceUnstampable || block.text.trim() !== "";
  }
  return block.type !== "thinking" && block.type !== "redacted_thinking";
}

/** Czy wpis może nieść znacznik; dla asystenta decyduje ostatni blok treści. */
function isStampableEntry(entry: TranscriptEntry, whitespaceUnstampable: boolean): boolean {
  if (entry.type !== "assistant") return true;
  const content = entry.message.content;
  if (typeof content === "string") return true;
  const last = content.at(-1);
  return last !== undefined && isStampableBlock(last, whitespaceUnstampable);
}

// --- Wybór indeksów znaczników (ostatni, drugi, przypięcie rozwidlenia) ---
/**
 * Port reguł pierwowzoru: ostatni znacznik na ostatnim stemplowalnym wpisie (cofnięty przy
 * skipCacheWrite, przeniesiony na niepusty ogon api_system gdy wolno), drugi znacznik przed
 * odpowiedzią rozwidlenia, przypięcie punktu rozwidlenia po uuid albo na przedostatnim wpisie.
 */
function selectMarkerIndices(input: PlacementInput): Placement {
  const entries = input.entries;
  const stampable = (entry: TranscriptEntry): boolean => isStampableEntry(entry, input.whitespaceUnstampable);
  const skipped = (entry: TranscriptEntry): boolean =>
    entry.type === "api_system" || (entry.type === "user" && entry.ephemeral === true) || !stampable(entry);
  const backTo = (from: number): number => {
    let index = from;
    while (index >= 0 && skipped(entries[index]!)) index--;
    return index;
  };
  let last = backTo(entries.length - 1);
  if (input.skipCacheWrite) last = backTo(last - 1);
  const apiSystemTail = (index: number, after: number): boolean => {
    const entry = entries[index];
    return (
      entry !== undefined &&
      entry.type === "api_system" &&
      entry.ephemeral !== true &&
      !entries.slice(after + 1, index).some((between) => between.type === "user" && between.ephemeral === true) &&
      typeof entry.message.content === "string" &&
      entry.message.content.trim() !== ""
    );
  };
  const tail = entries.length - 1;
  const lastMarker =
    input.canMarkApiSystem && input.cachingEnabled && !input.skipCacheWrite && last >= 0 && apiSystemTail(tail, last) ? tail : last;
  const markers = new Set<number>();
  if (lastMarker >= 0) markers.add(lastMarker);
  const findAssistant = (id: string | undefined): number =>
    id === undefined || !input.cachingEnabled ? -1 : entries.findIndex((entry) => entry.type === "assistant" && entry.message.id === id);
  const divergeIndex = findAssistant(input.divergesAtMessageId);
  const parentIndex = findAssistant(input.parentReplyId);
  const anchor = divergeIndex >= 0 ? divergeIndex : parentIndex;
  const before = anchor <= 0 || input.requestLevelMarker ? -1 : backTo(anchor - 1);
  const second = input.canMarkApiSystem && before >= 0 && apiSystemTail(anchor - 1, before) ? anchor - 1 : before;
  const secondAdded = second >= 0 && second < lastMarker;
  if (secondAdded) markers.add(second);
  let forkPointPinned = false;
  if (input.forkCachePin && !input.requestLevelMarker && !secondAdded) {
    if (input.forkPointUuid !== undefined) {
      const forkIndex = entries.findLastIndex((entry) => entry.uuid === input.forkPointUuid);
      if (forkIndex >= 0 && forkIndex <= last) {
        const pin =
          input.skipCacheWrite && forkIndex === last && input.forkPinStepBack
            ? backTo(forkIndex - 1)
            : stampable(entries[forkIndex]!)
              ? forkIndex
              : backTo(forkIndex - 1);
        if (pin >= 0) {
          markers.add(pin);
          forkPointPinned = true;
        }
      }
    } else if (!input.skipCacheWrite) {
      const pin = backTo(last - 1);
      if (pin >= 0) {
        markers.add(pin);
        forkPointPinned = true;
      }
    }
  }
  return { markerIndices: markers, lastMarkerIndex: lastMarker, forkPointPinned, parentPromptEndMarked: parentIndex === anchor && anchor >= 0 && markers.has(second) };
}

// --- Nałożenie znacznika na treść użytkownika, asystenta i bloków zmian narzędzi ---
/** Usuwa puste bloki tekstowe od pierwszego pustego; pusta lista dostaje tekst zastępczy. */
function trimTrailingEmptyText(blocks: readonly ContentBlockParam[]): ContentBlockParam[] {
  let kept: ContentBlockParam[] | undefined;
  blocks.forEach((block, index) => {
    if (block.type === "text" && (typeof block.text !== "string" || block.text.trim() === "")) kept ??= blocks.slice(0, index);
    else kept?.push(block);
  });
  if (kept === undefined) return [...blocks];
  return kept.length > 0 ? kept : [{ type: "text", text: EMPTY_TEXT_PLACEHOLDER }];
}

/** Nakłada znacznik na ostatni blok listy, pomijając bloki myślenia. */
function markLast(blocks: ContentBlockParam[], control: CacheControl | undefined): ContentBlockParam[] {
  if (control === undefined || blocks.length === 0) return blocks;
  const last = blocks[blocks.length - 1]!;
  if (last.type === "thinking" || last.type === "redacted_thinking") return blocks;
  return [...blocks.slice(0, -1), { ...last, cache_control: control }];
}

/**
 * Treść użytkownika: napis staje się blokiem tekstu, bloki tracą puste ogony, ostatni dostaje
 * znacznik.
 */
function applyUserMarker(content: string | ContentBlockParam[], control: CacheControl | undefined): ContentBlockParam[] {
  if (typeof content === "string") return markLast([{ type: "text", text: content }], control);
  return markLast(trimTrailingEmptyText(content), control);
}

/** Treść asystenta: znacznik tylko gdy ostatni blok jest stemplowalny; inaczej kopia bez zmian. */
function applyAssistantMarker(content: string | ContentBlockParam[], control: CacheControl | undefined, whitespaceUnstampable: boolean): ContentBlockParam[] {
  if (typeof content === "string") return markLast([{ type: "text", text: content }], control);
  const last = content.at(-1);
  if (control === undefined || last === undefined || !isStampableBlock(last, whitespaceUnstampable)) return [...content];
  return markLast([...content], control);
}

/** Blok wiadomości systemowej z dodaniem albo usunięciem narzędzia lub tekstem. */
type ToolDeltaBlock =
  | TextBlockParam
  | { type: "tool_removal"; tool: { type: "tool_reference"; name: string }; cache_control?: CacheControl }
  | { type: "tool_addition"; tool: { type: "tool_reference"; name: string }; cache_control?: CacheControl };

/**
 * Składa bloki zmian narzędzi w kolejności tekst, usunięcia, dodania (lub dodania najpierw)
 * i stawia znacznik na ostatnim elemencie.
 */
function toolDeltaBlocks(text: string, additions: readonly string[], removals: readonly string[], control: CacheControl | undefined, additionsFirst = false): ToolDeltaBlock[] {
  const textBlocks: ToolDeltaBlock[] = text ? [{ type: "text", text }] : [];
  const deltas: ToolDeltaBlock[] = [
    ...removals.map((name) => ({ type: "tool_removal" as const, tool: { type: "tool_reference" as const, name } })),
    ...additions.map((name) => ({ type: "tool_addition" as const, tool: { type: "tool_reference" as const, name } })),
  ];
  const ordered = additionsFirst ? [...deltas, ...textBlocks] : [...textBlocks, ...deltas];
  if (control !== undefined && ordered.length > 0) ordered[ordered.length - 1] = { ...ordered[ordered.length - 1]!, cache_control: control };
  return ordered;
}

export { EMPTY_TEXT_PLACEHOLDER, applyAssistantMarker, applyUserMarker, isStampableBlock, isStampableEntry, selectMarkerIndices, toolDeltaBlocks, trimTrailingEmptyText };
export type { Placement, PlacementInput, ToolDeltaBlock, TranscriptEntry };
