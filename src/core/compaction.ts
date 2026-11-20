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

interface CompactMetadata {
  readonly trigger: CompactTrigger;
  readonly preTokens: number;
  readonly userContext: string | undefined;
  readonly messagesSummarized: number;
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
    compactMetadata: { trigger, preTokens, userContext: options.userContext, messagesSummarized: options.messagesSummarized },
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

// --- Streszczenie: zachowanie ostatnich tur i przywrócenie ostatnio czytanych plików ---

/** Nota doklejana do streszczenia, gdy po nim zachowano ostatnie tury dosłownie (parytet 2.1.323). */
const RECENT_VERBATIM_NOTE =
  "The messages after this summary are the most recent messages from before compaction, kept verbatim. " +
  "The summary was written without seeing them, so something it says has not happened yet may already have happened in them.";

/** Nota o pominiętej, zbyt dużej głowie rozmowy. */
const HEAD_TRUNCATED_NOTE =
  "Note: part of the earlier conversation was too large to include and is NOT covered by this summary. " +
  "If the task turns out to depend on something from that part, say so plainly rather than guessing at it.";

const DEFAULT_SUMMARY_LEAD = "Summary of the earlier conversation:";
const DEFAULT_CONTINUATION = "Continue the work from where it stopped.";

/** Domyślne limity przywracania plików, zgodne z referencją (oct/rct/n3r). */
const RESTORE_MAX_FILES = 5;
const RESTORE_PER_FILE_TOKENS = 5000;
const RESTORE_TOTAL_TOKENS = 50000;

const DEFAULT_RESTORE_HEADER =
  "These files were read earlier in the conversation and are restored here with their current contents:";

interface SummaryTextOptions {
  readonly lead?: string;
  readonly continuation?: string;
  readonly keptRecentTurns?: boolean;
  readonly headTruncated?: boolean;
  readonly transcriptPath?: string;
}

/**
 * Składa treść wiadomości `user` ze streszczeniem. Gdy po streszczeniu zachowano ostatnie tury,
 * dokleja notę `RECENT_VERBATIM_NOTE` zamiast instrukcji wznowienia.
 */
function compactionSummaryText(summary: string, options: SummaryTextOptions = {}): string {
  const lead = options.lead ?? DEFAULT_SUMMARY_LEAD;
  let text = `${lead}\n\n${summary}`;
  if (options.headTruncated === true) text += `\n\n${HEAD_TRUNCATED_NOTE}`;
  if (options.transcriptPath !== undefined && options.transcriptPath !== "")
    text += `\n\nThe full transcript of the earlier conversation is at: ${options.transcriptPath}`;
  text += options.keptRecentTurns === true ? `\n\n${RECENT_VERBATIM_NOTE}` : `\n\n${options.continuation ?? DEFAULT_CONTINUATION}`;
  return text;
}

/** Minimalny kształt wiadomości historii potrzebny do wyznaczenia granic tur operatora. */
interface TurnMessage {
  readonly role: "user" | "assistant";
  readonly content: string | readonly { readonly type: string }[];
}

/** Początek tury operatora: wiadomość `user`, która nie jest wyłącznie wynikiem narzędzia. */
function isUserTurnStart(message: TurnMessage): boolean {
  if (message.role !== "user") return false;
  if (typeof message.content === "string") return true;
  return !message.content.some((block) => block.type === "tool_result");
}

/**
 * Indeks początku ostatnich `keepTurns` tur operatora: wiadomości przed nim podlegają streszczeniu,
 * od niego są zachowane dosłownie. `keepTurns<=0` nie zachowuje nic; mniej tur niż żądano zachowuje całość.
 */
function recentTurnStart(messages: readonly TurnMessage[], keepTurns: number): number {
  if (keepTurns <= 0) return messages.length;
  let seen = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!isUserTurnStart(messages[i]!)) continue;
    seen++;
    if (seen === keepTurns) return i;
  }
  return 0;
}

/** Plik czytany w rozmowie, kandydat do przywrócenia po kompaktacji. */
interface ReadFileEntry {
  readonly path: string;
  readonly content: string;
  readonly readAt: number;
  readonly restorable?: boolean;
}

/** Plik wybrany do przywrócenia, z treścią przyciętą do limitu na plik. */
interface RestoredFile {
  readonly path: string;
  readonly content: string;
  readonly tokens: number;
  readonly truncated: boolean;
}

interface RestoreFilesOptions {
  readonly maxFiles?: number;
  readonly perFileTokens?: number;
  readonly totalTokens?: number;
  readonly estimateTokens?: (text: string) => number;
}

/** Przycięcie treści do najwyżej `maxTokens` wg podanego estymatora. */
function truncateToTokens(text: string, maxTokens: number, estimate: (text: string) => number): string {
  if (maxTokens <= 0) return "";
  if (estimate(text) <= maxTokens) return text;
  let out = text.slice(0, Math.max(1, Math.floor((maxTokens / Math.max(1, estimate(text))) * text.length)));
  while (out.length > 0 && estimate(out) > maxTokens) out = out.slice(0, Math.floor(out.length * 0.9));
  return out;
}

/**
 * Wybiera ostatnio czytane pliki do przywrócenia: od najnowszego odczytu, z limitem liczby plików,
 * przycięciem treści na plik i łącznym budżetem tokenów (parytet c3r: oct/rct/n3r).
 */
function selectRestoredFiles(entries: readonly ReadFileEntry[], options: RestoreFilesOptions = {}): readonly RestoredFile[] {
  const maxFiles = options.maxFiles ?? RESTORE_MAX_FILES;
  const perFileTokens = options.perFileTokens ?? RESTORE_PER_FILE_TOKENS;
  const totalTokens = options.totalTokens ?? RESTORE_TOTAL_TOKENS;
  const estimate = options.estimateTokens ?? ((text: string): number => estimateTokensByChars(text));
  const ordered = entries
    .filter((entry) => entry.restorable !== false)
    .slice()
    .sort((a, b) => b.readAt - a.readAt)
    .slice(0, Math.max(0, maxFiles));
  const result: RestoredFile[] = [];
  let used = 0;
  for (const entry of ordered) {
    const content = truncateToTokens(entry.content, perFileTokens, estimate);
    const tokens = estimate(content);
    if (tokens === 0) continue;
    if (used + tokens > totalTokens) continue;
    used += tokens;
    result.push({ path: entry.path, content, tokens, truncated: content.length < entry.content.length });
  }
  return result;
}

interface RestoredFilesTextOptions {
  readonly header?: string;
}

/** Składa treść wiadomości `user` z przywróconymi plikami; pusta lista daje pusty napis. */
function restoredFilesText(files: readonly RestoredFile[], options: RestoredFilesTextOptions = {}): string {
  if (files.length === 0) return "";
  const header = options.header ?? DEFAULT_RESTORE_HEADER;
  const body = files
    .map((file) => `<file path="${file.path}"${file.truncated ? ' truncated="true"' : ""}>\n${file.content}\n</file>`)
    .join("\n\n");
  return `${header}\n\n${body}`;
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
  RECENT_VERBATIM_NOTE,
  HEAD_TRUNCATED_NOTE,
  RESTORE_MAX_FILES,
  RESTORE_PER_FILE_TOKENS,
  RESTORE_TOTAL_TOKENS,
  compactionSummaryText,
  isUserTurnStart,
  recentTurnStart,
  truncateToTokens,
  selectRestoredFiles,
  restoredFilesText,
};
export type {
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
  SummaryTextOptions,
  TurnMessage,
  ReadFileEntry,
  RestoredFile,
  RestoreFilesOptions,
  RestoredFilesTextOptions,
};
