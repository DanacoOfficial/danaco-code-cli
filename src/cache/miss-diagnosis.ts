// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł diagnozy chybień cache. Odpowiada za odcisk żądania (hashe systemu, narzędzi,
// znaczników i wiadomości oraz skalary wpływające na prefiks), wykrycie zmian między
// kolejnymi żądaniami, rozpoznanie zerwania cache z liczby odczytanych tokenów oraz
// przypisanie przyczyn chybienia i ich czytelnych opisów według pierwowzoru.

import type { MessageParam, TextBlockParam } from "../sdk/types.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import type { Hasher } from "./prefix.ts";
import type { MissAttribution, MissCause } from "./prompt-cache-ledger.ts";

// --- Odcisk żądania: skalary i hashe decydujące o stabilności prefiksu ---
/** Definicja narzędzia w postaci drutu, z której liczony jest hash schematów. */
interface WireToolLike {
  name: string;
  description?: string;
  input_schema?: unknown;
  cache_control?: unknown;
}

/**
 * Wejście do odcisku: pełne parametry żądania wraz z flagami sesji, które pierwowzór
 * śledzi jako możliwe źródła chybienia (tryby, bety, overage, wysiłek, myślenie).
 */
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

/** Odcisk żądania porównywany z poprzednim w tym samym źródle zapytań. */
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

/** Usuwa pole cache_control z obiektu przed hashowaniem, żeby znacznik nie zmieniał odcisku. */
function withoutCacheControl<T extends object>(value: T): Omit<T, "cache_control"> {
  if (!("cache_control" in value)) return value;
  const { cache_control: _, ...rest } = value as T & { cache_control?: unknown };
  return rest;
}

/** Kanoniczny JSON: klucze posortowane, wartości undefined pominięte. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + canonicalJson(item)).join(",") + "}";
}

/**
 * Hash tekstu z próbkowaniem: tekst dłuższy niż próg jest reprezentowany przez długość oraz
 * hash początku i końca, co pierwowzór robi, aby nie hashować ogromnych bloków w całości.
 */
function sampledHash(hasher: Hasher, text: string, keys: CacheKeys, kind: string): string {
  if (text.length <= keys.hashLongTextChars) return hasher.hash(kind + "\u0000" + text);
  return hasher.hash([kind, text.length, hasher.hash(text.slice(0, keys.hashSampleChars)), hasher.hash(text.slice(-keys.hashSampleChars))].join(":"));
}

/** Buduje odcisk żądania; bloki systemu wykluczone predykatem nie wchodzą do hashu systemu. */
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

// --- Zmiany między odciskami ---
/** Zestaw flag zmian między poprzednim a bieżącym odciskiem wraz z liczbami pomocniczymi. */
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
 * Porównuje odciski. Zmiana trybu myślenia liczy się tylko między dwoma jawnymi trybami;
 * zmiana wyświetlania myślenia tylko przy tym samym trybie. Historia wiadomości jest zmieniona,
 * gdy którykolwiek wspólny indeks ma inny hash albo nowa lista jest krótsza od poprzedniej.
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

// --- Zerwanie cache i przyczyny chybienia ---
/**
 * Rozpoznaje zerwanie cache z liczby odczytanych tokenów: odczyt niższy niż 95 procent
 * poprzedniego i spadek co najmniej o próg z konfiguracji.
 */
function cacheBroke(previousRead: number, currentRead: number, keys: CacheKeys): boolean {
  return currentRead < previousRead * keys.ledgerHitRatio && previousRead - currentRead >= keys.ledgerMissMinTokens;
}

/** Okoliczności chybienia: TTL żądania i wiek ostatniej odpowiedzi asystenta. */
interface MissContext {
  ttl: Ttl;
  lastAssistantAgeMs: number | null;
}

/**
 * Przypisuje przyczyny chybienia w kolejności pierwowzoru. Brak wykrytych zmian oznacza
 * wygaśnięcie TTL (gdy wiek ostatniej odpowiedzi przekroczył TTL), chybienie po stronie
 * serwera (gdy wiek znany, ale krótszy) albo przyczynę nieznaną.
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

// --- Czytelne opisy zmian dla dziennika i operatora ---
/** Zamienia zestaw zmian na zdania diagnostyczne po angielsku w kolejności pierwowzoru. */
function describeChanges(changes: FingerprintChanges): string[] {
  const reasons: string[] = [];
  if (changes.systemPromptChanged) reasons.push("system prompt changed (" + (changes.systemCharDelta >= 0 ? "+" : "") + changes.systemCharDelta + " chars)");
  if (changes.modelChanged) reasons.push("model changed");
  if (changes.toolSchemasChanged)
    reasons.push("tools changed" + (changes.addedToolCount > 0 || changes.removedToolCount > 0 ? " (+" + changes.addedToolCount + "/-" + changes.removedToolCount + " tools)" : " (tool prompt/schema changed, same tool set)"));
  if (changes.fastModeChanged) reasons.push("fast mode toggled");
  if (changes.globalCacheStrategyChanged) reasons.push("global cache strategy changed");
  if (changes.cacheControlChanged && !changes.globalCacheStrategyChanged && !changes.systemPromptChanged) reasons.push("cache_control changed (scope or TTL)");
  if (changes.betasChanged) {
    const added = changes.addedBetas.length ? "+" + changes.addedBetas.join(",") : "";
    const removed = changes.removedBetas.length ? "-" + changes.removedBetas.join(",") : "";
    const detail = [added, removed].filter(Boolean).join(" ");
    reasons.push("betas changed" + (detail ? " (" + detail + ")" : ""));
  }
  if (changes.autoModeChanged) reasons.push("auto mode toggled");
  if (changes.overageChanged) reasons.push("overage state changed (TTL flip expected)");
  if (changes.cacheDiagnosisChanged) reasons.push("cache diagnosis toggled");
  if (changes.effortChanged) reasons.push("effort changed");
  if (changes.thinkingModeChanged) reasons.push("thinking mode changed");
  if (changes.thinkingDisplayChanged) reasons.push("thinking display changed");
  if (changes.extraBodyChanged) reasons.push("extra body params changed");
  if (changes.deferLoadingPresenceChanged) reasons.push("defer_loading presence flipped");
  if (changes.messagesHistoryChanged) reasons.push("message history mutated at index " + changes.firstChangedMessageIndex + "/" + changes.prevMessageCount);
  return reasons;
}

export { cacheBroke, canonicalJson, compareFingerprints, describeChanges, diagnoseMiss, fingerprint, sampledHash, withoutCacheControl };
export type { FingerprintChanges, FingerprintInput, MissContext, RequestFingerprint, WireToolLike };
