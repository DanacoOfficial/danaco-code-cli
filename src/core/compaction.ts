// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: compaction (sektor core Danaco Code).
// Odpowiedzialność: moduł realizuje kompaktację rozmowy. Tworzy granicę kompaktacji, wyznacza
//   wyłącznik zapętlenia, czyści dawne wyniki narzędzi w ramach mikrokompaktacji, szacuje zajętość
//   kontekstu, grupuje rundy wywołań interfejsu oraz odcina najstarsze rundy po komunikacie o zbyt
//   długim proście.
// Zależności: typ `CoreConfig` z modułu konfiguracji rdzenia oraz typ `EventInput` z modułu zdarzeń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CoreConfig } from "./keys.ts";
import type { EventInput } from "./event.ts";

/**
 * Wyzwalacz kompaktacji: `auto` automatyczny, `manual` ręczny, `sdk` z poziomu zestawu
 * programistycznego, `hint` z podpowiedzi.
 */
type CompactTrigger = "auto" | "manual" | "sdk" | "hint";

/**
 * Pozycje zachowane w historii po kompaktacji. Pole `anchorIndex` wskazuje wiadomość streszczenia,
 * a pola `headIndex` oraz `tailIndex` pierwszą i ostatnią zachowaną wiadomość.
 */
interface PreservedSegment {
  readonly anchorIndex: number;
  readonly headIndex: number;
  readonly tailIndex: number;
}

/**
 * Metadane granicy kompaktacji. Obejmują wyzwalacz, liczbę tokenów przed i po kompaktacji, kontekst
 * operatora, liczbę streszczonych wiadomości, czas trwania, zachowany segment, znacznik wstępnego
 * przeliczenia oraz listę narzędzi wykrytych przed kompaktacją.
 */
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

/**
 * Granica kompaktacji wstawiana do historii jako wiadomość systemowa. Obejmuje typ i podtyp
 * wiadomości, treść, znaczniki prezentacji, identyfikator, znacznik czasu, metadane kompaktacji
 * oraz opcjonalny identyfikator logicznego rodzica.
 */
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
 * Opcje budowy granicy kompaktacji dostarczające metadanych mierzonych oraz kontekstu operatora.
 */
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

/**
 * Buduje część metadanych kompaktacji składającą się z pól mierzonych, pomijając pola nieustawione.
 *
 * @param options Opcje budowy granicy kompaktacji.
 * @returns Częściowe metadane zawierające wyłącznie pola ustawione.
 */
function measuredMetadata(options: CompactBoundaryOptions): Partial<CompactMetadata> {
  return {
    ...(options.postTokens !== undefined && { postTokens: options.postTokens }),
    ...(options.durationMs !== undefined && { durationMs: options.durationMs }),
    ...(options.preservedSegment !== undefined && { preservedSegment: options.preservedSegment }),
    ...(options.precomputed === true && { precomputed: true }),
    ...(options.preCompactDiscoveredTools !== undefined && options.preCompactDiscoveredTools.length > 0 && { preCompactDiscoveredTools: options.preCompactDiscoveredTools }),
  };
}

/**
 * Buduje granicę kompaktacji. Identyfikator oraz znacznik czasu są przekazywane z zewnątrz, dzięki
 * czemu funkcja pozostaje czysta i odtwarzalna.
 *
 * @param trigger Wyzwalacz kompaktacji.
 * @param preTokens Liczba tokenów przed kompaktacją.
 * @param options Opcje budowy granicy kompaktacji.
 * @param uuid Identyfikator granicy kompaktacji.
 * @param timestamp Znacznik czasu granicy kompaktacji.
 * @returns Granica kompaktacji z pełnymi metadanymi.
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
    compactMetadata: { trigger, preTokens, userContext: options.userContext, messagesSummarized: options.messagesSummarized, ...measuredMetadata(options) },
    ...(options.logicalParentUuid !== undefined && { logicalParentUuid: options.logicalParentUuid }),
  };
}

/**
 * Blok treści wiadomości rozmowy: tekst, użycie narzędzia, wynik narzędzia, obraz albo dokument.
 */
type ContentBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_use"; readonly id: string; readonly name: string; readonly input?: unknown }
  | { readonly type: "tool_result"; readonly tool_use_id: string; readonly content: string | readonly ContentBlock[] }
  | { readonly type: "image"; readonly source?: unknown }
  | { readonly type: "document"; readonly source?: unknown };

/**
 * Wiadomość rozmowy. Pole `type` określa rodzaj wiadomości, pole `subtype` jej podtyp, pole `uuid`
 * identyfikator, a pole `message` treść wraz z opcjonalnym identyfikatorem.
 */
interface ConversationMessage {
  readonly type: "user" | "assistant" | "system" | "progress" | "attachment" | string;
  readonly subtype?: string;
  readonly uuid?: string;
  readonly message?: { readonly content: string | readonly ContentBlock[]; readonly id?: string };
}

function blocksOf(message: ConversationMessage): readonly ContentBlock[] {
  const content = message.message?.content;
  return Array.isArray(content) ? content : [];
}

/**
 * Stan wykrywania zapętlenia kompaktacji. Obejmuje znacznik niedawnej kompaktacji, identyfikator
 * i licznik tury, liczbę kolejnych niepowodzeń oraz liczbę kolejnych szybkich zapełnień kontekstu.
 */
interface ThrashState {
  readonly compacted: boolean;
  readonly turnId: string;
  readonly turnCounter: number;
  readonly consecutiveFailures: number;
  readonly consecutiveRapidRefills: number;
}

/**
 * Wynik kroku wykrywania zapętlenia. Pole `action` określa dalsze postępowanie: kontynuację albo
 * zadziałanie wyłącznika, a pole `consecutiveRapidRefills` liczbę kolejnych szybkich zapełnień.
 */
interface ThrashStep {
  readonly action: "proceed" | "trip";
  readonly consecutiveRapidRefills: number;
}

/**
 * Wykonuje krok wykrywania zapętlenia kompaktacji. Osiągnięcie skonfigurowanej liczby kolejnych
 * szybkich zapełnień kontekstu uruchamia wyłącznik.
 *
 * @param previous Poprzedni stan wykrywania zapętlenia albo wartość nieokreślona.
 * @param config Konfiguracja z liczbą tur i progiem zadziałania wyłącznika.
 * @returns Wynik kroku z dalszym postępowaniem oraz licznikiem szybkich zapełnień.
 */
function thrashStep(previous: ThrashState | undefined, config: Pick<CoreConfig, "thrashTurns" | "thrashTrips">): ThrashStep {
  const rapid = previous?.compacted === true && previous.turnCounter < config.thrashTurns ? previous.consecutiveRapidRefills + 1 : 0;
  return { action: rapid >= config.thrashTrips ? "trip" : "proceed", consecutiveRapidRefills: rapid };
}

/**
 * Buduje stan wykrywania zapętlenia bezpośrednio po kompaktacji.
 *
 * @param turnId Identyfikator bieżącej tury.
 * @param consecutiveRapidRefills Liczba kolejnych szybkich zapełnień kontekstu.
 * @returns Stan wykrywania zapętlenia po kompaktacji.
 */
function afterCompaction(turnId: string, consecutiveRapidRefills: number): ThrashState {
  return { compacted: true, turnId, turnCounter: 0, consecutiveFailures: 0, consecutiveRapidRefills };
}

/**
 * Zwiększa licznik tury w stanie wykrywania zapętlenia.
 *
 * @param state Bieżący stan wykrywania zapętlenia.
 * @returns Stan z licznikiem tury zwiększonym o jeden.
 */
function nextTurn(state: ThrashState): ThrashState {
  return { ...state, turnCounter: state.turnCounter + 1 };
}

/**
 * Buduje komunikat ostrzegający o zapętleniu automatycznej kompaktacji.
 *
 * @param config Konfiguracja z liczbą tur oraz progiem zadziałania wyłącznika.
 * @returns Treść komunikatu o zapętleniu kompaktacji.
 */
function thrashMessage(config: Pick<CoreConfig, "thrashTurns" | "thrashTrips">): string {
  return (
    `Autocompact is thrashing: the context refilled to the limit within ${config.thrashTurns} turns of the previous compact, ` +
    `${config.thrashTrips} times in a row. A file being read or a tool output is likely too large for the context window. ` +
    "Try reading in smaller chunks, or use /clear to start fresh."
  );
}

/** Tekst zastępujący wyczyszczony wynik narzędzia podczas mikrokompaktacji. */
const CLEARED_PLACEHOLDER = "[Old tool result content cleared]";

/** Przedrostek oznaczający utrwalony wynik narzędzia, którego nie należy ponownie czyścić. */
const PERSISTED_PREFIX = "<persisted-output>";

/** Domyślna liczba tokenów przypisywana obrazowi w wyniku narzędzia przy szacowaniu zajętości. */
const DEFAULT_IMAGE_TOKENS = 2000;

/** Procedura szacowania liczby tokenów treści; gdy podana, zastępuje szacunek liczony po blokach. */
type TokenEstimator = (content: string | readonly ContentBlock[]) => number;

/**
 * Szacuje liczbę tokenów treści jako długość tekstu podzieloną przez cztery, z zaokrągleniem w
 * górę.
 */
const estimateTokensByChars: TokenEstimator = (content) => Math.ceil(textOf(content).length / 4);

/**
 * Opcje mikrokompaktacji. Obejmują liczbę zachowywanych najnowszych wywołań, próg oszczędności
 * tokenów, predykat kompaktowalności narzędzia, zachowywane znaczniki oraz procedury szacowania
 * tokenów tekstu, obrazu, dokumentu i treści.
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

/**
 * Plan mikrokompaktacji. Pole `clearedIds` zawiera identyfikatory wywołań narzędzi do wyczyszczenia,
 * pole `keptIds` identyfikatory wywołań zachowanych, a pole `tokensSaved` liczbę zaoszczędzonych tokenów.
 */
interface MicrocompactPlan {
  readonly clearedIds: ReadonlySet<string>;
  readonly keptIds: ReadonlySet<string>;
  readonly tokensSaved: number;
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

/** Zwraca znaczniki, które występują w treści i muszą zostać zachowane przy kompaktowaniu. */
function preservedLines(content: string | readonly ContentBlock[], markers: readonly string[]): readonly string[] {
  if (typeof content === "string") return markers.filter((marker) => content.includes(marker));
  return markers.filter((marker) => content.some((block) => block.type === "text" && block.text.includes(marker)));
}

/**
 * Szacuje liczbę tokenów wyniku narzędzia. Obraz jest liczony stałą liczbą tokenów, a pusta treść
 * daje zero.
 *
 * @param content Treść wyniku narzędzia jako tekst albo bloki.
 * @param options Opcje mikrokompaktacji dostarczające procedur szacowania.
 * @returns Szacowana liczba tokenów wyniku narzędzia.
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
 * Zbiera identyfikatory użyć narzędzi z wiadomości asystenta, uwzględniając predykat kompaktowalności.
 *
 * @param messages Wiadomości rozmowy.
 * @param isCompactable Predykat decydujący, czy użycie narzędzia podlega kompaktacji.
 * @returns Identyfikatory użyć narzędzi w kolejności wystąpienia.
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
 * Buduje plan mikrokompaktacji. Zachowywane jest co najmniej jedno oraz skonfigurowana liczba
 * najnowszych wywołań narzędzi.
 *
 * @param messages Wiadomości rozmowy.
 * @param options Opcje mikrokompaktacji.
 * @returns Plan mikrokompaktacji albo wartość `null`, gdy oszczędność jest mniejsza niż próg.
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
 * Stosuje plan mikrokompaktacji, zastępując treść wyczyszczonych wyników narzędzi.
 *
 * @param messages Wiadomości rozmowy.
 * @param clearedIds Identyfikatory wyników narzędzi do wyczyszczenia.
 * @param persistedRefs Odwzorowanie identyfikatorów na odwołania do utrwalonych wyników.
 * @param preservedMarkers Znaczniki, których wiersze są zachowywane przed wyczyszczeniem.
 * @returns Wiadomości rozmowy po zastosowaniu mikrokompaktacji.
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

/** Wiadomość rozmowy w postaci żądania interfejsu: pole `role` zawiera rolę, a pole `content` treść jako tekst albo bloki. */
interface MessageLike {
  readonly role: string;
  readonly content: string | readonly unknown[];
}

/**
 * Dane zużycia tokenów w postaci skróconej. Obejmują liczby tokenów wejścia i wyjścia oraz
 * opcjonalne liczby tokenów odczytu i zapisu prefiksu pamięci podręcznej.
 */
interface UsageLike {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_read_input_tokens?: number | null;
  readonly cache_creation_input_tokens?: number | null;
}

/**
 * Punkt odniesienia zajętości. Pole `tokens` zawiera zajętość z ostatniej odpowiedzi modelu, a pole
 * `index` pozycję tej odpowiedzi w historii.
 */
interface UsageAnchor {
  readonly tokens: number;
  readonly index: number;
}

const CHARS_PER_TOKEN = 4;

/**
 * Wyznacza zajętość kontekstu odpowiedzi jako sumę tokenów wejścia, zapisu i odczytu prefiksu
 * pamięci podręcznej oraz wyjścia.
 *
 * @param usage Dane zużycia tokenów w postaci skróconej.
 * @returns Łączna zajętość kontekstu odpowiedzi wyrażona liczbą tokenów.
 */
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

/**
 * Szacuje liczbę tokenów wiadomości, przyjmując cztery znaki na token oraz stałą liczbę tokenów dla
 * obrazu i dokumentu.
 *
 * @param message Wiadomość rozmowy w postaci żądania interfejsu.
 * @returns Szacowana liczba tokenów wiadomości.
 */
function messageTokens(message: MessageLike): number {
  return contentTokens(message.content);
}

/**
 * Szacuje zajętość kontekstu przed żądaniem jako sumę zużycia ostatniej odpowiedzi oraz szacunku
 * wiadomości dołożonych po niej. Przy braku punktu odniesienia szacowana jest cała historia.
 *
 * @param history Historia wiadomości rozmowy.
 * @param anchor Punkt odniesienia zajętości albo wartość nieokreślona.
 * @returns Szacowana zajętość kontekstu przed żądaniem wyrażona liczbą tokenów.
 */
function liveTokens(history: readonly MessageLike[], anchor: UsageAnchor | undefined): number {
  const usable = anchor !== undefined && anchor.index < history.length ? anchor : undefined;
  let total = usable?.tokens ?? 0;
  for (let index = usable === undefined ? 0 : usable.index + 1; index < history.length; index++) total += messageTokens(history[index]!);
  return total;
}

/**
 * Grupuje wiadomości w rundy wywołań interfejsu. Odpowiedź asystenta otwiera nową grupę, a kolejne
 * wiadomości użytkownika należą do niej.
 *
 * @param messages Wiadomości rozmowy.
 * @returns Lista grup rund w kolejności wystąpienia.
 */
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

/**
 * Wyznacza nadwyżkę tokenów z treści błędu o zbyt długim proście w postaci `N tokens > M`.
 *
 * @param text Treść komunikatu błędu.
 * @returns Nadwyżka tokenów albo wartość `undefined`, gdy komunikat nie zawiera liczb.
 */
function promptTooLongGap(text: string): number | undefined {
  const match = PROMPT_TOO_LONG.exec(text);
  if (match === null) return undefined;
  const gap = Number(match[1]) - Number(match[2]);
  return gap > 0 ? gap : undefined;
}

/**
 * Wyznacza liczbę najstarszych grup rund, których sumaryczny szacunek pokrywa zadaną nadwyżkę.
 *
 * @param groups Grupy rund w kolejności od najstarszej.
 * @param gap Nadwyżka tokenów do pokrycia.
 * @returns Liczba grup rund, których szacunek pokrywa nadwyżkę.
 */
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
 * Odcina najstarsze grupy rund do pokrycia zadanej nadwyżki tokenów; przy braku nadwyżki odcinane
 * jest około jednej piątej grup. Zachowywana jest co najmniej jedna grupa, a gdy jako pierwsza
 * pozostaje odpowiedź asystenta, na początek trafia znacznik.
 *
 * @param messages Wiadomości rozmowy.
 * @param gap Nadwyżka tokenów do pokrycia albo wartość nieokreślona.
 * @param marker Znacznik wstawiany na początek, gdy pozostaje odpowiedź asystenta.
 * @returns Wiadomości po odcięciu albo wartość `null`, gdy odcięcie jest niemożliwe.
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

/**
 * Ładunek zdarzenia zakończenia kompaktacji kontekstu. Obejmuje wyzwalacz, liczbę tokenów przed i
 * po kompaktacji, liczbę streszczonych wiadomości oraz identyfikator streszczenia.
 */
interface ContextCompactedPayload {
  readonly trigger: CompactTrigger;
  readonly preTokens: number;
  readonly postTokens: number;
  readonly messagesSummarized: number;
  readonly summaryId: string;
}

/** Zdarzenie zakończenia kompaktacji kontekstu wraz z jego ładunkiem. */
type ContextCompactedEvent = EventInput<ContextCompactedPayload> & { readonly type: "context.compacted" };

/**
 * Buduje zdarzenie zakończenia kompaktacji kontekstu.
 *
 * @param sessionId Identyfikator sesji.
 * @param payload Ładunek zdarzenia kompaktacji.
 * @param correlationId Opcjonalny identyfikator korelacji.
 * @returns Zdarzenie zakończenia kompaktacji kontekstu.
 */
function contextCompactedEvent(sessionId: string, payload: ContextCompactedPayload, correlationId?: string): ContextCompactedEvent {
  return { sessionId, type: "context.compacted", payload, actor: "system", ...(correlationId !== undefined && { correlationId }) };
}

export {
  compactBoundary,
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
  ThrashState,
  ThrashStep,
  TokenEstimator,
  MicrocompactOptions,
  MicrocompactPlan,
  ContextCompactedPayload,
  ContextCompactedEvent,
};

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
