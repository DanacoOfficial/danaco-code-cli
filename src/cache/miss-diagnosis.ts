// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: miss-diagnosis (sektor cache Danaco Code).
// Odpowiedzialność: moduł diagnozuje chybienia bufora. Odcisk żądania, złożony ze skrótów
//   konfiguracji systemowej, narzędzi, pola kontroli bufora i wiadomości, pozwala wskazać różnice
//   między kolejnymi żądaniami oraz przypisać przyczynę chybienia.
// Zależności: typy parametrów wiadomości i bloku tekstu z sektora usługi modelu, konfiguracja
//   i typ czasu życia sektora, typ funkcji skrótu oraz typy przyczyny i przypisania chybienia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { MessageParam, TextBlockParam } from "../sdk/types.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import type { Hasher } from "./prefix.ts";
import type { MissAttribution, MissCause } from "./prompt-cache-ledger.ts";

/**
 * Minimalny kształt definicji narzędzia istotny dla odcisku żądania. Pola obejmują nazwę, opcjonalny
 * opis, opcjonalny schemat wejścia oraz opcjonalne pole kontroli bufora.
 */
interface WireToolLike {
  name: string;
  description?: string;
  input_schema?: unknown;
  cache_control?: unknown;
}

/** Flagi sesji (tryby, bety, wysiłek, myślenie) są śledzone, bo mogą powodować chybienie. */
interface FingerprintInput {
  system: string | readonly TextBlockParam[];
  tools: readonly WireToolLike[];
  messages: readonly MessageParam[];
  model: string;
  fastMode?: boolean;
  globalCacheStrategy?: string;
  betas?: readonly string[];
  autoModeActive?: boolean;
  usingOverage?: boolean;
  cacheDiagnosis?: boolean;
  effort?: string;
  thinking?: { type: "enabled" | "disabled"; display?: string };
  extraBody?: unknown;
  is1hCacheTtl?: boolean;
  excludeSystemBlock?: (text: string) => boolean;
}

/**
 * Odcisk żądania. Struktura gromadzi skróty konfiguracji systemowej, narzędzi, pola kontroli bufora
 * i wiadomości oraz znaczniki stanu sesji, dzięki czemu dwa kolejne żądania można porównać i wskazać
 * źródło chybienia bufora.
 */
interface RequestFingerprint {
  systemHash: string;
  systemCharCount: number;
  toolsHash: string;
  toolNames: string[];
  cacheControlHash: string;
  model: string;
  fastMode: boolean;
  globalCacheStrategy: string;
  betas: string[];
  autoModeActive: boolean;
  usingOverage: boolean;
  cacheDiagnosis: boolean;
  effort: string;
  thinkingMode: "" | "on" | "off";
  thinkingDisplay: string;
  extraBodyHash: string;
  anyDeferLoading: boolean;
  is1hCacheTtl: boolean;
  messageHashes: string[];
}

/**
 * Usuwa pole kontroli bufora z wartości przed obliczeniem skrótu, ponieważ nie może ono wpływać
 * na odcisk żądania.
 *
 * @param value Wartość mogąca zawierać pole kontroli bufora.
 * @returns Wartość pozbawiona pola kontroli bufora.
 */
function withoutCacheControl<T extends object>(value: T): Omit<T, "cache_control"> {
  if (!("cache_control" in value)) return value;
  const { cache_control: _, ...rest } = value as T & { cache_control?: unknown };
  return rest;
}

/**
 * Serializuje wartość do postaci kanonicznej o uporządkowanych kluczach i pominiętych polach
 * niezdefiniowanych, co zapewnia powtarzalność skrótu niezależnie od kolejności właściwości.
 *
 * @param value Wartość wejściowa dowolnego typu.
 * @returns Kanoniczna reprezentacja tekstowa wartości.
 */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + canonicalJson(item)).join(",") + "}";
}

/**
 * Wyznacza skrót tekstu z próbkowaniem. Tekst nie dłuższy niż próg jest skrócony w całości, a tekst
 * dłuższy jest reprezentowany przez długość oraz skróty jego początku i końca.
 *
 * @param hasher Funkcja skrótu.
 * @param text Tekst podlegający skrótowi.
 * @param keys Konfiguracja sektora zawierająca progi próbkowania.
 * @param kind Etykieta rodzaju tekstu włączana do skrótu.
 * @returns Skrót tekstu uwzględniający próbkowanie dla tekstów długich.
 */
function sampledHash(hasher: Hasher, text: string, keys: CacheKeys, kind: string): string {
  if (text.length <= keys.hashLongTextChars) return hasher.hash(kind + "\u0000" + text);
  return hasher.hash([kind, text.length, hasher.hash(text.slice(0, keys.hashSampleChars)), hasher.hash(text.slice(-keys.hashSampleChars))].join(":"));
}

/**
 * Oblicza odcisk żądania na podstawie danych wejściowych oraz funkcji skrótu.
 *
 * @param input Dane wejściowe odcisku obejmujące konfigurację systemową, narzędzia, wiadomości
 *   oraz znaczniki stanu sesji.
 * @param hasher Funkcja skrótu.
 * @param keys Konfiguracja sektora buforowania.
 * @returns Odcisk żądania gotowy do porównania z odciskiem kolejnego żądania.
 */
function fingerprint(input: FingerprintInput, hasher: Hasher, keys: CacheKeys): RequestFingerprint {
  const systemBlocks = typeof input.system === "string" ? [{ type: "text" as const, text: input.system }] : input.system;
  const kept = systemBlocks.filter((block) => !(input.excludeSystemBlock?.(block.text) ?? false));
  const systemHash = hasher.hash(kept.map((block) => sampledHash(hasher, block.text, keys, "text")).join("\u0000"));
  const toolsHash = hasher.hash(input.tools.map((tool) => canonicalJson(withoutCacheControl(tool))).join("\u0000"));
  const cacheControlHash = hasher.hash(canonicalJson(kept.map((block) => block.cache_control ?? null)));
  const messageHashes = input.messages.map((message) => sampledHash(hasher, canonicalJson({ role: message.role, content: typeof message.content === "string" ? message.content : message.content.map(withoutCacheControl) }), keys, "message"));
  return {
    systemHash,
    systemCharCount: kept.reduce((total, block) => total + block.text.length, 0),
    toolsHash,
    toolNames: input.tools.map((tool) => tool.name),
    cacheControlHash,
    model: input.model,
    fastMode: input.fastMode === true,
    globalCacheStrategy: input.globalCacheStrategy ?? "",
    betas: [...(input.betas ?? [])].sort(),
    autoModeActive: input.autoModeActive === true,
    usingOverage: input.usingOverage === true,
    cacheDiagnosis: input.cacheDiagnosis === true,
    effort: input.effort ?? "",
    thinkingMode: input.thinking === undefined ? "" : input.thinking.type === "disabled" ? "off" : "on",
    thinkingDisplay: input.thinking === undefined || input.thinking.type === "disabled" ? "" : (input.thinking.display ?? ""),
    extraBodyHash: input.extraBody === undefined ? "" : hasher.hash(canonicalJson(input.extraBody)),
    anyDeferLoading: input.tools.some((tool) => (tool as { defer_loading?: boolean }).defer_loading === true),
    is1hCacheTtl: input.is1hCacheTtl === true,
    messageHashes,
  };
}

/**
 * Zestawienie różnic między dwoma odciskami żądania. Pola opisują zmiany konfiguracji systemowej,
 * narzędzi, modelu, bet, trybu myślenia oraz historii wiadomości, a pole zbiorcze wskazuje, czy
 * wystąpiła jakakolwiek zmiana.
 */
interface FingerprintChanges {
  systemPromptChanged: boolean;
  systemCharDelta: number;
  toolSchemasChanged: boolean;
  addedToolCount: number;
  removedToolCount: number;
  modelChanged: boolean;
  fastModeChanged: boolean;
  cacheControlChanged: boolean;
  globalCacheStrategyChanged: boolean;
  betasChanged: boolean;
  addedBetas: string[];
  removedBetas: string[];
  autoModeChanged: boolean;
  overageChanged: boolean;
  cacheDiagnosisChanged: boolean;
  effortChanged: boolean;
  thinkingModeChanged: boolean;
  thinkingDisplayChanged: boolean;
  extraBodyChanged: boolean;
  deferLoadingPresenceChanged: boolean;
  messagesHistoryChanged: boolean;
  firstChangedMessageIndex: number;
  prevMessageCount: number;
  any: boolean;
}

/**
 * Zmiana trybu myślenia liczy się tylko między dwoma jawnymi trybami. Historia jest zmieniona,
 * gdy wspólny indeks ma inny hash albo nowa lista jest krótsza od poprzedniej.
 */
function compareFingerprints(previous: RequestFingerprint, next: RequestFingerprint): FingerprintChanges {
  const previousTools = new Set(previous.toolNames);
  const nextTools = new Set(next.toolNames);
  const addedBetas = next.betas.filter((beta) => !previous.betas.includes(beta));
  const removedBetas = previous.betas.filter((beta) => !next.betas.includes(beta));
  const shared = Math.min(previous.messageHashes.length, next.messageHashes.length);
  let firstChanged = -1;
  for (let index = 0; index < shared; index++)
    if (previous.messageHashes[index] !== next.messageHashes[index]) {
      firstChanged = index;
      break;
    }
  if (firstChanged === -1 && next.messageHashes.length < previous.messageHashes.length) firstChanged = next.messageHashes.length;
  const changes: Omit<FingerprintChanges, "any"> = {
    systemPromptChanged: previous.systemHash !== next.systemHash,
    systemCharDelta: next.systemCharCount - previous.systemCharCount,
    toolSchemasChanged: previous.toolsHash !== next.toolsHash,
    addedToolCount: next.toolNames.filter((name) => !previousTools.has(name)).length,
    removedToolCount: previous.toolNames.filter((name) => !nextTools.has(name)).length,
    modelChanged: previous.model !== next.model,
    fastModeChanged: previous.fastMode !== next.fastMode,
    cacheControlChanged: previous.cacheControlHash !== next.cacheControlHash,
    globalCacheStrategyChanged: previous.globalCacheStrategy !== next.globalCacheStrategy,
    betasChanged: previous.betas.length !== next.betas.length || previous.betas.some((beta, index) => beta !== next.betas[index]),
    addedBetas,
    removedBetas,
    autoModeChanged: previous.autoModeActive !== next.autoModeActive,
    overageChanged: previous.usingOverage !== next.usingOverage,
    cacheDiagnosisChanged: previous.cacheDiagnosis !== next.cacheDiagnosis,
    effortChanged: previous.effort !== next.effort,
    thinkingModeChanged: previous.thinkingMode !== "" && next.thinkingMode !== "" && previous.thinkingMode !== next.thinkingMode,
    thinkingDisplayChanged: previous.thinkingMode !== "" && previous.thinkingMode === next.thinkingMode && previous.thinkingDisplay !== next.thinkingDisplay,
    extraBodyChanged: previous.extraBodyHash !== next.extraBodyHash,
    deferLoadingPresenceChanged: previous.anyDeferLoading !== next.anyDeferLoading,
    messagesHistoryChanged: firstChanged !== -1,
    firstChangedMessageIndex: firstChanged,
    prevMessageCount: previous.messageHashes.length,
  };
  const any = Object.entries(changes).some(([key, value]) => typeof value === "boolean" && value && key !== "any");
  return { ...changes, any };
}

/**
 * Zerwanie cache to odczyt poniżej wskazanego w konfiguracji ułamka poprzedniego odczytu (domyślnie
 * 95 procent) i spadek co najmniej o próg z konfiguracji.
 */
function cacheBroke(previousRead: number, currentRead: number, keys: CacheKeys): boolean {
  return currentRead < previousRead * keys.ledgerHitRatio && previousRead - currentRead >= keys.ledgerMissMinTokens;
}

/**
 * Kontekst diagnozy chybienia. Pole `ttl` zawiera czas życia żądania, a `lastAssistantAgeMs` wiek
 * ostatniej odpowiedzi w milisekundach albo wartość pustą, gdy wiek jest nieznany.
 */
interface MissContext {
  ttl: Ttl;
  lastAssistantAgeMs: number | null;
}

/**
 * Brak wykrytych zmian oznacza wygaśnięcie TTL, gdy wiek ostatniej odpowiedzi go przekroczył,
 * chybienie po stronie serwera, gdy wiek jest krótszy, albo przyczynę nieznaną.
 */
function diagnoseMiss(changes: FingerprintChanges | undefined, context: MissContext, keys: CacheKeys): MissAttribution {
  const causes: MissCause[] = [];
  if (changes?.systemPromptChanged) causes.push("system_prompt_changed");
  if (changes?.toolSchemasChanged) causes.push("tools_changed");
  if (changes?.modelChanged) causes.push("model_changed");
  if (changes?.fastModeChanged) causes.push("fast_mode_changed");
  if (changes && (changes.globalCacheStrategyChanged || (changes.cacheControlChanged && !changes.systemPromptChanged))) causes.push("cache_scope_or_ttl_changed");
  if (changes?.betasChanged) causes.push("betas_changed");
  if (changes?.effortChanged) causes.push("effort_changed");
  if (changes?.thinkingModeChanged) causes.push("thinking_mode_changed");
  if (changes?.thinkingDisplayChanged) causes.push("thinking_display_changed");
  if (changes?.autoModeChanged) causes.push("auto_mode_changed");
  if (changes?.overageChanged) causes.push("overage_changed");
  if (changes?.extraBodyChanged || changes?.cacheDiagnosisChanged) causes.push("extra_body_changed");
  if (changes?.deferLoadingPresenceChanged) causes.push("defer_loading_changed");
  if (changes?.messagesHistoryChanged) causes.push("messages_rewritten");
  if (causes.length === 0) {
    const age = context.lastAssistantAgeMs;
    const expired = age !== null && age > keys.ttlMs[context.ttl];
    causes.push(expired ? (context.ttl === "1h" ? "ttl_expired_1h" : "ttl_expired_5m") : age !== null ? "likely_server_side" : "unknown");
  }
  const attribution: MissAttribution = { causes };
  if (changes?.toolSchemasChanged && (changes.addedToolCount > 0 || changes.removedToolCount > 0)) {
    attribution.toolsAdded = changes.addedToolCount;
    attribution.toolsRemoved = changes.removedToolCount;
  }
  if (changes?.systemPromptChanged) attribution.systemCharDelta = changes.systemCharDelta;
  return attribution;
}

export { cacheBroke, canonicalJson, compareFingerprints, diagnoseMiss, fingerprint, sampledHash, withoutCacheControl };
export type { FingerprintChanges, FingerprintInput, MissContext, RequestFingerprint, WireToolLike };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
