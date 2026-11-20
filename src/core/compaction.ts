// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kompaktacja rozmowy: granica kompaktacji, klasyfikacja wiadomości, wyłącznik zapętlenia, czyszczenie
// starych wyników narzędzi (mikrokompaktacja) oraz decyzja o kompaktacji na podstawie progów.

import type { CoreConfig } from "./keys.ts";
import type { EventInput } from "./event.ts";
import { levelFor } from "./context-window.ts";
import type { LevelReport, Thresholds } from "./context-window.ts";

type CompactTrigger = "auto" | "manual" | "sdk" | "hint";

/** Pozycje w historii po kompakcji: wiadomość streszczenia oraz pierwsza i ostatnia wiadomość zachowana. */
interface PreservedSegment {
  readonly anchorIndex: number;
  readonly headIndex: number;
  readonly tailIndex: number;
}

interface CompactMetadata {
  readonly trigger: CompactTrigger;
  readonly preTokens: number;
  readonly userContext: string | undefined;
  readonly messagesSummarized: number;
  readonly postTokens?: number;
  readonly durationMs?: number;
  readonly preservedSegment?: PreservedSegment;
  readonly precomputed?: boolean;
  readonly preCompactDiscoveredTools?: readonly string[];
}

interface CompactBoundary {
  readonly type: "system";
  readonly subtype: "compact_boundary";
  readonly content: "Conversation compacted";
  readonly isMeta: false;
  readonly level: "info";
  readonly uuid: string;
  readonly timestamp: string;
  readonly compactMetadata: CompactMetadata;
  readonly logicalParentUuid?: string;
}

interface CompactBoundaryOptions {
  readonly logicalParentUuid?: string;
  readonly userContext?: string;
  readonly messagesSummarized: number;
  readonly postTokens?: number;
  readonly durationMs?: number;
  readonly preservedSegment?: PreservedSegment;
  readonly precomputed?: boolean;
  readonly preCompactDiscoveredTools?: readonly string[];
}

function measuredMetadata(options: CompactBoundaryOptions): Partial<CompactMetadata> {
  return {
    ...(options.postTokens !== undefined && { postTokens: options.postTokens }),
    ...(options.durationMs !== undefined && { durationMs: options.durationMs }),
    ...(options.preservedSegment !== undefined && { preservedSegment: options.preservedSegment }),
    ...(options.precomputed === true && { precomputed: true }),
    ...(options.preCompactDiscoveredTools !== undefined && options.preCompactDiscoveredTools.length > 0 && { preCompactDiscoveredTools: options.preCompactDiscoveredTools }),
  };
}

/** Identyfikator i czas przychodzą z zewnątrz, więc funkcja jest czysta i odtwarzalna. */
function compactBoundary(trigger: CompactTrigger, preTokens: number, options: CompactBoundaryOptions, uuid: string, timestamp: string): CompactBoundary {
  return {
    type: "system",
    subtype: "compact_boundary",
    content: "Conversation compacted",
    isMeta: false,
    level: "info",
    uuid,
    timestamp,
    compactMetadata: { trigger, preTokens, userContext: options.userContext, messagesSummarized: options.messagesSummarized, ...measuredMetadata(options) },
    ...(options.logicalParentUuid !== undefined && { logicalParentUuid: options.logicalParentUuid }),
  };
}

function isCompactBoundary(message: ConversationMessage | undefined): boolean {
  return message?.type === "system" && message.subtype === "compact_boundary";
}

type ContentBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_use"; readonly id: string; readonly name: string; readonly input?: unknown }
  | { readonly type: "tool_result"; readonly tool_use_id: string; readonly content: string | readonly ContentBlock[] }
  | { readonly type: "image"; readonly source?: unknown }
  | { readonly type: "document"; readonly source?: unknown };

interface ConversationMessage {
  readonly type: "user" | "assistant" | "system" | "progress" | "attachment" | string;
  readonly subtype?: string;
  readonly uuid?: string;
  readonly message?: { readonly content: string | readonly ContentBlock[]; readonly id?: string };
}

type MessageClass = "block" | "result" | "delivery" | "boundary";

function blocksOf(message: ConversationMessage): readonly ContentBlock[] {
  const content = message.message?.content;
  return Array.isArray(content) ? content : [];
}

function toolResultIds(message: ConversationMessage): readonly string[] {
  return blocksOf(message).flatMap((block) => (block.type === "tool_result" ? [block.tool_use_id] : []));
}

/**
 * Asystent należy do bieżącego bloku, gdy identyfikator odpowiedzi jest równy `currentBatchId`.
 */
function classifyMessage(message: ConversationMessage, currentBatchId: string | undefined, isDelivery: (message: ConversationMessage) => boolean = () => true): MessageClass {
  switch (message.type) {
    case "assistant":
      return message.message?.id !== undefined && message.message.id === currentBatchId ? "block" : "boundary";
    case "user":
      return toolResultIds(message).length > 0 ? "result" : isDelivery(message) ? "delivery" : "boundary";
    case "system":
      return message.subtype === "compact_boundary" || message.subtype === "local_command" ? "boundary" : "delivery";
    default:
      return "delivery";
  }
}

interface ThrashState {
  readonly compacted: boolean;
  readonly turnId: string;
  readonly turnCounter: number;
  readonly consecutiveFailures: number;
  readonly consecutiveRapidRefills: number;
}

interface ThrashStep {
  readonly action: "proceed" | "trip";
  readonly consecutiveRapidRefills: number;
}

/** Osiągnięcie `thrashTrips` szybkich zapełnień z rzędu uruchamia wyłącznik `trip`. */
function thrashStep(previous: ThrashState | undefined, config: Pick<CoreConfig, "thrashTurns" | "thrashTrips">): ThrashStep {
  const rapid = previous?.compacted === true && previous.turnCounter < config.thrashTurns ? previous.consecutiveRapidRefills + 1 : 0;
  return { action: rapid >= config.thrashTrips ? "trip" : "proceed", consecutiveRapidRefills: rapid };
}

function afterCompaction(turnId: string, consecutiveRapidRefills: number): ThrashState {
  return { compacted: true, turnId, turnCounter: 0, consecutiveFailures: 0, consecutiveRapidRefills };
}

function nextTurn(state: ThrashState): ThrashState {
  return { ...state, turnCounter: state.turnCounter + 1 };
}

function thrashMessage(config: Pick<CoreConfig, "thrashTurns" | "thrashTrips">): string {
  return (
    `Autocompact is thrashing: the context refilled to the limit within ${config.thrashTurns} turns of the previous compact, ` +
    `${config.thrashTrips} times in a row. A file being read or a tool output is likely too large for the context window. ` +
    "Try reading in smaller chunks, or use /clear to start fresh."
  );
}

/** Tekst zastępujący wyczyszczony wynik narzędzia, zgodny z pierwowzorem. */
const CLEARED_PLACEHOLDER = "[Old tool result content cleared]";

const PERSISTED_PREFIX = "<persisted-output>";

/** Domyślna liczba tokenów za obraz w wyniku narzędzia, zgodna z pierwowzorem. */
const DEFAULT_IMAGE_TOKENS = 2000;

/** Gdy podany, zastępuje szacunek liczony po blokach. */
type TokenEstimator = (content: string | readonly ContentBlock[]) => number;

const estimateTokensByChars: TokenEstimator = (content) => Math.ceil(textOf(content).length / 4);

interface MicrocompactOptions {
  readonly keepRecent: number;
  readonly minSavedTokens: number;
  readonly isCompactable?: (toolName: string, toolUseId: string) => boolean;
  readonly preservedMarkers?: readonly string[];
  readonly estimateTextTokens?: (text: string) => number;
  readonly imageTokens?: number;
  readonly estimateDocumentTokens?: (block: ContentBlock) => number;
  readonly estimateTokens?: TokenEstimator;
}

interface MicrocompactPlan {
  readonly clearedIds: ReadonlySet<string>;
  readonly keptIds: ReadonlySet<string>;
  readonly tokensSaved: number;
}

interface MicrocompactResult extends MicrocompactPlan {
  readonly messages: readonly ConversationMessage[];
}

function textOf(content: string | readonly ContentBlock[]): string {
  if (typeof content === "string") return content;
  return content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

function alreadyCleared(content: string | readonly ContentBlock[]): boolean {
  if (typeof content !== "string") return false;
  const trimmed = content.trim();
  return trimmed === CLEARED_PLACEHOLDER || content.startsWith(PERSISTED_PREFIX);
}

function hasMedia(content: string | readonly ContentBlock[]): boolean {
  return typeof content !== "string" && content.some((block) => block.type === "image" || block.type === "document");
}

function preservedLines(content: string | readonly ContentBlock[], markers: readonly string[]): readonly string[] {
  if (typeof content === "string") return markers.filter((marker) => content.includes(marker));
  return markers.filter((marker) => content.some((block) => block.type === "text" && block.text.includes(marker)));
}

/** Obraz jest liczony stałą liczbą tokenów; pusta treść daje 0. */
function resultTokens(content: string | readonly ContentBlock[], options: MicrocompactOptions): number {
  if (options.estimateTokens) return options.estimateTokens(content);
  const text = options.estimateTextTokens ?? ((value: string) => estimateTokensByChars(value));
  if (typeof content === "string") return content === "" ? 0 : text(content);
  let total = 0;
  for (const block of content) {
    if (block.type === "text") total += text(block.text);
    else if (block.type === "image") total += options.imageTokens ?? DEFAULT_IMAGE_TOKENS;
    else if (block.type === "document") total += options.estimateDocumentTokens?.(block) ?? 0;
  }
  return total;
}

function toolUseIds(messages: readonly ConversationMessage[], isCompactable: (toolName: string, toolUseId: string) => boolean = () => true): readonly string[] {
  const ids: string[] = [];
  for (const message of messages) {
    if (message.type !== "assistant") continue;
    for (const block of blocksOf(message)) if (block.type === "tool_use" && isCompactable(block.name, block.id)) ids.push(block.id);
  }
  return ids;
}

/**
 * Ostatnie `keepRecent` wywołań (co najmniej jedno) zostaje bez zmian. Wynik `null` oznacza
 * oszczędność mniejszą niż próg.
 */
function planMicrocompact(messages: readonly ConversationMessage[], options: MicrocompactOptions): MicrocompactPlan | null {
  const ids = toolUseIds(messages, options.isCompactable);
  const keep = Math.max(1, options.keepRecent);
  const keptIds = new Set(ids.slice(-keep));
  const olderIds = new Set(ids.filter((id) => !keptIds.has(id)));
  const markers = options.preservedMarkers ?? [];
  const clearedIds = new Set<string>();
  let tokensSaved = 0;
  if (olderIds.size > 0) {
    for (const message of messages) {
      if (message.type !== "user") continue;
      for (const block of blocksOf(message)) {
        if (block.type !== "tool_result" || !olderIds.has(block.tool_use_id)) continue;
        if (alreadyCleared(block.content)) continue;
        if (hasMedia(block.content) && preservedLines(block.content, markers).length > 0) continue;
        clearedIds.add(block.tool_use_id);
        tokensSaved += resultTokens(block.content, options);
      }
    }
  }
  if (tokensSaved < options.minSavedTokens || clearedIds.size === 0) return null;
  return { clearedIds, keptIds, tokensSaved };
}

function applyMicrocompact(messages: readonly ConversationMessage[], clearedIds: ReadonlySet<string>, persistedRefs: ReadonlyMap<string, string> = new Map(), preservedMarkers: readonly string[] = []): readonly ConversationMessage[] {
  if (clearedIds.size === 0) return [...messages];
  return messages.map((message) => {
    if (message.type !== "user" || !Array.isArray(message.message?.content)) return message;
    let changed = false;
    const content = (message.message.content as readonly ContentBlock[]).map((block) => {
      if (block.type !== "tool_result" || !clearedIds.has(block.tool_use_id)) return block;
      const media = hasMedia(block.content);
      const replacement = media ? CLEARED_PLACEHOLDER : (persistedRefs.get(block.tool_use_id) ?? CLEARED_PLACEHOLDER);
      const prefix = media ? "" : preservedLines(block.content, preservedMarkers).map((line) => `${line}\n`).join("");
      const next = replacement.startsWith(prefix) ? replacement : `${prefix}${replacement}`;
      if (block.content === next) return block;
      changed = true;
      return { ...block, content: next };
    });
    return changed ? { ...message, message: { ...message.message, content } } : message;
  });
}

function microcompact(messages: readonly ConversationMessage[], options: MicrocompactOptions, persistedRefs?: ReadonlyMap<string, string>): MicrocompactResult | null {
  const plan = planMicrocompact(messages, options);
  if (plan === null) return null;
  return { ...plan, messages: applyMicrocompact(messages, plan.clearedIds, persistedRefs, options.preservedMarkers) };
}

/** Wiadomość rozmowy w postaci żądania API: rola i treść jako napis albo bloki. */
interface MessageLike {
  readonly role: string;
  readonly content: string | readonly unknown[];
}

interface UsageLike {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_read_input_tokens?: number | null;
  readonly cache_creation_input_tokens?: number | null;
}

/** Zajętość z ostatniej odpowiedzi modelu i pozycja tej odpowiedzi w historii. */
interface UsageAnchor {
  readonly tokens: number;
  readonly index: number;
}

const CHARS_PER_TOKEN = 4;

/** Zajętość kontekstu odpowiedzi: wejście, zapis i odczyt cache oraz wyjście. */
function usageTokens(usage: UsageLike): number {
  return usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + usage.output_tokens;
}

function charTokens(value: unknown): number {
  return typeof value === "string" ? Math.ceil(value.length / CHARS_PER_TOKEN) : 0;
}

function contentTokens(content: unknown): number {
  if (typeof content === "string") return charTokens(content);
  return Array.isArray(content) ? content.reduce((sum: number, block: unknown) => sum + blockEstimate(block), 0) : 0;
}

function blockEstimate(block: unknown): number {
  if (typeof block !== "object" || block === null) return 0;
  const record = block as Record<string, unknown>;
  switch (record["type"]) {
    case "text":
      return charTokens(record["text"]);
    case "thinking":
      return charTokens(record["thinking"]);
    case "redacted_thinking":
      return charTokens(record["data"]);
    case "tool_use":
      return charTokens(String(record["name"] ?? "") + JSON.stringify(record["input"] ?? {}));
    case "tool_result":
      return contentTokens(record["content"]);
    case "image":
    case "document":
      return DEFAULT_IMAGE_TOKENS;
    default:
      return charTokens(JSON.stringify(record));
  }
}

/** Szacunek tokenów wiadomości: cztery znaki na token, obraz i dokument stałą liczbą tokenów. */
function messageTokens(message: MessageLike): number {
  return contentTokens(message.content);
}

/**
 * Zajętość przed żądaniem jak w pierwowzorze: zużycie ostatniej odpowiedzi i szacunek wiadomości
 * dołożonych po niej; bez punktu odniesienia szacunek całej historii.
 */
function liveTokens(history: readonly MessageLike[], anchor: UsageAnchor | undefined): number {
  const usable = anchor !== undefined && anchor.index < history.length ? anchor : undefined;
  let total = usable?.tokens ?? 0;
  for (let index = usable === undefined ? 0 : usable.index + 1; index < history.length; index++) total += messageTokens(history[index]!);
  return total;
}

/** Grupy rund API: odpowiedź asystenta otwiera grupę, a następne wiadomości użytkownika do niej należą. */
function roundGroups<T extends MessageLike>(messages: readonly T[]): T[][] {
  const groups: T[][] = [];
  let current: T[] = [];
  for (const message of messages) {
    if (message.role === "assistant" && current.length > 0) {
      groups.push(current);
      current = [];
    }
    current.push(message);
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

const PROMPT_TOO_LONG = /prompt is too long[^0-9]*(\d+)\s*tokens?\s*>\s*(\d+)/i;

/** Nadwyżka tokenów z treści błędu `prompt is too long: N tokens > M`; brak liczb daje `undefined`. */
function promptTooLongGap(text: string): number | undefined {
  const match = PROMPT_TOO_LONG.exec(text);
  if (match === null) return undefined;
  const gap = Number(match[1]) - Number(match[2]);
  return gap > 0 ? gap : undefined;
}

function groupsCovering(groups: readonly (readonly MessageLike[])[], gap: number): number {
  let total = 0;
  let count = 0;
  for (const group of groups) {
    total += group.reduce((sum, message) => sum + messageTokens(message), 0);
    count += 1;
    if (total >= gap) break;
  }
  return count;
}

/**
 * Odcina najstarsze grupy rund do sumy szacunku co najmniej `gap`, a bez luki 20 % grup; zostaje
 * co najmniej jedna grupa. Gdy pierwsza zostaje odpowiedź asystenta, na początek trafia `marker`.
 * Wynik `null` oznacza, że odcięcie jest niemożliwe.
 */
function dropOldestRounds<T extends MessageLike>(messages: readonly T[], gap: number | undefined, marker: T): T[] | null {
  const first = messages[0];
  const body = first !== undefined && first.role === marker.role && first.content === marker.content ? messages.slice(1) : messages;
  const groups = roundGroups(body);
  if (groups.length < 2) return null;
  const wanted = gap === undefined ? Math.max(1, Math.floor(groups.length * 0.2)) : groupsCovering(groups, gap);
  const count = Math.min(wanted, groups.length - 1);
  if (count < 1) return null;
  const kept = groups.slice(count).flat();
  return kept[0]?.role === "assistant" ? [marker, ...kept] : kept;
}

interface CompactionDecisionOptions {
  readonly pendingTokens?: number;
  readonly forceWindowAtLeast?: number;
}

interface CompactionPlan {
  readonly decision: "none" | "warn" | "compact" | "block";
  readonly pctLeft: number | undefined;
  readonly reason: string;
}

function levelWithPending(usedTokens: number, thresholds: Thresholds, options: CompactionDecisionOptions): LevelReport {
  return levelFor(usedTokens + (options.pendingTokens ?? 0), thresholds);
}

function shouldCompact(usedTokens: number, thresholds: Thresholds, options: CompactionDecisionOptions = {}): boolean {
  if (!thresholds.enabled) return false;
  if (options.forceWindowAtLeast !== undefined && thresholds.window < options.forceWindowAtLeast) return false;
  const level = levelWithPending(usedTokens, thresholds, options).level;
  return level === "compact" || level === "blocked";
}

function compactionPlan(usedTokens: number, thresholds: Thresholds, options: CompactionDecisionOptions = {}): CompactionPlan {
  const report = levelWithPending(usedTokens, thresholds, options);
  if (report.level === "blocked") return { decision: "block", pctLeft: report.pctLeft, reason: "used tokens reached the blocking threshold" };
  if (report.level === "compact") {
    if (shouldCompact(usedTokens, thresholds, options)) return { decision: "compact", pctLeft: report.pctLeft, reason: "used tokens reached the compaction threshold" };
    return { decision: "warn", pctLeft: report.pctLeft, reason: "compaction threshold reached but autocompact is disabled or the window is below the minimum" };
  }
  if (report.level === "warn") return { decision: "warn", pctLeft: report.pctLeft, reason: "used tokens reached the warning threshold" };
  return { decision: "none", pctLeft: undefined, reason: "context has room" };
}

interface ContextCompactedPayload {
  readonly trigger: CompactTrigger;
  readonly preTokens: number;
  readonly postTokens: number;
  readonly messagesSummarized: number;
  readonly summaryId: string;
}

type ContextCompactedEvent = EventInput<ContextCompactedPayload> & { readonly type: "context.compacted" };

function contextCompactedEvent(sessionId: string, payload: ContextCompactedPayload, correlationId?: string): ContextCompactedEvent {
  return { sessionId, type: "context.compacted", payload, actor: "system", ...(correlationId !== undefined && { correlationId }) };
}

export {
  compactBoundary,
  isCompactBoundary,
  classifyMessage,
  toolResultIds,
  toolUseIds,
  thrashStep,
  afterCompaction,
  nextTurn,
  thrashMessage,
  CLEARED_PLACEHOLDER,
  PERSISTED_PREFIX,
  DEFAULT_IMAGE_TOKENS,
  preservedLines,
  estimateTokensByChars,
  planMicrocompact,
  applyMicrocompact,
  microcompact,
  shouldCompact,
  compactionPlan,
  contextCompactedEvent,
  usageTokens,
  messageTokens,
  liveTokens,
  roundGroups,
  promptTooLongGap,
  dropOldestRounds,
};
export type {
  PreservedSegment,
  MessageLike,
  UsageLike,
  UsageAnchor,
  CompactTrigger,
  CompactMetadata,
  CompactBoundary,
  CompactBoundaryOptions,
  ContentBlock,
  ConversationMessage,
  MessageClass,
  ThrashState,
  ThrashStep,
  TokenEstimator,
  MicrocompactOptions,
  MicrocompactPlan,
  MicrocompactResult,
  CompactionDecisionOptions,
  CompactionPlan,
  ContextCompactedPayload,
  ContextCompactedEvent,
};
