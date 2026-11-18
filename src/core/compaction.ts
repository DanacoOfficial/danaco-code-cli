// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kompaktacji kontekstu. Odpowiada za rekord granicy kompaktacji, klasyfikację wiadomości
// do zwijania, wykrywanie thrashu (ponowne zapełnienie okna tuż po kompaktacji), mikrokompaktację
// czasową wyników narzędzi, decyzję o kompaktacji na podstawie progów okna oraz zdarzenie
// „context.compacted” publikowane dla pozostałych store'ów.

import type { CoreConfig } from "./keys.ts";
import type { EventInput } from "./event.ts";
import { levelFor } from "./context-window.ts";
import type { LevelReport, Thresholds } from "./context-window.ts";

// --- Granica kompaktacji: rekord systemowy wstawiany do historii w miejscu zwinięcia ---
/** Powód uruchomienia kompaktacji: automatyczny próg, polecenie operatora, SDK albo wskazówka. */
type CompactTrigger = "auto" | "manual" | "sdk" | "hint";

/**
 * Metadane granicy: powód, tokeny przed zwinięciem, kontekst operatora i liczba zwiniętych
 * wiadomości.
 */
interface CompactMetadata {
  readonly trigger: CompactTrigger;
  readonly preTokens: number;
  readonly userContext: string | undefined;
  readonly messagesSummarized: number;
}

/** Rekord systemowy granicy kompaktacji w kształcie przyjętym w historii rozmowy. */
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

/**
 * Opcje granicy: identyfikator rekordu nadrzędnego, kontekst operatora, liczba zwiniętych
 * wiadomości.
 */
interface CompactBoundaryOptions {
  readonly logicalParentUuid?: string;
  readonly userContext?: string;
  readonly messagesSummarized: number;
}

/**
 * Buduje rekord granicy kompaktacji. Identyfikator i czas przychodzą z zewnątrz, dzięki czemu
 * funkcja
 * jest czysta i odtwarzalna. `logicalParentUuid` pojawia się tylko, gdy został podany.
 */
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

/** Sprawdza, czy rekord historii jest granicą kompaktacji. */
function isCompactBoundary(message: ConversationMessage | undefined): boolean {
  return message?.type === "system" && message.subtype === "compact_boundary";
}

// --- Wiadomości rozmowy w zakresie potrzebnym do klasyfikacji i mikrokompaktacji ---
/** Blok treści wiadomości: tekst, wywołanie narzędzia, wynik narzędzia, obraz albo dokument. */
type ContentBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_use"; readonly id: string; readonly name: string; readonly input?: unknown }
  | { readonly type: "tool_result"; readonly tool_use_id: string; readonly content: string | readonly ContentBlock[] }
  | { readonly type: "image"; readonly source?: unknown }
  | { readonly type: "document"; readonly source?: unknown };

/** Wiadomość rozmowy: użytkownik, asystent albo system z podtypem; treść jako tekst albo bloki. */
interface ConversationMessage {
  readonly type: "user" | "assistant" | "system" | "progress" | "attachment" | string;
  readonly subtype?: string;
  readonly uuid?: string;
  readonly message?: { readonly content: string | readonly ContentBlock[]; readonly id?: string };
}

/**
 * Rola wiadomości przy zwijaniu: blok tej samej odpowiedzi, wynik narzędzia, dostawa albo granica.
 */
type MessageClass = "block" | "result" | "delivery" | "boundary";

/** Zwraca bloki treści wiadomości; tekst traktuje jako brak bloków. */
function blocksOf(message: ConversationMessage): readonly ContentBlock[] {
  const content = message.message?.content;
  return Array.isArray(content) ? content : [];
}

/** Zwraca identyfikatory wyników narzędzi zawarte w wiadomości użytkownika. */
function toolResultIds(message: ConversationMessage): readonly string[] {
  return blocksOf(message).flatMap((block) => (block.type === "tool_result" ? [block.tool_use_id] : []));
}

/**
 * Klasyfikuje wiadomość do zwijania. Asystent należy do bieżącego bloku, gdy identyfikator
 * odpowiedzi
 * jest równy `currentBatchId`; użytkownik z wynikami narzędzi jest wynikiem, bez nich dostawą albo
 * granicą według `isDelivery`; granica kompaktacji i polecenie lokalne są granicami; reszta
 * dostawą.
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

// --- Thrash: ponowne zapełnienie okna tuż po kompaktacji ---
/** Stan śledzenia thrashu między kolejnymi kompaktacjami. */
interface ThrashState {
  readonly compacted: boolean;
  readonly turnId: string;
  readonly turnCounter: number;
  readonly consecutiveFailures: number;
  readonly consecutiveRapidRefills: number;
}

/** Wynik kroku thrashu: kontynuacja albo wyłącznik z liczbą szybkich zapełnień pod rząd. */
interface ThrashStep {
  readonly action: "proceed" | "trip";
  readonly consecutiveRapidRefills: number;
}

/**
 * Liczy szybkie zapełnienia: gdy poprzednia kompaktacja miała mniej tur niż `thrashTurns`, licznik
 * rośnie, inaczej wraca do zera. Osiągnięcie `thrashTrips` daje wyłącznik `trip`.
 */
function thrashStep(previous: ThrashState | undefined, config: Pick<CoreConfig, "thrashTurns" | "thrashTrips">): ThrashStep {
  const rapid = previous?.compacted === true && previous.turnCounter < config.thrashTurns ? previous.consecutiveRapidRefills + 1 : 0;
  return { action: rapid >= config.thrashTrips ? "trip" : "proceed", consecutiveRapidRefills: rapid };
}

/** Stan po wykonanej kompaktacji: licznik tur od zera, zapamiętana liczba szybkich zapełnień. */
function afterCompaction(turnId: string, consecutiveRapidRefills: number): ThrashState {
  return { compacted: true, turnId, turnCounter: 0, consecutiveFailures: 0, consecutiveRapidRefills };
}

/** Zwiększa licznik tur od ostatniej kompaktacji. */
function nextTurn(state: ThrashState): ThrashState {
  return { ...state, turnCounter: state.turnCounter + 1 };
}

/** Komunikat wyłącznika thrashu z liczbami z konfiguracji i wskazówką dla operatora. */
function thrashMessage(config: Pick<CoreConfig, "thrashTurns" | "thrashTrips">): string {
  return (
    `Autocompact is thrashing: the context refilled to the limit within ${config.thrashTurns} turns of the previous compact, ` +
    `${config.thrashTrips} times in a row. A file being read or a tool output is likely too large for the context window. ` +
    "Try reading in smaller chunks, or use /clear to start fresh."
  );
}

// --- Mikrokompaktacja czasowa: czyszczenie starych wyników narzędzi ---
/** Tekst zastępujący wyczyszczony wynik narzędzia (brzmienie pierwowzoru). */
const CLEARED_PLACEHOLDER = "[Old tool result content cleared]";

/** Prefiks odwołania do wyniku zapisanego poza kontekstem. */
const PERSISTED_PREFIX = "<persisted-output>";

/** Domyślna liczba tokenów doliczana za obraz w wyniku narzędzia (wartość pierwowzoru). */
const DEFAULT_IMAGE_TOKENS = 2000;

/** Szacunek tokenów całej treści wyniku; gdy podany, zastępuje szacunek blokowy. */
type TokenEstimator = (content: string | readonly ContentBlock[]) => number;

/** Domyślny szacunek tekstu: jeden token na cztery znaki, zaokrąglony w górę. */
const estimateTokensByChars: TokenEstimator = (content) => Math.ceil(textOf(content).length / 4);

/**
 * Opcje planu: ile ostatnich wywołań zostawić (co najmniej jedno), minimalna oszczędność, filtr
 * narzędzi podlegających czyszczeniu (domyślnie wszystkie), znaczniki tekstu zachowywanego jako
 * prefiks, szacunek tekstu, tokeny obrazu, szacunek dokumentu oraz opcjonalny szacunek całości.
 */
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

/** Plan mikrokompaktacji: identyfikatory do wyczyszczenia i do zachowania oraz oszczędność. */
interface MicrocompactPlan {
  readonly clearedIds: ReadonlySet<string>;
  readonly keptIds: ReadonlySet<string>;
  readonly tokensSaved: number;
}

/**
 * Wynik zastosowania planu: nowa historia, oszczędność, identyfikatory wyczyszczone i zachowane.
 */
interface MicrocompactResult extends MicrocompactPlan {
  readonly messages: readonly ConversationMessage[];
}

/** Łączy teksty bloków w jeden napis; bloki bez tekstu pomija. */
function textOf(content: string | readonly ContentBlock[]): string {
  if (typeof content === "string") return content;
  return content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/**
 * Sprawdza, czy wynik jest już wyczyszczony: tekst (po przycięciu białych znaków) równy
 * placeholderowi albo zaczynający się od odwołania do zapisu.
 */
function alreadyCleared(content: string | readonly ContentBlock[]): boolean {
  if (typeof content !== "string") return false;
  const trimmed = content.trim();
  return trimmed === CLEARED_PLACEHOLDER || content.startsWith(PERSISTED_PREFIX);
}

/** Sprawdza, czy wynik zawiera obraz albo dokument. */
function hasMedia(content: string | readonly ContentBlock[]): boolean {
  return typeof content !== "string" && content.some((block) => block.type === "image" || block.type === "document");
}

/**
 * Znaczniki zachowywane z treści wyniku: te z listy, które występują w tekście (dla napisu) albo
 * w którymkolwiek bloku tekstowym (dla bloków).
 */
function preservedLines(content: string | readonly ContentBlock[], markers: readonly string[]): readonly string[] {
  if (typeof content === "string") return markers.filter((marker) => content.includes(marker));
  return markers.filter((marker) => content.some((block) => block.type === "text" && block.text.includes(marker)));
}

/**
 * Szacunek tokenów wyniku jak w pierwowzorze: napis przez szacunek tekstu, bloki tekstowe tak samo,
 * obraz stałą liczbą tokenów, dokument przez szacunek dokumentu; pusta treść daje 0.
 */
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

/**
 * Zwraca identyfikatory wywołań narzędzi asystenta w kolejności występowania, tylko dla narzędzi
 * dopuszczonych filtrem.
 */
function toolUseIds(messages: readonly ConversationMessage[], isCompactable: (toolName: string, toolUseId: string) => boolean = () => true): readonly string[] {
  const ids: string[] = [];
  for (const message of messages) {
    if (message.type !== "assistant") continue;
    for (const block of blocksOf(message)) if (block.type === "tool_use" && isCompactable(block.name, block.id)) ids.push(block.id);
  }
  return ids;
}

/**
 * Planuje mikrokompaktację jak w pierwowzorze: ostatnie `keepRecent` wywołań (co najmniej jedno)
 * zostaje, starsze wyniki są kandydatami, chyba że są już wyczyszczone albo zawierają media razem
 * ze znacznikami do zachowania. Zwraca `null`, gdy oszczędność jest mniejsza niż próg.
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

/**
 * Zastępuje treść wyników z `clearedIds`. Wynik z mediami dostaje zawsze placeholder; pozostałe
 * odwołanie z `persistedRefs` albo placeholder, poprzedzone zachowanymi znacznikami (każdy
 * w osobnym wierszu), chyba że zastępstwo już się nimi zaczyna. Wiadomości bez zmian są zwracane
 * bez kopiowania.
 */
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

/** Planuje i od razu stosuje mikrokompaktację; `null`, gdy plan nie powstał. */
function microcompact(messages: readonly ConversationMessage[], options: MicrocompactOptions, persistedRefs?: ReadonlyMap<string, string>): MicrocompactResult | null {
  const plan = planMicrocompact(messages, options);
  if (plan === null) return null;
  return { ...plan, messages: applyMicrocompact(messages, plan.clearedIds, persistedRefs, options.preservedMarkers) };
}

// --- Decyzja o kompaktacji na podstawie progów okna ---
/**
 * Opcje decyzji: tokeny oczekujące na dodanie i minimalne okno, poniżej którego nie kompaktujemy.
 */
interface CompactionDecisionOptions {
  readonly pendingTokens?: number;
  readonly forceWindowAtLeast?: number;
}

/** Plan kompaktacji: decyzja, procent pozostałego miejsca i powód. */
interface CompactionPlan {
  readonly decision: "none" | "warn" | "compact" | "block";
  readonly pctLeft: number | undefined;
  readonly reason: string;
}

/** Poziom zapełnienia dla sumy tokenów bieżących i oczekujących. */
function levelWithPending(usedTokens: number, thresholds: Thresholds, options: CompactionDecisionOptions): LevelReport {
  return levelFor(usedTokens + (options.pendingTokens ?? 0), thresholds);
}

/**
 * Rozstrzyga, czy kompaktować: tak, gdy autokompaktacja jest włączona, okno nie jest mniejsze niż
 * `forceWindowAtLeast` i poziom to `compact` albo `blocked`.
 */
function shouldCompact(usedTokens: number, thresholds: Thresholds, options: CompactionDecisionOptions = {}): boolean {
  if (!thresholds.enabled) return false;
  if (options.forceWindowAtLeast !== undefined && thresholds.window < options.forceWindowAtLeast) return false;
  const level = levelWithPending(usedTokens, thresholds, options).level;
  return level === "compact" || level === "blocked";
}

/**
 * Buduje plan kompaktacji z poziomu zapełnienia: `block` przy progu blokady, `compact` przy progu
 * kompaktacji z włączoną autokompaktacją, `warn` przy ostrzeżeniu, inaczej `none`.
 */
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

// --- Zdarzenie kompaktacji dla pozostałych store'ów ---
/**
 * Ładunek zdarzenia: powód, tokeny przed i po, liczba zwiniętych wiadomości, identyfikator
 * podsumowania.
 */
interface ContextCompactedPayload {
  readonly trigger: CompactTrigger;
  readonly preTokens: number;
  readonly postTokens: number;
  readonly messagesSummarized: number;
  readonly summaryId: string;
}

/** Zdarzenie `context.compacted` w kopercie magistrali. */
type ContextCompactedEvent = EventInput<ContextCompactedPayload> & { readonly type: "context.compacted" };

/** Buduje zdarzenie `context.compacted` dla wskazanej sesji z aktorem systemowym. */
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
};
