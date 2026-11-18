// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł polityki TTL. Odpowiada za wybór czasu życia znacznika (5m albo 1h) według
// łańcucha decyzji pierwowzoru: wymuszenie, zmienne, ustawienia, frontmatter agenta,
// włączenie 1h, subskrypcja i overage, allowlista źródeł oraz osobny TTL wiadomości.

import type { CacheKeys, Ttl } from "./keys.ts";

// --- Kontekst decyzji i wynik z powodem ---
/** Powód wyboru TTL odpowiadający kolejnym ogniwom łańcucha decyzji. */
type TtlReason =
  | "force_5m_env"
  | "env"
  | "setting"
  | "agent_frontmatter"
  | "enable_1h_env"
  | "default"
  | "live_5m_cache"
  | "subscriber"
  | "caching_disabled";

/** Kontekst decyzji: źródło zapytania, subskrypcja, overage, nadpisania i cechy modelu. */
interface TtlContext {
  querySource: string;
  subscriber: boolean;
  usingOverage: boolean;
  agentFrontmatterTtl?: Ttl;
  settingTtlMain?: Ttl;
  settingTtlSubagent?: Ttl;
  live5mModel?: boolean;
  cachingDisabledForModel?: boolean;
}

/** Decyzja TTL z powodem do dziennika i panelu. */
interface TtlDecision {
  ttl: Ttl;
  reason: TtlReason;
}

// --- Wyłączenie cache dla rodzin modeli ---
/**
 * Czy cache jest wyłączony dla modelu: nazwa modelu zawiera jedną z rodzin z listy
 * wyłączeń (porównanie bez rozróżniania wielkości liter), jak flagi pierwowzoru per rodzina.
 */
function cachingDisabledForModel(model: string, keys: CacheKeys): boolean {
  const lower = model.toLowerCase();
  return keys.disabledModelFamilies.some((family) => family !== "" && lower.includes(family.toLowerCase()));
}

// --- Dopasowanie źródła zapytania do wzorców allowlisty ---
/** Dopasowuje źródło zapytania do wzorców; gwiazdka na końcu wzorca oznacza prefiks. */
function matchesSource(source: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => (pattern.endsWith("*") ? source.startsWith(pattern.slice(0, -1)) : source === pattern));
}

/** Czy źródło należy do allowlisty wątku głównego; resume_cache_warm liczy się jak sdk. */
function isMainThreadSource(source: string, keys: CacheKeys): boolean {
  return matchesSource(source === "resume_cache_warm" ? "sdk" : source, keys.oneHourSources);
}

// --- Łańcuch decyzji TTL dla systemu i transkryptu ---
/**
 * Łańcuch decyzji TTL pierwowzoru: wyłączenie, wymuszenie 5m, zmienne main/subagent, ustawienia,
 * frontmatter agenta (bez 1h przy overage), włączenie 1h, brak subskrypcji lub overage,
 * źródło poza allowlistą, model z żywym cache 5m, inaczej 1h dla subskrybenta.
 */
function resolveTtl(keys: CacheKeys, context: TtlContext): TtlDecision {
  if (context.cachingDisabledForModel === true) return { ttl: keys.ttlShort, reason: "caching_disabled" };
  if (keys.ttlForce5m) return { ttl: "5m", reason: "force_5m_env" };
  const source = context.querySource === "resume_cache_warm" ? "sdk" : context.querySource;
  const main = isMainThreadSource(source, keys);
  const fromEnv = main ? keys.ttlMain : keys.ttlSubagent;
  if (fromEnv !== undefined) return { ttl: fromEnv, reason: "env" };
  const fromSetting = main ? context.settingTtlMain : context.settingTtlSubagent;
  if (fromSetting !== undefined) return { ttl: fromSetting, reason: "setting" };
  if (context.agentFrontmatterTtl !== undefined && !(context.agentFrontmatterTtl === "1h" && context.usingOverage))
    return { ttl: context.agentFrontmatterTtl, reason: "agent_frontmatter" };
  if (keys.enable1h) return { ttl: "1h", reason: "enable_1h_env" };
  if (!context.subscriber || context.usingOverage) return { ttl: "5m", reason: "default" };
  if (!main) return { ttl: "5m", reason: "default" };
  if (context.live5mModel === true) return { ttl: "5m", reason: "live_5m_cache" };
  return { ttl: "1h", reason: "subscriber" };
}

// --- TTL wiadomości, TTL transkryptu klasyfikatora i wymóg bety dla 1h ---
/**
 * TTL znaczników wiadomości: wyłączone znaczniki dają undefined, nadpisanie z konfiguracji
 * wygrywa, a system 1h daje wiadomościom 5m.
 */
function resolveMessagesTtl(keys: CacheKeys, systemTtl: Ttl, markersEnabled: boolean): Ttl | undefined {
  if (!markersEnabled) return undefined;
  if (keys.ttlMessages !== undefined) return keys.ttlMessages;
  return systemTtl === "1h" ? "5m" : systemTtl;
}

/**
 * TTL znacznika transkryptu klasyfikatora: 5m gdy transkrypt ma 5m przy systemie 1h,
 * 1h gdy system ma 1h, inaczej brak pola ttl.
 */
function transcriptMarkerTtl(systemTtl: Ttl, transcriptTtl: Ttl | undefined): Ttl | undefined {
  if (transcriptTtl === "5m" && systemTtl === "1h") return "5m";
  return systemTtl === "1h" ? "1h" : undefined;
}

/** Czy wybrany TTL wymaga nagłówka beta dla godzinnego cache. */
function requiresOneHourBeta(ttl: Ttl): boolean {
  return ttl === "1h";
}

export { cachingDisabledForModel, isMainThreadSource, matchesSource, requiresOneHourBeta, resolveMessagesTtl, resolveTtl, transcriptMarkerTtl };
export type { TtlContext, TtlDecision, TtlReason };
